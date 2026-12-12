"""Read-time click-through policy for observation links.

The stored ``native_url`` is the canonical provenance of an observation. For
Nitter items that is a ``twitter.com`` URL, which is useful as an identity but
unpleasant to open. The reader-facing ``open_url`` resolves a Nitter item to
the Nitter page that served it (``raw.link``) or to the serving instance's
status path. Nothing is written back to CouchDB: old observations get the same
treatment because they already carry ``raw.instance`` / ``raw.link``.

Only ``http`` / ``https`` URLs are accepted; fragments (``#m``) are stripped
because they are Nitter UI state, not part of the item.
"""
from __future__ import annotations

from urllib.parse import urljoin, urlsplit, urlunsplit

_TWITTER_HOSTS = {"twitter.com", "www.twitter.com", "x.com", "www.x.com"}


def _http_url(value: str, base: str = "") -> str:
    """Return a fragment-free http(s) URL, or ``""`` when it is not usable."""
    raw = (value or "").strip()
    if not raw:
        return ""
    if base and raw.startswith("/"):
        raw = urljoin(base, raw)
    try:
        parts = urlsplit(raw)
    except ValueError:
        return ""
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return ""
    return urlunsplit((parts.scheme, parts.netloc, parts.path, parts.query, ""))


def _instance_base(value: str) -> str:
    inst = (value or "").strip().rstrip("/")
    if not inst:
        return ""
    if "://" not in inst:
        inst = "https://" + inst
    return _http_url(inst)


def open_url(doc: dict) -> str:
    """The URL a reader should open for one observation."""
    native = (doc.get("native_url") or "").strip()
    if (doc.get("source") or "") != "nitter":
        return native

    raw = doc.get("raw") or {}
    base = _instance_base(raw.get("instance") or "")
    link = _http_url(raw.get("link") or "", base)
    if link:
        host = (urlsplit(link).hostname or "").lower()
        if host not in _TWITTER_HOSTS:
            return link

    author = str(doc.get("author") or "").strip().lstrip("@")
    status_id = str(doc.get("native_id") or "").strip()
    if base and author and status_id:
        return f"{base}/{author}/status/{status_id}"
    return native
