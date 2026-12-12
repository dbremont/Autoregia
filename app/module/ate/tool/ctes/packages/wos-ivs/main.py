"""wos-ivs — project Information Value Scores outside the WOS web process."""
from __future__ import annotations

import os
import sys
import time


def _setup():
    here = os.path.dirname(os.path.abspath(__file__))
    root = here
    for _ in range(10):
        if os.path.isdir(os.path.join(root, "app")) and os.path.isfile(
                os.path.join(root, "app", "module", "wos", "ivs.py")):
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
    return root


def run(payload):
    _setup()
    from support.storage import Store, StoreError
    from wos import ivs, ivs_embed
    from wos.ivs_const import IVS_DOC_ID, IVS_META_ID

    payload = payload or {}
    mode = str(payload.get("mode") or "incremental")
    if mode not in ("incremental", "rebuild"):
        mode = "incremental"

    store = Store("wos")
    projection = store.get(IVS_DOC_ID) or {}
    meta = store.get(IVS_META_ID) or {"id": IVS_META_ID, "doc_type": "ivs_meta"}
    ids = payload.get("ids") or []
    try:
        ids = [str(i) for i in ids if i]
    except TypeError:
        ids = []

    try:
        if ids:
            roll_all = store.get("ROLL-ALL") or {}
            result = ivs.score_ids(
                store, ids, projection, meta, roll_all,
                embedder=ivs_embed.embed,
            )
        else:
            observations = [d for d in store.all()
                            if d.get("doc_type") == "observation"]
            try:
                limit = int(payload.get("limit") or 10000)
            except (TypeError, ValueError):
                limit = 10000
            result = ivs.score_documents(
                observations, projection, mode=mode,
                embedder=ivs_embed.embed, limit=limit,
                task_id=str(payload.get("task_id") or ""),
            )
        counts = result["counts"]
        # A no-op trigger must not churn CouchDB revisions.
        if counts["scored"] or mode == "rebuild":
            store.put(result["projection"])
        meta.update(result["meta"])
        meta["id"] = IVS_META_ID
        meta["doc_type"] = "ivs_meta"
        meta["last_error"] = None
        meta["last_run_ms"] = int(time.time() * 1000)
        meta["last_reason"] = str(payload.get("reason") or "")
        store.put(meta)
    except Exception as exc:
        meta = store.get(IVS_META_ID) or {"id": IVS_META_ID, "doc_type": "ivs_meta"}
        meta["last_error"] = f"{type(exc).__name__}: {exc}"
        meta["last_run_ms"] = int(time.time() * 1000)
        try:
            store.put(meta)
        except StoreError:
            pass
        raise

    return {
        "ok": True,
        "mode": mode,
        "version": ivs.IVS_VERSION,
        "scored": counts["scored"],
        "failed": counts["failed"],
        "pending": counts["pending"],
        "total": counts["total"],
        "engine": result["projection"].get("engine"),
        "embedding": ivs_embed.reason(),
        "more": counts["pending"] > 0,
    }
