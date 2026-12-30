"""Registered schedule targets.

A target is a small allowlisted function, not an arbitrary shell command.
"""
from __future__ import annotations

import os
import sys


def wos_poll_gen(schedule: dict) -> dict:
    """Generate poll tasks for due WOS sources (emitted to CTES as wos-poll)."""
    root = os.path.dirname(os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    module_root = os.path.join(root, "app", "module")
    if module_root not in sys.path:
        sys.path.insert(0, module_root)
    from wos import poll_gen
    return poll_gen.generate() or {"ok": True}


def wos_ivs(_schedule: dict) -> dict:
    """Feed unscored WOS observation IDs to CTES in chunks.

    The target does not score anything. It asks WOS which IDs are missing a
    current IVS entry, takes a bounded chunk, and submits one wos-ivs task.
    One active projection at a time keeps the merge serialized.
    """
    root = os.path.dirname(os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    module_root = os.path.join(root, "app", "module")
    if module_root not in sys.path:
        sys.path.insert(0, module_root)
    from support.storage import Store
    from wos import ivs_projection
    try:
        limit = max(1, min(int(os.environ.get("WOS_IVS_CHUNK", "200")), 2000))
    except ValueError:
        limit = 200
    return ivs_projection.enqueue_chunk(Store("wos"), limit=limit,
                                         reason="schedules")


def wos_enrich(_schedule: dict) -> dict:
    """Submit one bounded batch of pending observations to wos-enrich."""
    root = os.path.dirname(os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    module_root = os.path.join(root, "app", "module")
    if module_root not in sys.path:
        sys.path.insert(0, module_root)
    from support.storage import Store
    from wos import ctes_client, enrich_projection
    try:
        limit = max(1, min(int(os.environ.get("WOS_ENRICH_CHUNK", "200")), 1000))
    except ValueError:
        limit = 200
    store = Store("wos")
    ids = enrich_projection.pending_ids(store, limit=limit)
    if not ids:
        return {"ok": True, "skipped": "nothing pending", "pending": 0}
    try:
        active = [t for t in ctes_client.tasks(emitter="wos", limit=100)
                  if t.get("handle_id") == "wos-enrich"
                  and t.get("state") in ("pending", "running")]
    except ctes_client.CtesError:
        active = []
    if active:
        return {"ok": True, "skipped": "enrichment busy",
                "task_id": active[0].get("id"), "pending": len(ids)}
    import hashlib
    key = "wos:enrich:" + hashlib.sha1(",".join(ids).encode()).hexdigest()[:12]
    task = ctes_client.submit(
        "wos-enrich", {"ids": ids}, objective="Enrich WOS observations",
        emitter="wos", labels={"job": "enrich"}, idempotency_key=key,
        timeout_s=300,
    )
    return {"ok": True, "batch": len(ids), "task": task,
            "task_id": (task or {}).get("id")}


def ping(_schedule: dict) -> dict:
    return {"ok": True, "message": "pong"}


TARGETS = {
    "WosPollGen": wos_poll_gen,
    "WosIvs": wos_ivs,
    "WosEnrich": wos_enrich,
    "Ping": ping,
}
