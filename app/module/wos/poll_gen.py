"""World Observation System (WOS) — poll-task generation.

The CSS scheduler runs the seeded ``wos-poll-gen`` schedule (:class:`WosPollGen`)
every 60 seconds. It scans the enabled poll specs, decides which are due, and
submits each due source to CTES as a ``wos-poll`` task. Manual poll endpoints
build the same task through :mod:`wos.poll_task`, so every poll task carries
emitter ``wos``.

It is a pure HTTP client; all persistence stays in the WOS server and CTES.
Can be run once for debugging::

    python3 wos/poll_gen.py

Env:
    WOS_BASE_URL      default http://127.0.0.1:$AUTOREGIA_PORT/wos
    WOS_CTES_URL      default http://127.0.0.1:$AUTOREGIA_PORT/ate/tool/ctes
    WOS_SELF_URL      default http://127.0.0.1:$AUTOREGIA_PORT/wos
"""
from __future__ import annotations

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from wos import ctes_client, poll_task
from wos.sources.http_util import get_json

PORT = os.environ.get("AUTOREGIA_PORT", "8088")
BASE_URL = os.environ.get("WOS_BASE_URL", f"http://127.0.0.1:{PORT}/wos").rstrip("/")
WOS_SELF_URL = os.environ.get("WOS_SELF_URL",
                              f"http://127.0.0.1:{PORT}/wos").rstrip("/")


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


def generate() -> dict:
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
            body = poll_task.submission(
                spec, state, trigger="poll-gen", now_ms=now_ms(),
                callback_base=WOS_SELF_URL, priority="high",
            )
            res = ctes_client.submit(**body)
            queued += 1
            print(f"[wos] {spec['source']}/{spec['id']}: queued {res.get('id')} {res.get('state')}")
        except Exception as exc:
            print(f"[wos] poll {spec.get('id')} failed: {exc}")
    return {"ok": True, "specs": len(specs), "due": due, "queued": queued}


if __name__ == "__main__":
    result = generate()
    print(f"[wos] poll-gen → {BASE_URL}: {result}")
