"""Read and attach the asynchronous observation-enrichment sidecar.

The index is small (IDs, version and source hash only).  Each observation's
clean body and links live in its own ``ENRICH-<OBS-id>`` document, so the
sidecar never duplicates the corpus into one oversized CouchDB document.
"""
from __future__ import annotations

import time

from wos.enrich import ENRICH_INDEX_ID, ENRICH_VERSION, sidecar_id

_CACHE = {"at": 0.0, "doc": None, "store": None}
_CACHE_TTL_S = 5.0


def index_doc(store, *, fresh: bool = False) -> dict:
    now = time.time()
    cached = (_CACHE["doc"] is not None and _CACHE["store"] is store
              and now - _CACHE["at"] < _CACHE_TTL_S)
    if not fresh and cached:
        return _CACHE["doc"]
    doc = store.get(ENRICH_INDEX_ID) or {}
    _CACHE.update({"at": now, "doc": doc, "store": store})
    return doc


def invalidate() -> None:
    _CACHE.update({"at": 0.0, "doc": None, "store": None})


def entries(store, *, fresh: bool = False) -> dict:
    return (index_doc(store, fresh=fresh).get("items") or {})


def entry(store, obs_id: str) -> dict:
    meta = entries(store).get(obs_id) or {}
    if meta.get("version") != ENRICH_VERSION:
        return {}
    doc = store.get(sidecar_id(obs_id)) or {}
    if doc.get("version") != ENRICH_VERSION:
        return {}
    return doc


def attach(store, docs: list[dict]) -> list[dict]:
    """Copy reader docs and attach their own sidecar when available."""
    index = entries(store)
    out = []
    for d in docs:
        item = dict(d)
        oid = d.get("id") or ""
        if (index.get(oid) or {}).get("version") == ENRICH_VERSION:
            doc = store.get(sidecar_id(oid)) or {}
            if doc.get("version") == ENRICH_VERSION:
                item["clean_body"] = doc.get("clean_body", "")
                item["links"] = doc.get("links") or []
                item["enrich_status"] = "final"
            else:
                item["enrich_status"] = "pending"
        else:
            item["enrich_status"] = "pending"
        out.append(item)
    return out


def coverage(store) -> dict:
    ids = store.ids_range("OBS-", "OBS-\uffff")
    items = entries(store, fresh=True)
    pending = [oid for oid in ids
               if (items.get(oid) or {}).get("version") != ENRICH_VERSION]
    return {
        "version": ENRICH_VERSION,
        "observations": len(ids),
        "enriched": len(ids) - len(pending),
        "pending": len(pending),
        "updated_at_ms": int(index_doc(store).get("updated_at_ms") or 0),
    }


def pending_ids(store, limit: int | None = None) -> list[str]:
    items = entries(store, fresh=True)
    out = [oid for oid in store.ids_range("OBS-", "OBS-\uffff")
           if (items.get(oid) or {}).get("version") != ENRICH_VERSION]
    return out[:int(limit)] if limit else out
