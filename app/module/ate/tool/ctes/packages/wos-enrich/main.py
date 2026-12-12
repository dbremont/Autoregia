"""wos-enrich — process one bounded batch of observation IDs.

Each observation's cleaned body and links are written to its own
``ENRICH-<OBS-id>`` sidecar.  A small ``ENRICH-index`` document tracks
coverage without duplicating body text.
"""

import os
import sys
import time


def _setup():
    here = os.path.dirname(os.path.abspath(__file__))
    root = here
    for _ in range(10):
        if os.path.isdir(os.path.join(root, "app")) and os.path.isfile(
                os.path.join(root, "app", "module", "wos", "enrich.py")):
            break
        parent = os.path.dirname(root)
        if parent == root:
            break
        root = parent
    sys.path.insert(0, os.path.join(root, "app", "module"))
    sys.path.insert(0, os.path.join(root, "app"))
    try:
        from dotenv import load_dotenv
        load_dotenv(os.path.join(root, ".env"))
    except Exception:
        pass


def run(payload):
    _setup()
    from support.storage import Store
    from wos.enrich import (
        ENRICH_INDEX_ID, ENRICH_VERSION, process_observation, sidecar_id,
    )

    payload = payload or {}
    ids = [str(x) for x in (payload.get("ids") or []) if x]
    if not ids:
        raise ValueError("ids batch is required")
    store = Store("wos")
    index = store.get(ENRICH_INDEX_ID) or {
        "id": ENRICH_INDEX_ID, "doc_type": "enrich_index",
        "version": ENRICH_VERSION, "items": {},
    }
    items = dict(index.get("items") or {})
    written = skipped = 0
    now = int(time.time() * 1000)
    for oid in ids:
        obs = store.get(oid)
        if not obs or obs.get("doc_type") != "observation":
            skipped += 1
            continue
        enriched = process_observation(obs)
        sidecar = {
            "id": sidecar_id(oid),
            "doc_type": "enrich",
            "obs_id": oid,
            "updated_at_ms": now,
            **enriched,
        }
        store.put(sidecar)
        # The index stores metadata only — never the body.
        items[oid] = {
            "version": enriched["version"],
            "source_hash": enriched["source_hash"],
            "updated_at_ms": now,
        }
        written += 1
    index.update({
        "id": ENRICH_INDEX_ID,
        "doc_type": "enrich_index",
        "version": ENRICH_VERSION,
        "items": items,
        "updated_at_ms": now,
    })
    store.put(index)
    return {
        "ok": True,
        "batch": len(ids),
        "written": written,
        "skipped": skipped,
    }
