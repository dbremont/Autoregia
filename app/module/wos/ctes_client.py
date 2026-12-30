"""Tiny client for the CTES async queue.

WOS is an emitter: it submits work and reads task state; it never runs the
heavy embedding/clustering path in the web process.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request


class CtesError(RuntimeError):
    pass


def base_url() -> str:
    explicit = os.environ.get("WOS_CTES_URL")
    if explicit:
        return explicit.rstrip("/")
    port = os.environ.get("AUTOREGIA_PORT") or "8088"
    return f"http://127.0.0.1:{port}/ate/tool/ctes"


def _request(method: str, path: str, body: dict | None = None):
    url = base_url() + path
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            raw = res.read().decode("utf-8")
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            message = json.loads(raw).get("error") or raw
        except ValueError:
            message = raw
        raise CtesError(f"CTES {exc.code}: {message}") from exc
    except (urllib.error.URLError, ValueError, TimeoutError) as exc:
        raise CtesError(f"CTES unavailable: {exc}") from exc


def submit(handle_id: str, payload: dict | None = None, *, objective: str = "",
           emitter: str = "wos", labels: dict | None = None,
           idempotency_key: str | None = None,
           timeout_s: int | None = None,
           callback: dict | None = None,
           priority: str | None = None) -> dict:
    body = {
        "handle_id": handle_id,
        "payload": payload or {},
        "objective": objective or handle_id,
        "emitter": emitter,
        "labels": labels or {},
        "idempotency_key": idempotency_key,
    }
    if priority:
        body["priority"] = priority
    if timeout_s:
        body["timeout_s"] = timeout_s
    if callback:
        body["callback"] = callback
    return _request("POST", "/api/queue", body)


def task(task_id: str) -> dict:
    return _request("GET", f"/api/queue/{task_id}")


def tasks(emitter: str = "wos", limit: int = 100) -> list[dict]:
    rows = _request("GET", f"/api/queue?emitter={emitter}&limit={limit}")
    return rows if isinstance(rows, list) else []


def handles() -> list[dict]:
    rows = _request("GET", "/api/handles")
    return rows if isinstance(rows, list) else []
