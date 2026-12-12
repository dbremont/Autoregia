#!/usr/bin/env python3
"""Recompute the WOS semantic atlas on the host.

The container is deliberately thin: it serves the stored ``SEMANTIC-current``
snapshot but does not carry numpy/model2vec. Run this where those dependencies
live (the repo's ``env/``):

    make semantic

It writes to whichever CouchDB the ``.env`` points at, then the Semantic
Embedding view picks the snapshot up on its next load.
"""
import os
import sys
import time

_HERE = os.path.dirname(os.path.abspath(__file__))
_APP = os.path.dirname(os.path.dirname(_HERE))          # <repo>/app
_MODULE = os.path.dirname(_HERE)                        # <repo>/app/module
_REPO = os.path.dirname(_APP)                           # <repo>
sys.path.insert(0, _MODULE)
sys.path.insert(0, _APP)

from dotenv import load_dotenv  # noqa: E402

load_dotenv(os.path.join(_REPO, ".env"))

from support.storage import Store  # noqa: E402
from wos import embedding  # noqa: E402


def main() -> int:
    started = time.time()
    store = Store("wos")
    obs = [d for d in store.all() if d.get("doc_type") == "observation"]
    print(f"[semantic] {len(obs)} observations", flush=True)

    result = embedding.recompute(store, observations=obs)
    meta = result.get("meta") or {}
    if meta.get("backend") == "none":
        print(f"[semantic] failed: {meta.get('reason') or 'no embedding backend'}", flush=True)
        return 1

    print(f"[semantic] stored {embedding.SEMANTIC_DOC_ID}: "
          f"{meta.get('k')} regions, {meta.get('n')} points, "
          f"{meta.get('projection')} over {meta.get('backend')} "
          f"({time.time() - started:.1f}s)", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
