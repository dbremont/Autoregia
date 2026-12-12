"""Read, merge and enqueue the IVS projection — no scoring in WOS.

The scorer lives in :mod:`wos.ivs` and runs only in the CTES ``wos-ivs``
subprocess.  This module is the web process's entire IVS surface:

* read ``IVS-current`` and attach its entries to observation responses;
* report coverage;
* enqueue a projection task (poll callback or the CSS reconciler).

It deliberately never imports :mod:`wos.ivs`.
"""
from __future__ import annotations

import hashlib
import threading
import time

from wos import ctes_client
from wos.ivs_const import IVS_DOC_ID, IVS_META_ID, IVS_VERSION

_CACHE = {"at": 0.0, "doc": None}
_CACHE_TTL_S = 5.0
_ENQUEUE_LOCK = threading.Lock()


def load(store, *, fresh: bool = False) -> dict:
    now = time.time()
    if not fresh and _CACHE["doc"] is not None and now - _CACHE["at"] < _CACHE_TTL_S:
        return _CACHE["doc"]
    doc = store.get(IVS_DOC_ID) or {}
    _CACHE.update({"at": now, "doc": doc})
    return doc


def invalidate() -> None:
    _CACHE.update({"at": 0.0, "doc": None})


def entries(store, *, fresh: bool = False) -> dict:
    return (load(store, fresh=fresh).get("items") or {})


def attach(docs: list[dict], items: dict) -> list[dict]:
    """Copy reader docs and add the projection's compact IVS fields."""
    if not items:
        return docs
    out = []
    for d in docs:
        item = dict(d)
        entry = items.get(d.get("id") or "")
        if entry:
            item["ivs"] = entry.get("ivs")
            item["ivs_band"] = entry.get("band")
            item["ivs_class"] = entry.get("class")
            item["ivs_dims"] = entry.get("dims")
            item["ivs_conf"] = entry.get("conf")
            item["ivs_v"] = entry.get("v")
            item["ivs_engine"] = entry.get("engine")
            item["ivs_status"] = entry.get("status", "final")
        else:
            item["ivs_status"] = "pending"
        out.append(item)
    return out


def coverage(store) -> dict:
    ids = store.ids_range("OBS-", "OBS-\uffff")
    items = entries(store, fresh=True)
    pending = []
    for oid in ids:
        entry = items.get(oid) or {}
        if (not entry or entry.get("v") != IVS_VERSION
                or entry.get("status") != "final"):
            pending.append(oid)
    scored = len(ids) - len(pending)
    meta = store.get(IVS_META_ID) or {}
    return {
        "version": IVS_VERSION,
        "observations": len(ids),
        "scored": scored,
        "pending": len(pending),
        "updated_at_ms": int((load(store).get("updated_at_ms") or 0)),
        "engine": (load(store).get("engine")),
        "last_task_id": meta.get("task_id"),
        "last_error": meta.get("last_error"),
    }


def enqueue(*, mode: str = "incremental", reason: str = "",
            force: bool = False, ids: list[str] | None = None) -> dict:
    """Submit a projection task for exact observation IDs.

    Ingest sends the IDs it just wrote. The task scores only those documents;
    it never scans the archive. A key derived from the sorted IDs makes a
    retried ingest idempotent. ``mode="repair"``/``"rebuild"`` without IDs is
    the explicit maintenance path.
    """
    ids = [str(i) for i in (ids or []) if i]
    if ids:
        digest = hashlib.sha1(",".join(sorted(ids)).encode("utf-8")).hexdigest()[:12]
        key = f"wos:ivs:{IVS_VERSION}:{mode}:{digest}"
    else:
        # Stable maintenance key: collapse concurrent repair/rebuild triggers.
        key = f"wos:ivs:{IVS_VERSION}:{mode}"
    payload = {"mode": mode, "version": IVS_VERSION, "reason": reason}
    if ids:
        payload["ids"] = ids
    with _ENQUEUE_LOCK:
        try:
            task = ctes_client.submit(
                "wos-ivs",
                payload,
                objective=("Rebuild the WOS information-value projection"
                           if mode == "rebuild"
                           else "Project the WOS information-value scores"),
                emitter="wos",
                labels={"job": "ivs", "mode": mode},
                idempotency_key=key,
                timeout_s=900,
            )
            task_id = (task or {}).get("id")
            return {
                "ok": True,
                "task": task,
                "task_id": task_id,
                "task_url": (f"/ate/tool/ctes/#queue/{task_id}" if task_id else None),
            }
        except ctes_client.CtesError as exc:
            return {"ok": False, "error": str(exc)}


def enqueue_async(**kwargs) -> None:
    thread = threading.Thread(target=enqueue, kwargs=kwargs, daemon=True)
    thread.start()


def pending_ids(store, limit: int | None = None) -> list[str]:
    """IDs that have no current IVS entry, in CouchDB key order.

    Read-only: the web process never scores. The CSS feeder uses this to
    enqueue bounded chunks; ingest uses the exact IDs it just wrote.
    """
    items = entries(store, fresh=True)
    ids = []
    for oid in store.ids_range("OBS-", "OBS-\uffff"):
        entry = items.get(oid) or {}
        if (not entry or entry.get("v") != IVS_VERSION
                or entry.get("status") != "final"):
            ids.append(oid)
    return ids[:int(limit)] if limit else ids


def enqueue_chunk(store, *, limit: int = 200, reason: str = "feeder") -> dict:
    """Enqueue one bounded chunk of unscored IDs, unless a projection is busy.

    This is the scheduler's job: orchestrating work, not doing it. One active
    wos-ivs task at a time keeps the projection merge serialized and prevents
    a queue flood.
    """
    all_pending = pending_ids(store)
    ids = all_pending[:int(limit)] if limit else all_pending
    pending = len(all_pending)
    if not ids:
        return {"ok": True, "skipped": "nothing pending", "pending": 0}
    try:
        active = [t for t in ctes_client.tasks(emitter="wos", limit=100)
                  if t.get("handle_id") == "wos-ivs"
                  and t.get("state") in ("pending", "running")]
    except ctes_client.CtesError:
        active = []
    if active:
        task = active[0]
        tid = task.get("id")
        return {
            "ok": True, "skipped": "projection busy", "pending": pending,
            "task_id": tid,
            "task_url": f"/ate/tool/ctes/#queue/{tid}" if tid else None,
            "task_state": task.get("state"),
        }
    result = enqueue(ids=ids, mode="incremental", reason=reason)
    return {**result, "pending": pending, "chunk": len(ids)}
