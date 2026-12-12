"""Presentation-only enrichment for observations.

Raw observations are immutable. This module cleans whitespace and extracts
links into a derived sidecar; it never rewrites the original document.
"""
from __future__ import annotations

import hashlib
import html
import re
from urllib.parse import urlsplit

ENRICH_VERSION = "enrich-1"
ENRICH_INDEX_ID = "ENRICH-index"
ENRICH_DOC_PREFIX = "ENRICH-"
_URL_RE = re.compile(r"(?:https?://|www\.)[^\s<>\"']+", re.IGNORECASE)
_TRAIL = ".,;:!?)]}"


def sidecar_id(obs_id: str) -> str:
    return f"{ENRICH_DOC_PREFIX}{obs_id}"


def clean_text(text: str) -> str:
    text = html.unescape(text or "")
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " ")
    lines = []
    for line in text.split("\n"):
        line = re.sub(r"[ \t]+", " ", line).strip()
        if not line and lines and not lines[-1]:
            continue
        lines.append(line)
    while lines and not lines[0]:
        lines.pop(0)
    while lines and not lines[-1]:
        lines.pop()
    return "\n".join(lines)


def extract_links(text: str) -> list[dict]:
    links = []
    for m in _URL_RE.finditer(text or ""):
        raw = m.group(0).rstrip(_TRAIL)
        if not raw:
            continue
        url = raw if raw.lower().startswith(("http://", "https://")) else "https://" + raw
        try:
            host = (urlsplit(url).hostname or "").lower()
        except ValueError:
            continue
        if not host:
            continue
        links.append({
            "url": url,
            "host": host,
            "label": raw,
            "start": m.start(),
            "end": m.start() + len(raw),
        })
    return links


def process_observation(obs: dict) -> dict:
    raw = obs.get("body") or ""
    clean = clean_text(raw)
    digest = hashlib.sha1(raw.encode("utf-8", "replace")).hexdigest()[:16]
    return {
        "clean_body": clean,
        "links": extract_links(clean),
        "source_hash": digest,
        "version": ENRICH_VERSION,
        "status": "final",
    }
