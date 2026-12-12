"""Reddit via a local Redlib instance's RSS feed.

Redlib is a privacy-friendly Reddit front-end. A self-hosted instance exposes
subreddit RSS at ``/r/<subreddit>.rss``. WOS uses that feed instead of the
public Reddit RSS endpoint, so collection is proxied through one local service.

``query`` is the subreddit name (``selfhosted`` or ``r/selfhosted``).
"""
from __future__ import annotations

import os
import re

from .base import Observation, Source
from .http_util import feed_time_ms, get_feed, strip_html

_DEFAULT_BASE = "http://127.0.0.1:8096"
_DEFAULT_INSTANCES = "http://127.0.0.1:8096,https://redlib.hbubli.cc"
_POST_RE = re.compile(r"/comments/([A-Za-z0-9]+)", re.IGNORECASE)


class RedlibSource:
    name = "redlib"
    default_interval_s = 3600         # 1 hour; be polite to Reddit/Redlib

    @property
    def instances(self) -> list[str]:
        raw = os.environ.get("WOS_REDLIB_INSTANCES")
        if not raw:
            local = os.environ.get("WOS_REDLIB_URL", _DEFAULT_BASE)
            raw = f"{local},{_DEFAULT_INSTANCES.split(',', 1)[1]}"
        return [x.strip().rstrip("/") for x in raw.split(",") if x.strip()]

    def _poll_instance(self, base: str, sub: str, since_ms: int | None) -> list[Observation]:
        feed = get_feed(
            f"{base}/r/{sub}.rss", params={"sort": "new"},
            headers={"User-Agent": "WOS-Redlib/0.1", "Accept": "application/rss+xml"},
        )
        out: list[Observation] = []
        for entry in getattr(feed, "entries", []) or []:
            link = entry.get("link", "") or ""
            raw_id = entry.get("id") or link
            m = _POST_RE.search(link) or _POST_RE.search(raw_id)
            native_id = m.group(1) if m else ""
            if not native_id:
                native_id = raw_id.rstrip("/").split("/")[-1]
            if not native_id:
                continue
            ts = feed_time_ms(entry)
            if since_ms and ts and ts < since_ms:
                continue
            content = entry.get("content") or []
            body = ""
            if content:
                body = strip_html((content[0] or {}).get("value", "") or "")
            if not body:
                body = strip_html(entry.get("summary", "") or entry.get("description", "") or "")
            reddit_url = f"https://www.reddit.com/r/{sub}/comments/{native_id}"
            out.append(Observation(
                source=self.name,
                source_type="post",
                native_id=str(native_id),
                native_url=link or f"{base}/r/{sub}/comments/{native_id}",
                observed_at_ms=ts,
                author=(entry.get("author", "") or "").removeprefix("/u/"),
                title=entry.get("title", "") or "",
                body=body,
                raw={
                    "instance": base,
                    "link": link,
                    "reddit_url": reddit_url,
                    "subreddit": sub,
                },
            ))
        return out

    def poll(self, query: str, since_ms: int | None) -> list[Observation]:
        sub = (query or "").strip().removeprefix("r/").strip("/")
        if not sub:
            return []
        errors = []
        reached = False
        for base in self.instances:
            try:
                out = self._poll_instance(base, sub, since_ms)
                reached = True
                if out:
                    return out
            except Exception as exc:
                errors.append(f"{base}: {exc}")
        if reached:
            return []
        raise RuntimeError("; ".join(errors))
