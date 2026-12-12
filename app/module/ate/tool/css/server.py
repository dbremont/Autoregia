"""CSS — Computation Scheduling: schedules, run history, audit."""
from __future__ import annotations

import json
import os
import sys
import threading
import time
import uuid
from datetime import datetime, timezone

from flask import Flask, jsonify, request, send_from_directory

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(  # app/ — support.storage
    os.path.dirname(os.path.dirname(os.path.dirname(_HERE)))))
sys.path.insert(0, _HERE)

from support.storage import Store  # noqa: E402
from targets import TARGETS  # noqa: E402

app = Flask(__name__, static_folder=os.path.join(_HERE, "static"))
SEED_PATH = os.path.join(_HERE, "data", "seed.json")
store = Store("css", seed_paths=[SEED_PATH])
store.ensure_indexes([
    {"name": "idx-type", "fields": ["type"]},
    {"name": "idx-schedule-runs", "fields": ["type", "schedule_id", "started_at"]},
    {"name": "idx-audit", "fields": ["type", "ts"]},
])


def _ensure_seed_schedules():
    """Add newly seeded schedules to an existing store without touching user edits."""
    try:
        seeds = json.load(open(SEED_PATH, encoding="utf-8"))
    except (OSError, ValueError):
        return
    for schedule in seeds if isinstance(seeds, list) else []:
        jid = schedule.get("id")
        if not jid:
            continue
        existing = store.get(jid)
        if not existing:
            store.put({**schedule, "next_run_ms": _now_ms()})
            _audit("schedule.seed", jid, "added seeded schedule " + str(schedule.get("name")))
            continue
        # Normalize the display name of a seeded schedule without overwriting
        # an operator's own label. The target/id is the stable identity.
        target_aliases = {"wos-sweep": "WosSweep", "wos-ivs": "WosIvs"}
        if existing.get("target") in target_aliases:
            existing["target"] = target_aliases[existing["target"]]
        old_names = {"WOS source sweep", "WOS information value", "wos-sweep", "wos-ivs"}
        if existing.get("name") in old_names:
            existing["name"] = schedule.get("name")
        if existing.get("target") == schedule.get("target"):
            existing["name"] = schedule.get("name")
            existing["updated_at"] = _now()
            store.put(existing)
            _audit("schedule.seed", jid, "normalized seeded schedule target/name")


def _now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _now_ms():
    return int(time.time() * 1000)


def _new_id(prefix):
    return f"{prefix}-{uuid.uuid4().hex[:8].upper()}"


def _audit(action, schedule_id, summary, details=None, run_id=None):
    store.put({
        "id": _new_id("AUD"), "type": "audit", "ts": _now(),
        "action": action, "entity_type": "schedule", "entity_id": schedule_id,
        "run_id": run_id, "actor": "operator", "summary": summary,
        "details": details or {},
    })


_ensure_seed_schedules()


def _reap_running_runs():
    """Mark runs interrupted by a restart instead of leaving them 'running'."""
    for run in store.find({"type": "run", "status": "running"}):
        now = _now_ms()
        run["status"] = "failed"
        run["error"] = "interrupted by restart"
        run["ended_at"] = _now()
        run["duration_ms"] = max(0, now - int(run.get("started_ms") or now))
        store.put(run)
        sch = store.get(run.get("schedule_id") or "")
        if sch and sch.get("last_run_id") == run["id"]:
            sch["last_status"] = "failed"
            sch["last_error"] = run["error"]
            sch["lease_until_ms"] = 0
            store.put(sch)
        _audit("schedule.run.failed", run.get("schedule_id") or "",
               "interrupted by restart", {"run_id": run["id"]},
               run_id=run["id"])


_reap_running_runs()


def _schedule_or_none(schedule_id):
    schedule = store.get(schedule_id)
    return schedule if schedule and schedule.get("type") == "schedule" else None


def _prune_runs(limit=200):
    runs = [d for d in store.find({"type": "run"})]
    if len(runs) <= limit:
        return
    runs.sort(key=lambda r: r.get("started_at", ""))
    for r in runs[:len(runs) - limit]:
        store.delete(r["id"])


def _next_run(schedule, now_ms):
    every = int((schedule.get("schedule") or {}).get("every_s") or 60)
    backoff = min(every * (2 ** min(int(schedule.get("failure_count") or 0), 5)), 3600)
    return now_ms + backoff * 1000 if schedule.get("last_status") == "failed" else now_ms + every * 1000


