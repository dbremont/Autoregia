"""Nitter source — Twitter/X via privacy-friendly Nitter RSS mirrors (no auth).

Nitter is a free, no-auth alternative front-end for Twitter/X. Each instance
exposes a per-handle RSS feed at ``/<handle>/rss`` carrying the account's recent
tweets. We query a configurable list of instances (env ``WOS_NITTER_INSTANCES``)
and mirror the :mod:`wos.sources.mastodon` pattern: instances come and go, so we
try each one and skip any that fail.

The default instance list is the normalized set of mirrors that serve
``/<handle>/rss`` (2026-09: ``nitter.net``, ``nitter.click``, ``xcancel.com``).
The source is multi-instance by design so a working mirror keeps the sense
organ operational. If every instance fails (transport error, HTTP error, or a
non-feed body such as a parking page), ``poll`` raises so the source cursor
records an error instead of a false ``healthy``/``fetched: 0`` success; a
valid feed with no entries is still a successful empty poll. The instance
order may be seeded from the seed file
(``config/seed.json``, ``settings.nitter_instances`` — see
``spec/wos/policy.md``) and is overridden by ``WOS_NITTER_INSTANCES``.

An instance may carry an explicit scheme, which matters for a self-hosted
instance on loopback: ``WOS_NITTER_INSTANCES=http://127.0.0.1:8095`` (see
``ops/nitter/``). Bare hosts default to https. The
``native_url`` is stored as the canonical
``https://twitter.com/<handle>/status/<id>`` for provenance, while the
reader-facing ``open_url`` resolves to the Nitter page that served the item
(``raw.link`` / ``raw.instance``) so the UI never sends the reader to X.

Tweet status ids are globally unique on X, so the dedup key
``("nitter", <status_id>)`` collapses the same tweet served by two mirrors or
appearing in two followed handles into one observation (with merged
tags), exactly like Hacker News item dedup.

``query`` is the handle (``teortexasTex`` or ``@teortexasTex``).
"""
from __future__ import annotations

import os
import re

from .base import Observation, Source
from .http_util import feed_time_ms, get_feed, strip_html

_DEFAULT_INSTANCES = "nitter.net,nitter.click,xcancel.com"
_STATUS_RE = re.compile(r"/status/(\d+)", re.IGNORECASE)


def instance_url(inst: str, handle: str) -> str:
    """Per-handle RSS URL for one instance.

    Instances are normally bare hosts (``nitter.net``) and default to https. A
    self-hosted instance on loopback needs an explicit scheme
    (``http://127.0.0.1:8095``); prefixing https there would point at the wrong
    service, so an explicit scheme is honoured as-is.
    """
    base = inst.strip().rstrip("/")
    if "://" not in base:
        base = f"https://{base}"
    return f"{base}/{handle}/rss"
# "RT by @karpathy: ..." → strip the RT-by prefix so the title reads cleanly.
_RT_PREFIX_RE = re.compile(r"^RT\s+by\s+@[\w]+:\s*", re.IGNORECASE)


class NitterSource:
    name = "nitter"
    default_interval_s = 1800         # 30 minutes (be polite to free mirrors)

    def __init__(self) -> None:
        self._instances_override: list[str] | None = None

    def set_instances(self, instances: list[str] | None) -> None:
        """Apply the settings-layer instance list (db > env > seed).

        ``None`` or an empty list restores the env/seed resolution chain.
        """
        cleaned = [str(i).strip().rstrip("/") for i in (instances or []) if str(i).strip()]
        self._instances_override = cleaned or None

    @property
    def instances(self) -> list[str]:
        if self._instances_override:
            return list(self._instances_override)
        raw = os.environ.get("WOS_NITTER_INSTANCES", _DEFAULT_INSTANCES)
        return [i.strip().strip("/") for i in raw.split(",") if i.strip()]

    def poll(self, query: str, since_ms: int | None) -> list[Observation]:
        handle = (query or "").strip().lstrip("@")
        if not handle:
            return []
        out: list[Observation] = []
        seen: set[str] = set()          # status_ids already emitted this poll
        errors: list[str] = []
        valid_feeds = 0
        for inst in self.instances:
            url = instance_url(inst, handle)
            try:
                feed = get_feed(url)
            except Exception as exc:
                # Instance down / rate-limited / HTTP error — skip, keep the others.
                errors.append(f"{url}: {exc}")
                continue
            # A 200 response can still be a parking page, block page or other
            # non-feed body. feedparser marks that bozo with no entries, while a
            # genuinely empty RSS/Atom channel has bozo False. Do not report
            # junk as a successful empty poll.
            if getattr(feed, "bozo", False) and not (getattr(feed, "entries", None) or []):
                errors.append(f"{url}: invalid feed ({getattr(feed, 'bozo_exception', 'parse error')})")
                continue
            valid_feeds += 1
            for entry in getattr(feed, "entries", []) or []:
                # Prefer the <guid> (bare tweet id) over the link (which may
                # carry an RT-original handle and a ``#m`` fragment).
                status_id = (entry.get("id") or "").strip()
                if not status_id or not status_id.isdigit():
                    m = _STATUS_RE.search(entry.get("link", "") or "")
                    status_id = m.group(1) if m else ""
                if not status_id or status_id in seen:
                    # Same tweet served by another mirror or re-emitted — skip.
                    continue
                ts = feed_time_ms(entry)
                if since_ms and ts and ts < since_ms:
                    seen.add(status_id)
                    continue
                seen.add(status_id)

                # For retweets, Nitter puts the original author in
                # ``dc:creator`` and prefixes the title with "RT by @<handle>:".
                # The link/target tweet belongs to the original author.
                author = (entry.get("author") or "").strip().lstrip("@") or handle
                title = entry.get("title", "") or ""
                title = _RT_PREFIX_RE.sub("", title, count=1).strip()
                if title.startswith(handle + ":"):
                    title = title[len(handle) + 1:].strip()

                body = strip_html(entry.get("summary", "")
                                  or entry.get("description", ""))
                out.append(Observation(
                    source=self.name,
                    source_type="post",
                    native_id=status_id,      # globally unique on X → natural dedup
                    native_url=f"https://twitter.com/{author}/status/{status_id}",
                    observed_at_ms=ts,
                    author=author,
                    title=title,
                    body=body,
                    raw={"instance": inst,
                         "link": entry.get("link", ""),
                         "status_id": status_id,
                         "watched_handle": handle},
                ))
        if not valid_feeds:
            detail = "; ".join(errors[:4]) or "no instances configured"
            raise RuntimeError(f"all nitter instances failed for @{handle}: {detail}")
        return out
