"""World Observation System (WOS) — due-source sweep logic.

The normal scheduler is CSS: the seeded ``wos-sweep`` job calls
:func:`sweep` every 60 seconds and submits due sources to CTES as ``wos-poll``
tasks. This module can still be run standalone for debugging:

    python3 wos/collector.py

It is a pure HTTP client; all persistence stays in the WOS server and CTES.

Env:
    WOS_BASE_URL      default http://localhost:8080
    WOS_CTES_URL      default http://127.0.0.1:8088/ate/tool/ctes
    WOS_SELF_URL      default http://127.0.0.1:8088/wos
    WOS_SWEEP_S       default 60  (seconds between sweeps)
"""
from __future__ import annotations

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from wos.sources.http_util import get_json, post_json

PORT = os.environ.get("AUTOREGIA_PORT", "8088")
BASE_URL = os.environ.get("WOS_BASE_URL", f"http://127.0.0.1:{PORT}/wos").rstrip("/")
CTES_URL = os.environ.get("WOS_CTES_URL",
                          f"http://127.0.0.1:{PORT}/ate/tool/ctes").rstrip("/")
WOS_SELF_URL = os.environ.get("WOS_SELF_URL",
                              f"http://127.0.0.1:{PORT}/wos").rstrip("/")
SWEEP_S = int(os.environ.get("WOS_SWEEP_S", "60"))


def _due(spec: dict, interval_by_source: dict[str, int]):
    src = spec.get("source", "")
    interval = spec.get("interval_s") or interval_by_source.get(src, 1800)
    state = get_json(f"{BASE_URL}/api/state",
                     params={"source_id": spec["id"]})
    state = state[0] if state else {}
    last = state.get("last_fetched_ms") or 0
    return (now_ms() - last) >= interval * 1000, last, state


def now_ms() -> int:
    return int(time.time() * 1000)


def sweep() -> dict:
    intervals = {s["name"]: s["default_interval_s"]
                 for s in get_json(f"{BASE_URL}/api/source-types")}
    specs = get_json(f"{BASE_URL}/api/sources", params={"enabled": "true"})
    due = queued = 0
    for spec in specs:
        try:
            is_due, last, state = _due(spec, intervals)
            if not is_due:
                continue
            due += 1
            res = post_json(f"{CTES_URL}/api/queue", json_body={
                "handle_id": "wos-poll",
                "payload": {
                    "source_id": spec["id"],
                    "source": spec.get("source"),
                    "query": spec.get("query"),
                    "since_ms": state.get("last_observed_ms"),
                },
                "objective": f"Poll {spec['id']}",
                "emitter": "wos-collector",
                "labels": {
                    "job": "poll",
                    "source_id": spec["id"],
                    "source": spec.get("source"),
                },
                "priority": "high",
                "idempotency_key": f"wos:poll:{spec['id']}:{last}",
                "timeout_s": 300,
                "callback": {
                    "url": f"{WOS_SELF_URL}/api/poll/result",
                    "events": ["completed", "failed"],
                    "timeout_s": 10,
                },
            })
            queued += 1
            print(f"[wos] {spec['source']}/{spec['id']}: queued {res.get('id')} {res.get('state')}")
        except Exception as exc:
            print(f"[wos] poll {spec.get('id')} failed: {exc}")
    return {"ok": True, "specs": len(specs), "due": due, "queued": queued}


def main() -> None:
    print(f"[wos] collector → {BASE_URL} (sweep every {SWEEP_S}s)")
    while True:
        try:
            sweep()
        except Exception as exc:
            print(f"[wos] sweep error: {exc}")
        time.sleep(SWEEP_S)


if __name__ == "__main__":
    main()