def execute_schedule(schedule, triggered_by="scheduler"):
    """Run one schedule once, recording the run and audit entry."""
    target_name = schedule.get("target")
    target = TARGETS.get(target_name)
    started = _now()
    started_ms = _now_ms()
    run = {
        "id": _new_id("JRUN"), "type": "run", "schedule_id": schedule["id"],
        "schedule_name": schedule.get("name"), "target": target_name,
        "triggered_by": triggered_by, "status": "running",
        "started_at": started, "started_ms": started_ms,
    }
    store.put(run)
    _audit("schedule.run.start", schedule["id"],
           f"started {schedule.get('name')}",
           {"run_id": run["id"], "target": target_name}, run_id=run["id"])
    error = None
    result = None
    try:
        if not target:
            raise RuntimeError(f"unknown target '{target_name}'")
        result = target(schedule) or {}
        status = "completed"
    except Exception as exc:
        error = f"{type(exc).__name__}: {exc}"
        status = "failed"
    ended_ms = _now_ms()
    run.update({"status": status, "ended_at": _now(),
                "duration_ms": ended_ms - started_ms,
                "result": result, "error": error})
    store.put(run)

    schedule = _schedule_or_none(schedule["id"]) or schedule
    schedule["last_run_ms"] = started_ms
    schedule["last_status"] = status
    schedule["last_run_id"] = run["id"]
    schedule["last_error"] = error
    schedule["last_duration_ms"] = run["duration_ms"]
    schedule["run_count"] = int(schedule.get("run_count") or 0) + 1
    if status == "completed":
        schedule["failure_count"] = 0
    else:
        schedule["failure_count"] = int(schedule.get("failure_count") or 0) + 1
    schedule["next_run_ms"] = _next_run(schedule, ended_ms)
    schedule["lease_until_ms"] = 0
    schedule.pop("lease_owner", None)
    schedule["updated_at"] = _now()
    store.put(schedule)
    _audit("schedule.run." + status, schedule["id"],
           f"{status} {schedule.get('name')} in {run['duration_ms']}ms",
           {"run_id": run["id"], "error": error, "result": result},
           run_id=run["id"])
    _prune_runs()
    return run


class Scheduler:
    def __init__(self):
        self._stop = threading.Event()
        self._thread = None
        self._lock = threading.Lock()
        self.last_tick_ms = 0
        self.tick_count = 0

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._loop, name="ate-schedules",
                                        daemon=True)
        self._thread.start()

    def _loop(self):
        while not self._stop.is_set():
            try:
                self.tick()
            except Exception as exc:
                print(f"[schedules] scheduler: {type(exc).__name__}: {exc}",
                      file=sys.stderr, flush=True)
            self._stop.wait(1.0)

    def tick(self):
        if not self._lock.acquire(blocking=False):
            return
        self.last_tick_ms = _now_ms()
        self.tick_count += 1
        try:
            now = _now_ms()
            for schedule in store.find({"type": "schedule"}):
                if not schedule.get("enabled", True):
                    continue
                if int(schedule.get("next_run_ms") or 0) > now:
                    continue
                lease = int(schedule.get("lease_until_ms") or 0)
                if lease > now:
                    continue
                schedule["lease_until_ms"] = now + 120_000
                schedule["lease_owner"] = "ate-schedules"
                store.put(schedule)
                execute_schedule(schedule, "scheduler")
        finally:
            self._lock.release()


scheduler = Scheduler()
if (os.environ.get("CSS_SCHEDULER", "1").strip() != "0"
        and "pytest" not in sys.modules
        and (os.environ.get("WERKZEUG_RUN_MAIN") == "true"
             or os.environ.get("CSS_SCHEDULER_ALWAYS") == "1")):
    scheduler.start()


@app.route("/api/schedules", methods=["GET"])
def list_schedules():
    schedules = store.find({"type": "schedule"})
    schedules.sort(key=lambda j: (not j.get("enabled", True), j.get("name", "")))
    now = _now_ms()
    for j in schedules:
        j["due"] = j.get("enabled", True) and int(j.get("next_run_ms") or 0) <= now
        j["run_count"] = int(j.get("run_count") or 0)
    return jsonify(schedules)


