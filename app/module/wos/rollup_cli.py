"""Rebuild the WOS analytics rollups from the corpus.

Run it after a bucket-format change, or when ``/api/analytics`` logs
``[wos] rollups rebuilt`` and you would rather pay that cost here than in a
request:

    cd app/module && ../../env/bin/python -m wos.rollup_cli            # rebuild
    cd app/module && ../../env/bin/python -m wos.rollup_cli --prune    # drop expired
    cd app/module && ../../env/bin/python -m wos.rollup_cli --stats    # what is stored

It needs the same environment as the server (``.env`` for CouchDB); the
poll generation is not involved.
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from support.storage import Store  # noqa: E402
from wos import rollup  # noqa: E402

SEED_VADER = None


def _lexicon():
    """The VADER table the server uses (importing the server is the easy path)."""
    from wos.server import VADER  # noqa: E402
    return VADER


def _stats(store) -> dict:
    docs = store.docs_range("ROLL-", "ROLL-\uffff")
    hours = sum(1 for d in docs if d.get("granularity") == "hour")
    days = sum(1 for d in docs if d.get("granularity") == "day")
    total = next((d for d in docs if d.get("id") == rollup.ALL_ID), {})
    return {"buckets": len(docs), "hours": hours, "days": days,
            "docs": total.get("n", 0), "version": total.get("v"),
            "terms": len(total.get("terms") or {})}


def main(argv: list[str]) -> int:
    store = Store("wos")
    if "--stats" in argv:
        print(_stats(store))
        return 0
    if "--prune" in argv:
        print({"removed": rollup.prune(store)})
        return 0
    result = rollup.rebuild(store, _lexicon())
    print({"rebuilt": result, **_stats(store)})
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
