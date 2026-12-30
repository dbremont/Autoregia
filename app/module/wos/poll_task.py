"""Canonical CTES submission body for a WOS ``wos-poll`` task.

Every poll task — scheduled by the CSS ``WosPollGen`` schedule or requested
manually through the WOS API — goes through :func:`submission`, so the emitter
is always ``wos`` and only the ``trigger`` label differs.
"""
from __future__ import annotations

import os

HANDLE_ID = "wos-poll"


def self_url() -> str:
    explicit = os.environ.get("WOS_SELF_URL")
    if explicit:
        return explicit.rstrip("/")
    port = os.environ.get("AUTOREGIA_PORT") or "8088"
    return f"http://127.0.0.1:{port}/wos"


def submission(spec: dict, state: dict | None, *, force: bool = False,
               trigger: str = "manual", now_ms: int = 0,
               callback_base: str | None = None,
               priority: str | None = None) -> dict:
    source_id = spec["id"]
    state = state or {}
    since_ms = None if force else state.get("last_observed_ms")
    last = state.get("last_fetched_ms") or 0
    key = (f"wos:poll:{source_id}:manual:{now_ms // 60000}" if force
           else f"wos:poll:{source_id}:{last}")
    base = (callback_base or self_url()).rstrip("/")
    payload = {
        "source_id": source_id,
        "source": spec.get("source"),
        "query": spec.get("query"),
        "since_ms": since_ms,
    }
    if force:
        payload["force"] = True
    body = {
        "handle_id": HANDLE_ID,
        "payload": payload,
        "objective": f"Poll {source_id}",
        "emitter": "wos",
        "labels": {
            "job": "poll",
            "source_id": source_id,
            "source": spec.get("source"),
            "trigger": trigger,
        },
        "idempotency_key": key,
        "timeout_s": 300,
        "callback": {
            "url": f"{base}/api/poll/result",
            "events": ["completed", "failed"],
            "timeout_s": 10,
        },
    }
    if priority:
        body["priority"] = priority
    return body