@app.route("/api/schedules/<schedule_id>", methods=["GET"])
def get_schedule(schedule_id):
    schedule = _schedule_or_none(schedule_id)
    if not schedule:
        return jsonify({"error": "schedule not found"}), 404
    runs = [r for r in store.find({"type": "run"}) if r.get("schedule_id") == schedule_id]
    runs.sort(key=lambda r: r.get("started_at", ""), reverse=True)
    audit = [a for a in store.find({"type": "audit"}) if a.get("entity_id") == schedule_id]
    audit.sort(key=lambda a: a.get("ts", ""), reverse=True)
    return jsonify({**schedule, "runs": runs[:50], "audit": audit[:40]})


@app.route("/api/schedules/<schedule_id>/runs/<run_id>", methods=["GET"])
def get_run_detail(schedule_id, run_id):
    schedule = _schedule_or_none(schedule_id)
    if not schedule:
        return jsonify({"error": "schedule not found"}), 404
    run = store.get(run_id)
    if not run or run.get("type") != "run" or run.get("schedule_id") != schedule_id:
        return jsonify({"error": "run not found"}), 404
    audit = []
    for entry in store.find({"type": "audit", "entity_id": schedule_id}):
        details = entry.get("details") or {}
        if entry.get("run_id") == run_id or details.get("run_id") == run_id:
            audit.append(entry)
    audit.sort(key=lambda a: a.get("ts", ""))
    result = run.get("result") or {}
    task_url = result.get("task_url")
    if not task_url and result.get("task_id"):
        task_url = f"/ate/tool/ctes/#queue/{result['task_id']}"
    return jsonify({"schedule": schedule, "run": run, "audit": audit,
                    "task_url": task_url})


@app.route("/api/schedules/<schedule_id>", methods=["PATCH"])
def patch_schedule(schedule_id):
    schedule = _schedule_or_none(schedule_id)
    if not schedule:
        return jsonify({"error": "schedule not found"}), 404
    body = request.get_json(silent=True) or {}
    if "enabled" in body:
        schedule["enabled"] = bool(body["enabled"])
    if "schedule" in body and isinstance(body["schedule"], dict):
        every = body["schedule"].get("every_s")
        try:
            every = max(5, min(int(every), 86_400))
            schedule["schedule"] = {"kind": "interval", "every_s": every}
        except (TypeError, ValueError):
            return jsonify({"error": "schedule.every_s must be an integer"}), 400
    if body.get("run_now"):
        schedule["next_run_ms"] = _now_ms()
    schedule["updated_at"] = _now()
    store.put(schedule)
    _audit("schedule.update", schedule_id, "updated " + ", ".join(sorted(body.keys())),
           {"changes": body})
    return jsonify(schedule)


@app.route("/api/schedules/<schedule_id>/run", methods=["POST"])
def run_schedule(schedule_id):
    schedule = _schedule_or_none(schedule_id)
    if not schedule:
        return jsonify({"error": "schedule not found"}), 404
    thread = threading.Thread(target=execute_schedule, args=(schedule, "manual"), daemon=True)
    thread.start()
    _audit("schedule.run.request", schedule_id, "manual run requested", {})
    return jsonify({"ok": True, "queued": True, "schedule_id": schedule_id}), 202


@app.route("/api/runs", methods=["GET"])
def list_runs():
    schedule_id = request.args.get("schedule_id")
    runs = store.find({"type": "run"})
    if schedule_id:
        runs = [r for r in runs if r.get("schedule_id") == schedule_id]
    runs.sort(key=lambda r: r.get("started_at", ""), reverse=True)
    try:
        limit = max(1, min(int(request.args.get("limit", 100)), 500))
    except ValueError:
        limit = 100
    return jsonify(runs[:limit])


@app.route("/api/audit", methods=["GET"])
def list_audit():
    entries = store.find({"type": "audit"})
    entries.sort(key=lambda e: e.get("ts", ""), reverse=True)
    return jsonify(entries[:300])


@app.route("/api/self", methods=["GET"])
def self_status():
    schedules = store.find({"type": "schedule"})
    runs = store.find({"type": "run"})
    return jsonify({
        "schedules": len(schedules), "enabled": sum(1 for j in schedules if j.get("enabled", True)),
        "due": sum(1 for j in schedules if j.get("enabled", True) and int(j.get("next_run_ms") or 0) <= _now_ms()),
        "failed": sum(1 for j in schedules if j.get("last_status") == "failed"),
        "runs": len(runs), "scheduler": bool(scheduler._thread and scheduler._thread.is_alive()),
        "last_tick_ms": scheduler.last_tick_ms, "tick_count": scheduler.tick_count,
    })


@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.route("/<path:path>")
def static_files(path):
    return send_from_directory(app.static_folder, path)
