"""
Computation Task Execution System (CTES) — server.

Phase 2 — the application shell (spec/ctes/spec.md). Three layers over one
CouchDB database (``ctes``, typed documents):

- **Handles** — the register of self-contained Python packages under
  ``packages/<id>/`` (``manifest.json`` + code, entry ``module:function``).
  Full lifecycle: register, update, activate/inactivate, manual delete
  (purges doc + code; run history is kept), read-only code/file viewing.
- **Task specs** — registered intents that reference a handler directly:
  objective, payload template, expected output, constraints, dependencies.
  Emitting a spec resolves its handler and dispatches synchronously.
- **Runs** — the journal of executions: input, result, log, exit code,
  timing, backend, plus a sha256 snapshot of the code that ran and the
  originating task spec. Settings (persisted, editable) govern defaults;
  audit documents record every mutation.

Execution runs through the uniform ``runner.py`` shim in a self-contained
environment: a disposable network-less docker container, or a subprocess
fallback. ``POST /api/queue`` is the durable async path: a worker claims a task
with a lease, executes it, and records both the task and its run. Retries and
dead-letter policy remain future work.

Run (standalone):  python3 ctes/server.py
Mounted (unified): /ate/tool/ctes/  (via ../../server.py TOOLS)
"""
import hashlib
import hmac
import json
import os
import re
import shutil
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

from flask import Flask, jsonify, request, send_from_directory

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(  # app/ — for support.storage
    os.path.dirname(os.path.dirname(os.path.dirname(_HERE)))))
sys.path.insert(0, _HERE)  # for `import backends` under any loader

from support.storage import Store, StoreError  # noqa: E402
from support.lease import LeaderLease  # noqa: E402
import backends  # noqa: E402

app = Flask(__name__, static_folder=os.path.join(_HERE, "static"))

PACKAGES_DIR = os.path.join(_HERE, "packages")
SEED_PATH = os.path.join(_HERE, "data", "seed.json")
TIMEOUT_MAX_S = 600
FILE_VIEW_LIMIT = 200_000        # max chars served by the code viewer
BOOTED_AT = time.time()

store = Store("ctes", seed_paths=[SEED_PATH])
# The audit trail is by far the largest collection. Counting it through a
# Mango _find transfers thousands of records; the reduce view returns one
# number from CouchDB's index (with a short cache for polling clients).
_AUDIT_COUNT = {"n": None, "at": 0.0}

_BY_TYPE_MAP = "function(doc){ if (doc.type) emit(doc.type, 1); }"
_METRICS_COUNTS_MAP = """
function(doc) {
  if (!doc.type) return;
  if (doc.type === 'task') emit(['task', doc.state || '?'], 1);
  else if (doc.type === 'run') emit(['run', doc.status || '?'], 1);
  else if (doc.type === 'handle') emit(['handle', doc.status || '?'], 1);
  else if (doc.type === 'task_spec') emit(['task_spec', 'all'], 1);
  else if (doc.type === 'settings') emit(['settings', 'all'], 1);
}
"""
_LANE_QUEUE_MAP = """
function(doc) {
  if (doc.type !== 'task') return;
  var labels = doc.labels || {};
  var lane = 'heavy';
  if (labels.job === 'poll' || doc.handle_id === 'wos-poll') lane = 'poll';
  else if (labels.job === 'ivs' || doc.handle_id === 'wos-ivs') lane = 'ivs';
  var p = doc.priority === 'high' ? 0 : (doc.priority === 'low' ? 2 : 1);
  emit([doc.state || 'pending', lane, p, doc.created_at || ''], null);
}
"""
_STATE_QUEUE_MAP = """
function(doc) {
  if (doc.type !== 'task') return;
  var p = doc.priority === 'high' ? 0 : (doc.priority === 'low' ? 2 : 1);
  emit([doc.state || 'pending', p, doc.created_at || ''], null);
}
"""
store.ensure_view("ctes", "by_type", _BY_TYPE_MAP, "_count")
store.ensure_view("ctes-metrics", "counts", _METRICS_COUNTS_MAP, "_count")
store.ensure_view("ctes-queue", "by_lane_queue", _LANE_QUEUE_MAP)
store.ensure_view("ctes-queue", "by_state_queue", _STATE_QUEUE_MAP)


def _audit_count() -> int:
    now = time.time()
    if _AUDIT_COUNT["n"] is None or now - _AUDIT_COUNT["at"] > 60:
        try:
            rows = store.query_view("ctes", "by_type", keys=["audit"], reduce=True)
            _AUDIT_COUNT["n"] = int(rows[0]["value"]) if rows else 0
        except Exception:
            _AUDIT_COUNT["n"] = len(store.ids_range("AUD-", "AUD."))
        _AUDIT_COUNT["at"] = now
    return _AUDIT_COUNT["n"]


def _metrics_counts():
    """{ (kind, status): count } from the reduce view, or {} on failure."""
    try:
        rows = store.query_view("ctes-metrics", "counts", reduce=True, group=True)
    except Exception:
        return {}
    out = {}
    for row in rows:
        key = row.get("key")
        if isinstance(key, list) and len(key) == 2:
            out[(key[0], key[1])] = int(row.get("value") or 0)
    return out


store.ensure_indexes([
    {"name": "idx-type", "fields": ["type"]},
    {"name": "idx-runs", "fields": ["type", "handle_id", "started_at"]},
    {"name": "idx-runs-started", "fields": ["type", "started_at"]},
    {"name": "idx-specs", "fields": ["type", "handler_id"]},
    {"name": "idx-audit", "fields": ["type", "ts"]},
    {"name": "idx-audit-entity", "fields": ["type", "entity_id", "ts"]},
    {"name": "idx-tasks-lease", "fields": ["type", "state", "lease_until_ms"]},
    {"name": "idx-task-finished", "fields": ["type", "state", "finished_at"]},
    {"name": "idx-idempotency", "fields": ["type", "idempotency_key"]},
])

_ID_RE = re.compile(r"^[a-z][a-z0-9-]{1,31}$")
_ENTRY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]*:[A-Za-z_][A-Za-z0-9_]*$")
_RUNTIME_RE = re.compile(r"^[a-z][a-z0-9-]{0,31}$")
MANIFEST = "manifest.json"
HANDLE_STATUSES = ("active", "inactive")
PRIORITIES = ("low", "normal", "high")
QUEUE_STATES = ("pending", "running", "completed", "failed", "cancelled")
QUEUE_ACTIVE = ("pending", "running")
QUEUE_WORKER_POLL_S = 2.0
QUEUE_WORKER_MAX_BACKOFF_S = 10.0
QUEUE_LEASE_EXTRA_S = 60
REAPER_INTERVAL_S = 60.0
RETENTION_INTERVAL_S = 3600.0
RETENTION_PURGE_BATCH = 500
RETENTION_SLEEP_S = 0.05
_BACKFILL_VERSION = 1

SKELETON_MAIN = '''"""{hid} — CTES handle.

Contract: run(payload: dict) -> JSON-serializable dict.
"""


def run(payload):
    return {{"ok": True, "payload": payload}}
'''

# Persisted, editable settings — consulted by the run path. Anything not
# listed here is environment-derived and shown read-only in the UI.
DEFAULT_SETTINGS = {
    "default_timeout_s": 60,
    "default_backend": "auto",     # auto | docker | subprocess
    "log_limit": 20_000,           # max stdout/stderr chars per run doc
    "run_retention": 500,          # max run docs kept (0 = unlimited)
    "retention_days": 3,           # global log/task/run retention window
    "allow_network": False,        # default network policy for new handles
}
_SETTINGS_SPEC = {  # key: (python type, min, max)
    "default_timeout_s": (int, 1, TIMEOUT_MAX_S),
    "log_limit": (int, 1_000, 200_000),
    "run_retention": (int, 0, 100_000),
    "retention_days": (int, 1, 365),
}


def _now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _new_id(prefix):
    return f"{prefix}-{uuid.uuid4().hex[:8].upper()}"


def _new_audit_id():
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    return f"AUD-{stamp}-{uuid.uuid4().hex[:6].upper()}"


def _trunc(text, limit):
    text = text or ""
    if len(text) <= limit:
        return text
    return text[:limit] + f"\n… truncated ({len(text)} chars total)"


def _pkg_dir(handle_id):
    return os.path.join(PACKAGES_DIR, handle_id)


# ── audit ────────────────────────────────────────────────────────────────────

def _audit(action, entity_type, entity_id, summary, details=None):
    """Append one audit record, retained for the configured retention window."""
    store.put({
        "id": _new_audit_id(),
        "type": "audit",
        "ts": _now(),
        "action": action,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "actor": "operator",  # single-operator system; no auth layer yet
        "summary": summary,
        "details": details or {},
    })


# ── settings ─────────────────────────────────────────────────────────────────

def get_settings():
    """Effective settings: defaults overlaid with the persisted doc."""
    merged = dict(DEFAULT_SETTINGS)
    doc = store.get("settings") or {}
    for key in DEFAULT_SETTINGS:
        if key in doc:
            merged[key] = doc[key]
    return merged


def _validate_settings(body):
    """Returns (clean_settings, error)."""
    merged = get_settings()
    for key, (cast, lo, hi) in _SETTINGS_SPEC.items():
        if key not in body:
            continue
        try:
            val = cast(body[key])
        except (TypeError, ValueError):
            return None, f"{key} must be an integer"
        merged[key] = max(lo, min(val, hi))
    if "default_backend" in body:
        if body["default_backend"] not in ("auto", "docker", "subprocess"):
            return None, "default_backend must be auto|docker|subprocess"
        merged["default_backend"] = body["default_backend"]
    if "allow_network" in body:
        merged["allow_network"] = bool(body["allow_network"])
    return merged, None


def _ensure_settings_doc():
    doc = store.get("settings")
    if not doc:
        store.put({"id": "settings", "type": "settings",
                   "created_at": _now(), **DEFAULT_SETTINGS})
        return
    changed = False
    for key, default in DEFAULT_SETTINGS.items():
        if key not in doc:
            doc[key] = default
            changed = True
    if changed:
        doc["updated_at"] = _now()
        store.put(doc)


# ── the register: manifest helpers ───────────────────────────────────────────

def _manifest_doc(manifest):
    """Validate a manifest dict; returns (doc, error)."""
    hid = manifest.get("id") or ""
    entry = manifest.get("entry_point") or ""
    if not _ID_RE.match(hid):
        return None, f"invalid handle id {hid!r} (lowercase letters, digits, '-')"
    if not _ENTRY_RE.match(entry):
        return None, f"invalid entry_point {entry!r} (expected 'module:function')"
    try:
        timeout_s = int(manifest.get("timeout_s") or 60)
    except (TypeError, ValueError):
        return None, "timeout_s must be an integer"
    runtime = str(manifest.get("runtime") or "light").strip().lower()
    if not _RUNTIME_RE.match(runtime):
        return None, f"invalid runtime {runtime!r} (lowercase letters, digits, '-')"
    doc = {
        "id": hid,
        "type": "handle",
        "name": manifest.get("name") or hid,
        "description": manifest.get("description") or "",
        "entry_point": entry,
        "runtime": runtime,
        "image": manifest.get("image"),
        "network": bool(manifest.get("network", False)),
        "backend": manifest.get("backend") if manifest.get("backend") in
                    ("auto", "docker", "subprocess") else None,
        "dependencies": ([str(x) for x in manifest.get("dependencies") or []]
                         if isinstance(manifest.get("dependencies"), list) else []),
        "timeout_s": max(1, min(timeout_s, TIMEOUT_MAX_S)),
        "status": manifest.get("status") or "active",
        "code_path": f"packages/{hid}",
    }
    return doc, None


def _write_manifest(doc):
    pkg = _pkg_dir(doc["id"])
    os.makedirs(pkg, exist_ok=True)
    manifest = {k: doc.get(k) for k in
                ("id", "name", "description", "entry_point", "runtime",
                 "image", "network", "backend", "dependencies", "timeout_s")}
    with open(os.path.join(pkg, MANIFEST), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)
        fh.write("\n")


def scan_packages():
    """Upsert a register doc for every packages/<id>/manifest.json."""
    scanned = []
    if not os.path.isdir(PACKAGES_DIR):
        return scanned
    for entry in sorted(os.listdir(PACKAGES_DIR)):
        manifest_path = os.path.join(PACKAGES_DIR, entry, MANIFEST)
        if not os.path.isfile(manifest_path):
            continue
        try:
            with open(manifest_path, encoding="utf-8") as fh:
                manifest = json.load(fh)
        except ValueError:
            continue
        doc, err = _manifest_doc(manifest)
        if err:
            continue
        existing = store.get(doc["id"])
        if existing:
            doc["created_at"] = existing.get("created_at") or _now()
            doc["status"] = existing.get("status") or doc["status"]
        else:
            doc["created_at"] = _now()
        doc["updated_at"] = _now()
        store.put(doc)
        scanned.append(doc["id"])
    return scanned


def _handle_or_none(handle_id):
    doc = store.get(handle_id) if handle_id else None
    if doc and doc.get("type") == "handle":
        return doc
    return None


def _handle_files(handle_id):
    """List the code files of a handle package (relative paths)."""
    root = _pkg_dir(handle_id)
    files = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d != "__pycache__"]
        for fn in sorted(filenames):
            full = os.path.join(dirpath, fn)
            files.append(os.path.relpath(full, root))
    return sorted(files)


def _code_snapshot(handle_id):
    """sha256 over the package's file names + contents (run provenance)."""
    root = _pkg_dir(handle_id)
    h = hashlib.sha256()
    files = 0
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d != "__pycache__"]
        for fn in sorted(filenames):
            full = os.path.join(dirpath, fn)
            h.update(os.path.relpath(full, root).encode("utf-8"))
            with open(full, "rb") as fh:
                h.update(fh.read())
            files += 1
    return h.hexdigest(), files


def _handle_stats(handle_id):
    runs = store.find({"type": "run", "handle_id": handle_id})
    by_status = {}
    last = None
    for r in runs:
        by_status[r.get("status", "?")] = by_status.get(r.get("status", "?"), 0) + 1
        if last is None or r.get("started_at", "") > last.get("started_at", ""):
            last = r
    return {
        "total": len(runs),
        "by_status": by_status,
        "last_run": {"id": last["id"], "status": last.get("status"),
                     "started_at": last.get("started_at")} if last else None,
    }


# ── runs helpers ─────────────────────────────────────────────────────────────

def _run_doc(handle, payload, outcome, timeout_s, started_at, spec=None, meta=None):
    code_sha, code_files = _code_snapshot(handle["id"])
    doc = {
        "id": _new_id("RUN"),
        "type": "run",
        "handle_id": handle["id"],
        "handle_name": handle.get("name"),
        "entry_point": handle["entry_point"],
        "handle_status": handle.get("status"),
        "runtime": handle.get("runtime") or "light",
        "backend": outcome["backend"],
        "image": handle.get("image") if outcome["backend"] == "docker" else None,
        "status": outcome["status"],
        "input": payload,
        "result": outcome["result"],
        "error": outcome["error"],
        "exit_code": outcome["exit_code"],
        "stdout": _trunc(outcome["stdout"], get_settings()["log_limit"]),
        "stderr": _trunc(outcome["stderr"], get_settings()["log_limit"]),
        "timeout_s": timeout_s,
        "code_sha256": code_sha,
        "code_files": code_files,
        "started_at": started_at,
        "ended_at": _now(),
        "duration_ms": outcome["duration_ms"],
    }
    if spec:
        doc["task_spec_id"] = spec["id"]
        doc["spec"] = {"objective": spec.get("objective"),
                       "expected_output": spec.get("expected_output"),
                       "priority": spec.get("priority")}
    if meta:
        for key in ("task_id", "emitter", "labels"):
            if meta.get(key) is not None:
                doc[key] = meta[key]
    return doc


def _prune_runs():
    """Enforce the run-retention setting; returns the number pruned.

    Only ids/timestamps are fetched, not the run bodies with stdout/stderr.
    """
    retention = int(get_settings().get("run_retention") or 0)
    if retention <= 0:
        return 0
    runs = store.find({"type": "run"})
    if len(runs) <= retention:
        return 0
    runs.sort(key=lambda r: r.get("started_at", ""))
    excess = runs[:len(runs) - retention]
    pruned_ids = {r["id"] for r in excess}
    for r in excess:
        store.delete(r["id"])
    # The task is the primary execution object; pruning its run must not leave
    # a dangling task journal behind. Remove terminal tasks owned by pruned runs.
    for task in store.find({"type": "task"}):
        if task.get("run_id") in pruned_ids:
            store.delete(task["id"])
    return len(excess)


def _filter_runs(runs, handle_id=None, status=None, q=None, since_ms=None):
    if handle_id:
        runs = [r for r in runs if r.get("handle_id") == handle_id]
    if status:
        runs = [r for r in runs if r.get("status") == status]
    if since_ms:
        try:
            cutoff = datetime.fromtimestamp(
                int(since_ms) / 1000, tz=timezone.utc).isoformat()
            runs = [r for r in runs if r.get("started_at", "") >= cutoff]
        except (TypeError, ValueError, OSError, OverflowError):
            pass
    if q:
        needle = q.lower()
        runs = [r for r in runs if needle in json.dumps(
            {k: r.get(k) for k in ("input", "result", "error", "handle_id",
                                   "task_spec_id", "spec")},
            default=str).lower()]
    return runs


# ── API index ────────────────────────────────────────────────────────────────

scan_packages()      # pick up hand-written packages/<id>/manifest.json
_ensure_settings_doc()


@app.route("/api")
def api_index():
    return jsonify({
        "name": "CTES — Computation Task Execution System",
        "version": "0.2.0",
        "phase": "phase 3 — execution queue, task journal, register, settings",
        "endpoints": {
            "handles": "/api/handles",
            "handle_status": "POST /api/handles/<id>/status",
            "handle_files": "GET /api/handles/<id>/files/<path>",
            "handle_runs": "GET /api/handles/<id>/runs",
            "scan": "POST /api/handles/scan",
            "tasks": "/api/tasks",
            "task_emit": "POST /api/tasks/<id>/emit",
            "queue": "/api/queue",
            "queue_task": "GET /api/queue/<id>",
            "runs": "/api/runs",
            "audit": "/api/audit",
            "settings": "/api/settings",
            "self": "/api/self",
            "export": "/api/export",
        },
        "backends": backends.backend_info(),
        "runtime_profiles": backends.profile_info(),
    })


# ── the register: handles ────────────────────────────────────────────────────

@app.route("/api/handles", methods=["GET"])
def list_handles():
    handles = [d for d in store.find({"type": "handle"})]
    handles.sort(key=lambda h: (h.get("status") != "active", h["id"]))
    for h in handles:
        h["code_on_disk"] = os.path.isdir(_pkg_dir(h["id"]))
        h["stats"] = _handle_stats(h["id"])
    return jsonify(handles)


@app.route("/api/handles/<handle_id>", methods=["GET"])
def get_handle(handle_id):
    handle = _handle_or_none(handle_id)
    if not handle:
        return jsonify({"error": "handle not found"}), 404
    handle["files"] = _handle_files(handle_id)
    handle["code_on_disk"] = os.path.isdir(_pkg_dir(handle_id))
    handle["stats"] = _handle_stats(handle_id)
    return jsonify(handle)


@app.route("/api/handles", methods=["POST"])
def register_handle():
    body = request.get_json(force=True, silent=True) or {}
    settings = get_settings()
    doc, err = _manifest_doc({
        "id": body.get("id"),
        "name": body.get("name"),
        "description": body.get("description"),
        "entry_point": body.get("entry_point"),
        "runtime": body.get("runtime"),
        "image": body.get("image"),
        "network": settings["allow_network"] if body.get("network") is None
                   else body.get("network"),
        "timeout_s": body.get("timeout_s", settings["default_timeout_s"]),
    })
    if err:
        return jsonify({"error": err}), 400
    if store.exists(doc["id"]):
        return jsonify({"error": f"handle '{doc['id']}' already registered"}), 409

    _write_manifest(doc)
    main_py = os.path.join(_pkg_dir(doc["id"]), "main.py")
    if not os.path.exists(main_py):
        with open(main_py, "w", encoding="utf-8") as fh:
            fh.write(SKELETON_MAIN.format(hid=doc["id"]))
    doc["created_at"] = _now()
    doc["updated_at"] = doc["created_at"]
    store.put(doc)
    _audit("handle.register", "handle", doc["id"],
           f"registered handle '{doc['id']}' ({doc['entry_point']})")
    return jsonify(doc), 201


@app.route("/api/handles/<handle_id>", methods=["PUT"])
def update_handle(handle_id):
    handle = _handle_or_none(handle_id)
    if not handle:
        return jsonify({"error": "handle not found"}), 404
    body = request.get_json(force=True, silent=True) or {}
    changes = {}
    for field in ("name", "description", "image"):
        if field in body and body[field] != handle.get(field):
            changes[field] = body[field]
    if "dependencies" in body:
        deps = body.get("dependencies")
        if isinstance(deps, str):
            deps = [x.strip() for x in deps.split(",") if x.strip()]
        if not isinstance(deps, list):
            return jsonify({"error": "dependencies must be a list"}), 400
        deps = [str(x) for x in deps if str(x).strip()]
        if deps != (handle.get("dependencies") or []):
            changes["dependencies"] = deps
    if "entry_point" in body and body["entry_point"] != handle["entry_point"]:
        if not _ENTRY_RE.match(body["entry_point"] or ""):
            return jsonify({"error": "invalid entry_point"}), 400
        changes["entry_point"] = body["entry_point"]
    if "timeout_s" in body:
        try:
            t = max(1, min(int(body["timeout_s"]), TIMEOUT_MAX_S))
        except (TypeError, ValueError):
            return jsonify({"error": "timeout_s must be an integer"}), 400
        if t != handle.get("timeout_s"):
            changes["timeout_s"] = t
    if "network" in body and bool(body["network"]) != handle.get("network"):
        changes["network"] = bool(body["network"])
    if "runtime" in body:
        runtime = str(body["runtime"] or "light").strip().lower()
        if not _RUNTIME_RE.match(runtime):
            return jsonify({"error": "runtime must be a lowercase profile name"}), 400
        if runtime != (handle.get("runtime") or "light"):
            changes["runtime"] = runtime
    if not changes:
        return jsonify(handle)

    handle.update(changes)
    handle["updated_at"] = _now()
    store.put(handle)
    _write_manifest(handle)
    _audit("handle.update", "handle", handle_id,
           "updated " + ", ".join(sorted(changes)), details={"changes": changes})
    return jsonify(handle)


@app.route("/api/handles/<handle_id>/status", methods=["POST"])
def set_handle_status(handle_id):
    handle = _handle_or_none(handle_id)
    if not handle:
        return jsonify({"error": "handle not found"}), 404
    body = request.get_json(force=True, silent=True) or {}
    status = body.get("status")
    if status not in HANDLE_STATUSES:
        return jsonify({"error": "status must be active|inactive"}), 400
    if status != handle.get("status"):
        handle["status"] = status
        handle["updated_at"] = _now()
        store.put(handle)
        _audit(f"handle.{status if status == 'active' else 'inactivate'}",
               "handle", handle_id, f"handle '{handle_id}' is now {status}")
    return jsonify(handle)


@app.route("/api/handles/<handle_id>", methods=["DELETE"])
def delete_handle(handle_id):
    """Manual full delete: register doc + code directory. Run history and
    audit are kept — deleted handles remain visible in past runs."""
    handle = _handle_or_none(handle_id)
    if not handle:
        return jsonify({"error": "handle not found"}), 404
    pkg = _pkg_dir(handle_id)
    files = _handle_files(handle_id) if os.path.isdir(pkg) else []
    if os.path.isdir(pkg):
        shutil.rmtree(pkg)
    store.delete(handle_id)
    _audit("handle.delete", "handle", handle_id,
           f"deleted handle '{handle_id}' ({len(files)} files purged)",
           details={"entry_point": handle["entry_point"], "files": len(files)})
    return jsonify({"ok": True, "deleted": handle_id, "files_purged": len(files)})


@app.route("/api/handles/scan", methods=["POST"])
def scan_handles():
    scanned = scan_packages()
    _audit("handle.scan", "handle", "*",
           f"scanned packages/ — {len(scanned)} handle(s) upserted",
           details={"handles": scanned})
    return jsonify({"ok": True, "handles": scanned})


@app.route("/api/handles/<handle_id>/runs", methods=["GET"])
def handle_runs(handle_id):
    if not _handle_or_none(handle_id):
        return jsonify({"error": "handle not found"}), 404
    runs = _filter_runs(store.find({"type": "run"}), handle_id=handle_id,
                        status=request.args.get("status"))
    runs.sort(key=lambda r: r.get("started_at", ""), reverse=True)
    return jsonify(runs[:200])


@app.route("/api/handles/<handle_id>/files/<path:rel>", methods=["GET"])
def get_handle_file(handle_id, rel):
    """Read-only code viewer — path-contained inside the package dir."""
    if not _handle_or_none(handle_id):
        return jsonify({"error": "handle not found"}), 404
    root = os.path.realpath(_pkg_dir(handle_id))
    target = os.path.realpath(os.path.join(root, rel))
    if target != root and not target.startswith(root + os.sep):
        return jsonify({"error": "path escapes the package"}), 403
    if not os.path.isfile(target):
        return jsonify({"error": "file not found"}), 404
    with open(target, encoding="utf-8", errors="replace") as fh:
        content = fh.read(FILE_VIEW_LIMIT + 1)
    return jsonify({
        "path": rel,
        "truncated": len(content) > FILE_VIEW_LIMIT,
        "content": content[:FILE_VIEW_LIMIT],
    })


# ── task specs ───────────────────────────────────────────────────────────────

def _spec_doc(body, existing=None):
    objective = (body.get("objective") if existing is None
                 else body.get("objective", existing.get("objective")))
    handler_id = (body.get("handler_id") if existing is None
                  else body.get("handler_id", existing.get("handler_id")))
    if not objective or not str(objective).strip():
        return None, "objective is required"
    if not handler_id:
        return None, "handler_id is required (a task spec references a handle directly)"
    payload = body.get("payload", (existing or {}).get("payload") or {})
    if not isinstance(payload, dict):
        return None, "payload must be a JSON object"
    raw_timeout = (body.get("constraints") or {}).get(
        "timeout_s",
        (existing or {}).get("constraints", {}).get("timeout_s"))
    timeout_s = None
    if raw_timeout is not None:
        try:
            timeout_s = max(1, min(int(raw_timeout), TIMEOUT_MAX_S))
        except (TypeError, ValueError):
            return None, "constraints.timeout_s must be an integer"
    deps = body.get("dependencies", (existing or {}).get("dependencies") or [])
    if not isinstance(deps, list):
        return None, "dependencies must be a list of task-spec ids"
    mode = body.get("temporal_mode", (existing or {}).get("temporal_mode") or "sync")
    if mode not in ("sync", "async"):
        return None, "temporal_mode must be sync|async"
    priority = body.get("priority", (existing or {}).get("priority") or "normal")
    if priority not in PRIORITIES:
        return None, f"priority must be one of {PRIORITIES}"
    doc = {
        "id": (existing or {}).get("id") or _new_id("TASK"),
        "type": "task_spec",
        "objective": str(objective).strip(),
        "handler_id": handler_id,
        "payload": payload,
        "expected_output": body.get("expected_output",
                                    (existing or {}).get("expected_output") or ""),
        "priority": priority,
        "constraints": {
            "timeout_s": timeout_s,
            "deadline_s": (body.get("constraints") or {}).get("deadline_s",
                           (existing or {}).get("constraints", {}).get("deadline_s")),
        },
        "dependencies": deps,
        "temporal_mode": mode,
        "status": (existing or {}).get("status") or "active",
        "created_at": (existing or {}).get("created_at") or _now(),
        "updated_at": _now(),
    }
    return doc, None


@app.route("/api/tasks", methods=["GET"])
def list_tasks():
    specs = store.find({"type": "task_spec"})
    specs.sort(key=lambda s: s["id"])
    return jsonify(specs)


@app.route("/api/tasks/<spec_id>", methods=["GET"])
def get_task(spec_id):
    spec = store.get(spec_id)
    if not spec or spec.get("type") != "task_spec":
        return jsonify({"error": "task spec not found"}), 404
    spec["handler"] = store.get(spec["handler_id"])
    spec["runs"] = _filter_runs(store.find({"type": "run"}),
                                q=spec_id)[:20]
    return jsonify(spec)


@app.route("/api/tasks", methods=["POST"])
def create_task():
    body = request.get_json(force=True, silent=True) or {}
    doc, err = _spec_doc(body)
    if err:
        return jsonify({"error": err}), 400
    if not _handle_or_none(doc["handler_id"]):
        return jsonify({"error": f"handler '{doc['handler_id']}' is not registered"}), 400
    store.put(doc)
    _audit("spec.create", "task_spec", doc["id"],
           f"task spec '{doc['id']}' → handler '{doc['handler_id']}'")
    return jsonify(doc), 201


@app.route("/api/tasks/<spec_id>", methods=["PUT"])
def update_task(spec_id):
    spec = store.get(spec_id)
    if not spec or spec.get("type") != "task_spec":
        return jsonify({"error": "task spec not found"}), 404
    body = request.get_json(force=True, silent=True) or {}
    doc, err = _spec_doc(body, existing=spec)
    if err:
        return jsonify({"error": err}), 400
    if not _handle_or_none(doc["handler_id"]):
        return jsonify({"error": f"handler '{doc['handler_id']}' is not registered"}), 400
    store.put(doc)
    _audit("spec.update", "task_spec", spec_id,
           f"task spec '{spec_id}' updated")
    return jsonify(doc)


@app.route("/api/tasks/<spec_id>", methods=["DELETE"])
def delete_task(spec_id):
    spec = store.get(spec_id)
    if not spec or spec.get("type") != "task_spec":
        return jsonify({"error": "task spec not found"}), 404
    store.delete(spec_id)
    _audit("spec.delete", "task_spec", spec_id,
           f"task spec '{spec_id}' deleted")
    return jsonify({"ok": True, "deleted": spec_id})


@app.route("/api/tasks/<spec_id>/emit", methods=["POST"])
def emit_task(spec_id):
    """Resolve a task spec to its handler and dispatch synchronously."""
    spec = store.get(spec_id)
    if not spec or spec.get("type") != "task_spec":
        return jsonify({"error": "task spec not found"}), 404
    body = request.get_json(force=True, silent=True) or {}
    payload = dict(spec.get("payload") or {})
    override = body.get("payload") or {}
    if not isinstance(override, dict):
        return jsonify({"error": "payload override must be a JSON object"}), 400
    payload.update(override)
    if spec.get("temporal_mode") == "async":
        task, err, code = _task_doc({
            "handle_id": spec["handler_id"], "payload": payload,
            "objective": spec.get("objective"), "emitter": body.get("emitter") or "operator",
            "labels": {"task_spec": spec["id"]}, "priority": spec.get("priority"),
            "timeout_s": (spec.get("constraints") or {}).get("timeout_s"),
        })
        if err:
            return jsonify({"error": err}), code
        task["task_spec_id"] = spec["id"]
        store.put(task)
        _audit("spec.emit", "task_spec", spec_id,
               f"queued spec '{spec_id}' as {task['id']}",
               details={"task_id": task["id"], "state": task["state"]})
        _ensure_worker()
        return jsonify(task), 202
    resp = _execute_run(spec=spec, payload=payload)
    if resp[1] == 201:
        run = resp[0].get_json()
        _audit("spec.emit", "task_spec", spec_id,
               f"emitted spec '{spec_id}' → run {run['id']} ({run['status']})",
               details={"run_id": run["id"], "status": run["status"]})
    return resp


# ── async queue ──────────────────────────────────────────────────────────────
# A queued task is the durable unit between an emitter (WOS, another tool) and
# a run. The API server and the worker share the same CouchDB documents; the
# worker executes through the same backends as a synchronous run.


def _now_ms() -> int:
    return int(time.time() * 1000)


_CALLBACK_ALLOWED_HOSTS = {
    h.strip().lower() for h in os.environ.get(
        "CTES_CALLBACK_ALLOWED_HOSTS", "127.0.0.1,localhost,::1"
    ).split(",") if h.strip()
}
_CALLBACK_SECRET = os.environ.get("CTES_CALLBACK_SECRET", "")
_CALLBACK_THREADS = {}


def _callback_doc(raw):
    if raw is None:
        return None, None
    if not isinstance(raw, dict):
        return None, "callback must be an object"
    url = str(raw.get("url") or "").strip()
    if not url:
        return None, "callback.url is required"
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None, "callback.url must be an http(s) URL"
    if parts.hostname.lower() not in _CALLBACK_ALLOWED_HOSTS:
        return None, f"callback host '{parts.hostname}' is not allowed"
    events = raw.get("events") or ["completed", "failed"]
    if not isinstance(events, list) or not events:
        return None, "callback.events must be a non-empty list"
    events = [str(x).lower() for x in events]
    if any(x not in QUEUE_STATES for x in events):
        return None, "callback.events must contain queue states"
    try:
        timeout_s = max(1, min(int(raw.get("timeout_s") or 10), 60))
    except (TypeError, ValueError):
        return None, "callback.timeout_s must be an integer"
    return {"url": url, "events": events, "timeout_s": timeout_s}, None


def _task_links(task_id):
    return {
        "task": f"/api/queue/{task_id}",
        "events": f"/api/queue/{task_id}/events",
        "result": f"/api/queue/{task_id}/result",
    }


def _callback_payload(task):
    return {
        "task_id": task.get("id"),
        "handle_id": task.get("handle_id"),
        "emitter": task.get("emitter"),
        "state": task.get("state"),
        "event": task.get("state"),
        "run_id": task.get("run_id"),
        "duration_ms": task.get("duration_ms"),
        "labels": task.get("labels") or {},
        "result": task.get("result"),
        "error": task.get("error"),
        "links": _task_links(task.get("id", "")),
    }


def _deliver_callback(task_id):
    for attempt in range(1, 4):
        task = store.get(task_id)
        if not task or task.get("type") != "task":
            return
        cb = task.get("callback") or {}
        if task.get("callback_status") == "sent":
            return
        try:
            submitted = task.get("state")
            if submitted not in (cb.get("events") or []):
                return
        except Exception:
            return
        payload = _callback_payload(task)
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "CTES-callback/1",
            "X-CTES-Event": "task." + str(task.get("state")),
            "X-CTES-Task": str(task.get("id")),
            "X-CTES-Timestamp": str(int(time.time())),
        }
        if _CALLBACK_SECRET:
            headers["X-CTES-Signature"] = "sha256=" + hmac.new(
                _CALLBACK_SECRET.encode("utf-8"), body, hashlib.sha256
            ).hexdigest()
        status, error = None, None
        try:
            req = urllib.request.Request(cb["url"], data=body, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=int(cb.get("timeout_s") or 10)) as res:
                status = res.status
                if not 200 <= status < 300:
                    error = f"HTTP {status}"
        except urllib.error.HTTPError as exc:
            status, error = exc.code, f"HTTP {exc.code}"
        except Exception as exc:
            error = f"{type(exc).__name__}: {exc}"
        task = store.get(task_id) or task
        attempts = list(task.get("callback_attempts") or [])
        attempts.append({"ts": _now(), "attempt": attempt, "status": status, "error": error})
        task["callback_attempts"] = attempts[-20:]
        if error:
            task["callback_status"] = "failed"
            task["callback_error"] = error
            store.put(task)
            if attempt < 3:
                time.sleep(2 ** attempt)
            continue
        task["callback_status"] = "sent"
        task.pop("callback_error", None)
        task["callback_sent_at"] = _now()
        store.put(task)
        return
    _audit("callback.failed", "task", task_id,
           f"callback failed for {task_id}", details={"error": task.get("callback_error")})


def _dispatch_callback(task_id):
    if not task_id:
        return
    thread = _CALLBACK_THREADS.get(task_id)
    if thread and thread.is_alive():
        return
    thread = threading.Thread(target=_deliver_callback, args=(task_id,),
                              name=f"ctes-callback-{task_id[-8:]}", daemon=True)
    _CALLBACK_THREADS[task_id] = thread
    thread.start()


def _task_event(task, state, note=""):
    events = task.setdefault("events", [])
    events.append({
        "ts": _now(), "ts_ms": _now_ms(), "seq": len(events),
        "state": state, "note": note,
    })


def _task_doc(body: dict):
    handle_id = str(body.get("handle_id") or "").strip()
    handle = _handle_or_none(handle_id)
    if not handle:
        return None, "handle not found", 404
    if handle.get("status", "active") != "active":
        return None, f"handle '{handle_id}' is inactive", 409
    payload = body.get("payload") if body.get("payload") is not None else {}
    if not isinstance(payload, (dict, list)):
        return None, "payload must be a JSON object or array", 400
    priority = body.get("priority") or "normal"
    if priority not in PRIORITIES:
        return None, f"priority must be one of {PRIORITIES}", 400
    try:
        timeout_s = int(body.get("timeout_s") or handle.get("timeout_s")
                        or get_settings()["default_timeout_s"])
    except (TypeError, ValueError):
        return None, "timeout_s must be an integer", 400
    timeout_s = max(1, min(timeout_s, TIMEOUT_MAX_S))
    labels = body.get("labels") if isinstance(body.get("labels"), dict) else {}
    callback, cb_err = _callback_doc(body.get("callback"))
    if cb_err:
        return None, cb_err, 400
    now = _now()
    doc = {
        "id": _new_id("QTASK"),
        "type": "task",
        "state": "pending",
        "handle_id": handle_id,
        "objective": str(body.get("objective") or handle.get("name") or handle_id),
        "payload": payload,
        "emitter": str(body.get("emitter") or "operator"),
        "labels": labels,
        "priority": priority,
        "idempotency_key": body.get("idempotency_key"),
        "callback": callback,
        "callback_status": "pending" if callback else None,
        "timeout_s": timeout_s,
        "attempts": 0,
        "created_at": now,
        "submitted_at": now,
        "updated_at": now,
        "events": [{"ts": now, "ts_ms": _now_ms(), "seq": 0, "state": "Pending",
                    "note": f"submitted by {body.get('emitter') or 'operator'}"}],
    }
    return doc, None, None


def _active_task_for_key(key):
    if not key:
        return None
    for task in store.find({"type": "task", "idempotency_key": key}):
        if task.get("idempotency_key") == key and task.get("state") in QUEUE_ACTIVE:
            return task
    return None


@app.route("/api/queue", methods=["POST"])
def submit_queue_task():
    body = request.get_json(force=True, silent=True) or {}
    existing = _active_task_for_key(body.get("idempotency_key"))
    if existing:
        return jsonify(existing), 200
    doc, err, code = _task_doc(body)
    if err:
        return jsonify({"error": err}), code
    store.put(doc)
    _audit("queue.submit", "task", doc["id"],
           f"queued {doc['handle_id']} for {doc['emitter']}",
           details={"handle_id": doc["handle_id"], "emitter": doc["emitter"],
                    "labels": doc["labels"]})
    _ensure_worker()
    return jsonify({**doc, "links": _task_links(doc["id"])}), 202


@app.route("/api/queue", methods=["GET"])
def list_queue_tasks():
    state = request.args.get("state")
    emitter = request.args.get("emitter")
    handle_id = request.args.get("handle_id")
    run_id = request.args.get("run_id")
    tasks = store.find({"type": "task"})
    if run_id:
        tasks = [t for t in tasks if t.get("run_id") == run_id]
    if state:
        tasks = [t for t in tasks if t.get("state") == state]
    if emitter:
        tasks = [t for t in tasks if t.get("emitter") == emitter]
    if handle_id:
        tasks = [t for t in tasks if t.get("handle_id") == handle_id]
    priority = {"high": 0, "normal": 1, "low": 2}
    state_rank = {"running": 0, "pending": 1, "completed": 2,
                  "failed": 3, "cancelled": 4}
    # Stable sorts: newest first within a state, then priority, then state.
    tasks.sort(key=lambda t: t.get("created_at", ""), reverse=True)
    tasks.sort(key=lambda t: priority.get(t.get("priority"), 1))
    tasks.sort(key=lambda t: state_rank.get(t.get("state"), 9))
    try:
        limit = max(1, min(int(request.args.get("limit", 100)), 500))
    except ValueError:
        limit = 100
    return jsonify(tasks[:limit])


@app.route("/api/queue/<task_id>", methods=["GET"])
def get_queue_task(task_id):
    task = store.get(task_id)
    if not task or task.get("type") != "task":
        return jsonify({"error": "task not found"}), 404
    run = store.get(task.get("run_id")) if task.get("run_id") else None
    ids = {task_id}
    if task.get("run_id"):
        ids.add(task["run_id"])
    audit = []
    seen = set()
    for entity_id in ids:
        selector = {"type": "audit", "entity_id": entity_id}
        try:
            entries = store.find(selector, sort=[{"ts": "desc"}], limit=80)
        except Exception:
            entries = store.find(selector, limit=400)
            entries.sort(key=lambda e: e.get("ts", ""), reverse=True)
        for entry in entries:
            if entry.get("id") not in seen:
                seen.add(entry.get("id"))
                audit.append(entry)
    audit.sort(key=lambda e: e.get("ts", ""), reverse=True)
    return jsonify({**task, "run": run, "audit": audit[:40],
                    "links": _task_links(task_id),
                    "terminal": task.get("state") in ("completed", "failed", "cancelled")})


@app.route("/api/queue/<task_id>/events", methods=["GET"])
def get_queue_events(task_id):
    task = store.get(task_id)
    if not task or task.get("type") != "task":
        return jsonify({"error": "task not found"}), 404
    try:
        after = max(0, int(request.args.get("after_seq", 0)))
    except ValueError:
        after = 0
    events = []
    for index, e in enumerate(task.get("events") or []):
        seq = e.get("seq", index)
        if seq >= after:
            events.append({**e, "seq": seq})
    next_seq = (max((e.get("seq", i) for i, e in enumerate(task.get("events") or [])),
                    default=-1) + 1)
    return jsonify({
        "task_id": task_id, "state": task.get("state"),
        "events": events, "next_seq": next_seq,
        "terminal": task.get("state") in ("completed", "failed", "cancelled"),
    })


@app.route("/api/queue/<task_id>/result", methods=["GET"])
def get_queue_result(task_id):
    task = store.get(task_id)
    if not task or task.get("type") != "task":
        return jsonify({"error": "task not found"}), 404
    run = store.get(task.get("run_id")) if task.get("run_id") else None
    include_logs = request.args.get("include_logs", "").lower() in ("1", "true", "yes")
    payload = {
        "task_id": task_id,
        "state": task.get("state"),
        "handle_id": task.get("handle_id"),
        "emitter": task.get("emitter"),
        "labels": task.get("labels") or {},
        "run_id": task.get("run_id"),
        "result": task.get("result"),
        "error": task.get("error"),
        "duration_ms": task.get("duration_ms"),
        "finished_at": task.get("finished_at"),
        "links": _task_links(task_id),
    }
    if include_logs and run:
        payload["stdout"] = run.get("stdout")
        payload["stderr"] = run.get("stderr")
        payload["run"] = run
    return jsonify(payload)


def _raw_doc(doc_id):
    if hasattr(store, "db"):
        return store.db.get(doc_id)
    return store.get(doc_id)


def _clean_doc(doc):
    return store._clean(doc) if hasattr(store, "_clean") else dict(doc)


def _cas_write(raw):
    """Revision-checked write (CouchDB rejects stale ``_rev`` with 409)."""
    if not raw or not raw.get("_id") and not raw.get("id"):
        return False
    doc_id = raw.get("_id") or raw.get("id")
    try:
        if hasattr(store, "db"):
            raw["_id"] = doc_id
            store.db[doc_id] = raw
        else:
            stored = dict(raw)
            stored["id"] = doc_id
            store.put(stored)
        return True
    except Exception:
        return False


def _reap_expired_tasks():
    """Return expired ``running`` leases to ``pending`` (bounded query)."""
    now = _now_ms()
    reaped = 0
    try:
        expired = store.find({"type": "task", "state": "running",
                              "lease_until_ms": {"$lt": now}}, limit=100)
    except Exception:
        return 0
    for candidate in expired:
        task_id = candidate.get("id")
        if not task_id:
            continue
        raw = _raw_doc(task_id)
        if not raw or raw.get("state") != "running":
            continue
        lease = raw.get("lease_until_ms")
        if not lease or int(lease) >= now:
            continue
        raw["state"] = "pending"
        raw["updated_at"] = _now()
        raw["last_error"] = "lease expired — worker may have stopped"
        _task_event(raw, "Pending", "lease expired; returned to queue")
        if _cas_write(raw):
            reaped += 1
    return reaped


def _is_poll_task(task):
    return ((task.get("labels") or {}).get("job") == "poll"
            or task.get("handle_id") == "wos-poll")


def _is_ivs_task(task):
    return ((task.get("labels") or {}).get("job") == "ivs"
            or task.get("handle_id") == "wos-ivs")


def _claim_candidate_ids(lane, limit=32):
    if lane in ("heavy", "poll", "ivs"):
        rows = store.query_view(
            "ctes-queue", "by_lane_queue",
            startkey=["pending", lane, 0, ""],
            endkey=["pending", lane, 2, "\uffff"], limit=limit)
    else:
        rows = store.query_view(
            "ctes-queue", "by_state_queue",
            startkey=["pending", 0, ""],
            endkey=["pending", 2, "\uffff"], limit=limit)
    return [row["id"] for row in rows if row.get("id")]


def _claim_next_task(lane=None):
    """Claim one pending task using the lane-aware view and a CAS write."""
    worker_id = os.environ.get("CTES_WORKER_ID", "ctes-worker")
    try:
        candidates = _claim_candidate_ids(lane)
    except Exception:
        return None
    for task_id in candidates:
        raw = _raw_doc(task_id)
        if not raw or raw.get("state") != "pending":
            continue
        if lane == "poll" and not _is_poll_task(raw):
            continue
        if lane == "ivs" and not _is_ivs_task(raw):
            continue
        if lane == "heavy" and (_is_poll_task(raw) or _is_ivs_task(raw)):
            continue
        now = _now_ms()
        raw["state"] = "running"
        raw["worker_id"] = worker_id
        raw["started_at"] = _now()
        raw["updated_at"] = raw["started_at"]
        raw["attempts"] = int(raw.get("attempts") or 0) + 1
        raw["lease_until_ms"] = now + (int(raw.get("timeout_s") or 60) + QUEUE_LEASE_EXTRA_S) * 1000
        _task_event(raw, "Running", f"claimed by {worker_id}")
        if _cas_write(raw):
            return _clean_doc(raw)
    return None


def _finish_task(task, run=None, error=None):
    task = store.get(task["id"]) or task
    task["finished_at"] = _now()
    task["updated_at"] = task["finished_at"]
    task["lease_until_ms"] = 0
    if run:
        task["run_id"] = run.get("id")
        task["result"] = run.get("result")
        task["error"] = run.get("error")
        task["duration_ms"] = run.get("duration_ms")
        task["state"] = "completed" if run.get("status") == "completed" else "failed"
        note = (f"completed — run {run.get('id')}" if task["state"] == "completed"
                else f"failed — {run.get('error') or run.get('status')}")
        _task_event(task, task["state"].capitalize(), note)
    else:
        task["state"] = "failed"
        task["error"] = error or "execution failed"
        _task_event(task, "Failed", task["error"])
    store.put(task)
    _audit("queue." + task["state"], "task", task["id"],
           f"{task['state']} {task.get('handle_id')}",
           details={"run_id": task.get("run_id"), "error": task.get("error")})
    if task.get("callback"):
        _dispatch_callback(task["id"])
    return task


def _backfill_legacy_tasks():
    """Give pre-task run docs one deterministic task parent.

    Runs created before the unified model have no task. The Execution Queue is
    the only execution surface now, so every legacy run is wrapped in a task
    envelope once. The operation is idempotent: a run that already has a task
    is skipped.
    """
    linked = {t.get("run_id") for t in store.find({"type": "task"}) if t.get("run_id")}
    created = 0
    for run in store.find({"type": "run"}):
        run_id = run.get("id")
        if not run_id or run_id in linked:
            continue
        task_id = run.get("task_id") or f"QTASK-LEGACY-{run_id}"
        existing = store.get(task_id)
        if existing and existing.get("type") == "task":
            linked.add(run_id)
            continue
        started = run.get("started_at") or run.get("ended_at") or _now()
        ended = run.get("ended_at") or started
        state = "completed" if run.get("status") == "completed" else "failed"
        note = (f"backfilled from run {run_id}" if state == "completed"
                else f"backfilled from run {run_id} — {run.get('error') or run.get('status')}")
        events = [
            {"ts": started, "ts_ms": 0, "state": "Pending", "note": "legacy run backfill"},
            {"ts": started, "ts_ms": 0, "state": "Running", "note": "legacy run backfill"},
            {"ts": ended, "ts_ms": 0, "state": state.capitalize(), "note": note},
        ]
        doc = {
            "id": task_id, "type": "task", "state": state,
            "handle_id": run.get("handle_id"),
            "objective": run.get("handle_name") or f"Legacy run {run_id}",
            "payload": run.get("input"),
            "emitter": run.get("emitter") or "operator",
            "labels": {**(run.get("labels") or {}), "legacy": True},
            "priority": "normal", "idempotency_key": None,
            "timeout_s": run.get("timeout_s") or 60, "attempts": 1,
            "created_at": started, "submitted_at": started,
            "started_at": started, "finished_at": ended,
            "updated_at": ended, "events": events,
            "run_id": run_id, "result": run.get("result"),
            "error": run.get("error"), "duration_ms": run.get("duration_ms"),
        }
        if run.get("task_spec_id"):
            doc["task_spec_id"] = run["task_spec_id"]
        store.put(doc)
        created += 1
    if created:
        print(f"[ctes] backfilled {created} legacy run(s) into tasks",
              file=sys.stderr, flush=True)
    return created


def _backfill_task_durations():
    """Attach duration to task docs created before duration was recorded."""
    changed = 0
    for task in store.find({"type": "task"}):
        if task.get("run_id") and task.get("duration_ms") is None:
            run = store.get(task["run_id"])
            if run and run.get("duration_ms") is not None:
                task["duration_ms"] = run.get("duration_ms")
                task["updated_at"] = task.get("updated_at") or _now()
                store.put(task)
                changed += 1
    return changed


def _run_startup_backfills():
    """Run the one-time legacy backfills once per DB (persisted marker).

    Every server/worker process imports this module; before this marker each
    import scanned all runs and tasks. Now only the retention leader runs the
    migration, and only when the DB's schema marker is behind.
    """
    marker = None
    try:
        marker = store.get("META-backfill")
    except Exception:
        marker = None
    if marker and int(marker.get("version") or 0) >= _BACKFILL_VERSION:
        return False
    _backfill_legacy_tasks()
    _backfill_task_durations()
    try:
        store.put({"id": "META-backfill", "type": "meta",
                   "version": _BACKFILL_VERSION, "updated_at": _now()})
    except Exception as exc:
        print(f"[ctes] backfill marker write failed: {type(exc).__name__}: {exc}",
              file=sys.stderr, flush=True)
    return True


# ── global retention ────────────────────────────────────────────────────────

def _purge_selector(selector, batch=RETENTION_PURGE_BATCH,
                    sleep_s=RETENTION_SLEEP_S, renew=None):
    """Purge matching docs in batches using CouchDB ``_purge``.

    Batched and throttled so a large legacy backlog drains without flooding
    CouchDB; ``renew`` (a lease callback) is checked between batches so a
    process that lost leadership stops purging.
    """
    purged = 0
    for _ in range(100_000):
        if renew is not None and not renew():
            break
        try:
            ids = store.find_ids(selector, limit=batch)
        except Exception as exc:
            print(f"[ctes] retention query failed: {type(exc).__name__}: {exc}",
                  file=sys.stderr, flush=True)
            break
        if not ids:
            break
        try:
            n = store.purge_many(ids)
        except Exception as exc:
            print(f"[ctes] retention purge failed: {type(exc).__name__}: {exc}",
                  file=sys.stderr, flush=True)
            break
        purged += n
        if n <= 0:
            break
        if sleep_s:
            time.sleep(sleep_s)
        if len(ids) < batch:
            break
    return purged


def run_retention(stamp_ms=None, *, batch=RETENTION_PURGE_BATCH,
                  sleep_s=RETENTION_SLEEP_S, renew=None):
    """Delete terminal logs older than ``retention_days`` (default 3 days).

    Purges audit entries, terminal tasks (``completed|failed|cancelled`` with
    ``finished_at`` before the cutoff), and runs started before the cutoff.
    Pending/running tasks, handles, task specs, settings and queue lease/meta
    documents are never touched.
    """
    days = max(1, min(int(get_settings().get("retention_days") or 3), 365))
    cutoff_ms = int(stamp_ms or _now_ms()) - days * 86400000
    cutoff_iso = datetime.fromtimestamp(
        cutoff_ms / 1000, timezone.utc).isoformat(
            timespec="seconds").replace("+00:00", "Z")
    counts = {"audit": 0, "tasks": 0, "runs": 0}
    counts["audit"] = _purge_selector(
        {"type": "audit", "ts": {"$lt": cutoff_iso}},
        batch=batch, sleep_s=sleep_s, renew=renew)
    for state in ("completed", "failed", "cancelled"):
        counts["tasks"] += _purge_selector(
            {"type": "task", "state": state,
             "finished_at": {"$lt": cutoff_iso}},
            batch=batch, sleep_s=sleep_s, renew=renew)
    counts["runs"] = _purge_selector(
        {"type": "run", "started_at": {"$lt": cutoff_iso}},
        batch=batch, sleep_s=sleep_s, renew=renew)
    return counts


_RETENTION_THREAD = None


def _retention_loop(stop=None):
    lease = LeaderLease(store, "ctes-retention")
    while not (stop and stop.is_set()):
        try:
            if not lease.hold():
                _sleep(stop, lease.retry_s)
                continue
            _run_startup_backfills()
            counts = run_retention(renew=lease.hold)
            if any(counts.values()):
                print(f"[ctes] retention: purged {counts}", file=sys.stderr, flush=True)
            # Keep the lease alive while waiting for the next sweep.
            deadline = time.monotonic() + RETENTION_INTERVAL_S
            while not (stop and stop.is_set()):
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                if not lease.hold():
                    break
                _sleep(stop, min(10.0, remaining))
        except Exception as exc:
            print(f"[ctes] retention loop: {type(exc).__name__}: {exc}",
                  file=sys.stderr, flush=True)
            _sleep(stop, 10.0)


def _ensure_retention_worker():
    if "pytest" in sys.modules:
        return None
    global _RETENTION_THREAD
    if _RETENTION_THREAD and _RETENTION_THREAD.is_alive():
        return _RETENTION_THREAD
    _RETENTION_THREAD = threading.Thread(
        target=_retention_loop, name="ctes-retention", daemon=True)
    _RETENTION_THREAD.start()
    return _RETENTION_THREAD


def _run_queued_task(task):
    run, err, code = _perform_run(
        direct=task["handle_id"], payload=task.get("payload") or {},
        timeout_s=task.get("timeout_s"),
        meta={"task_id": task["id"], "emitter": task.get("emitter"),
              "labels": task.get("labels") or {}})
    return _finish_task(task, run=run, error=err)


def _drain_once(lane=None):
    """Claim and execute one queued task. Returns True if something ran."""
    task = _claim_next_task(lane=lane)
    if not task:
        return False
    try:
        _run_queued_task(task)
    except BaseException as exc:  # never leave a task silently running
        _finish_task(task, error=f"{type(exc).__name__}: {exc}")
    return True


_QUEUE_THREADS = {}
_QUEUE_LOCK = threading.Lock()
_LANE_LEASES = {}
_LANE_LEASE_LOCK = threading.Lock()
_WORKER_OWNER = (f"{os.environ.get('CTES_WORKER_ID', 'ctes-worker')}:"
                 f"{os.getpid()}:{uuid.uuid4().hex[:6]}")


def _lane_lease(lane):
    key = lane or "any"
    with _LANE_LEASE_LOCK:
        lease = _LANE_LEASES.get(key)
        if lease is None:
            lease = LeaderLease(store, f"ctes-lane-{key}", owner=_WORKER_OWNER)
            _LANE_LEASES[key] = lease
        return lease


def _sleep(stop, seconds):
    if stop:
        stop.wait(seconds)
    else:
        time.sleep(seconds)


def _ensure_worker():
    if os.environ.get("CTES_QUEUE_WORKER", "1").strip() == "0":
        return
    with _QUEUE_LOCK:
        for lane, name in (("heavy", "ctes-worker"),
                           ("poll", "ctes-poll-worker"),
                           ("ivs", "ctes-ivs-worker")):
            thread = _QUEUE_THREADS.get(lane)
            if thread and thread.is_alive():
                continue
            thread = threading.Thread(target=_worker_loop, args=(lane,), name=name,
                                      daemon=True)
            _QUEUE_THREADS[lane] = thread
            thread.start()


def _worker_loop(lane=None, stop=None):
    """Drain one lane, optionally only while this process holds its lease.

    Idle polling backs off 2s → 5s → 10s and resets on work, so an idle
    deployment is not hammering CouchDB every two seconds. The bounded
    expired-lease reaper runs on its own throttle rather than in every claim.
    """
    lease = _lane_lease(lane)
    delay = QUEUE_WORKER_POLL_S
    next_reap_ms = 0
    while not (stop and stop.is_set()):
        if not lease.hold():
            _sleep(stop, lease.retry_s)
            continue
        try:
            now = _now_ms()
            if now >= next_reap_ms:
                _reap_expired_tasks()
                next_reap_ms = now + int(REAPER_INTERVAL_S * 1000)
            if _drain_once(lane=lane):
                delay = QUEUE_WORKER_POLL_S
                continue
            _sleep(stop, delay)
            if delay < 5.0:
                delay = 5.0
            elif delay < QUEUE_WORKER_MAX_BACKOFF_S:
                delay = min(QUEUE_WORKER_MAX_BACKOFF_S, delay * 2)
        except Exception as exc:  # keep the worker alive; log to stderr
            print(f"[ctes] {lane or 'queue'} worker: {type(exc).__name__}: {exc}",
                  file=sys.stderr, flush=True)
            _sleep(stop, delay)


# ── runs ─────────────────────────────────────────────────────────────────────

def _perform_run(spec=None, payload=None, direct=None, backend=None,
                 timeout_s=None, meta=None):
    """Execute a handle and persist the run; returns (run, error, status)."""
    if spec:
        handle_id = spec["handler_id"]
    else:
        handle_id = direct
    handle = _handle_or_none(handle_id)
    if not handle:
        return None, "handle not found", 404
    if handle.get("status", "active") != "active":
        return None, f"handle '{handle_id}' is inactive — activate it before running", 409
    pkg = _pkg_dir(handle_id)
    if not os.path.isdir(pkg):
        return None, f"handle code missing on disk ({handle['code_path']})", 409

    settings = get_settings()
    try:
        timeout_s = int(timeout_s or (spec or {}).get("constraints", {}).get("timeout_s")
                        or handle.get("timeout_s") or settings["default_timeout_s"])
    except (TypeError, ValueError):
        return None, "timeout_s must be an integer", 400
    timeout_s = max(1, min(timeout_s, TIMEOUT_MAX_S))

    if payload is not None and not isinstance(payload, (dict, list)):
        return None, "input must be a JSON object or array", 400

    started_at = _now()
    runtime = (handle.get("runtime")
               or os.environ.get("CTES_DEFAULT_RUNTIME", "light")).strip().lower()
    handle = {**handle, "runtime": runtime}
    outcome = backends.execute(
        pkg, handle["entry_point"], payload, timeout_s,
        image=handle.get("image"), network=handle.get("network", False),
        backend=(backend or handle.get("backend") or settings["default_backend"]),
        runtime=runtime, run_id=handle_id)
    run = _run_doc(handle, payload, outcome, timeout_s, started_at, spec=spec,
                   meta=meta)
    store.put(run)
    _prune_runs()
    return run, None, 201


def _execute_run(spec=None, payload=None, direct=None, backend=None,
                 timeout_s=None):
    """Synchronous dispatch — still a task, so the journal has one parent."""
    handle_id = spec["handler_id"] if spec else direct
    objective = (spec.get("objective") if spec else "")
    labels = {"mode": "sync"}
    if spec:
        labels["task_spec"] = spec.get("id")
    task, err, code = _task_doc({
        "handle_id": handle_id, "payload": payload,
        "objective": objective or f"Run {handle_id}",
        "emitter": "operator", "labels": labels,
        "priority": (spec or {}).get("priority") or "normal",
        "timeout_s": timeout_s or ((spec or {}).get("constraints") or {}).get("timeout_s"),
    })
    if err:
        return jsonify({"error": err}), code
    if spec:
        task["task_spec_id"] = spec["id"]
    task["state"] = "running"
    task["started_at"] = _now()
    task["updated_at"] = task["started_at"]
    task["attempts"] = 1
    _task_event(task, "Running", "synchronous dispatch")
    store.put(task)
    run, err, code = _perform_run(
        spec=spec, payload=payload, direct=direct, backend=backend,
        timeout_s=timeout_s,
        meta={"task_id": task["id"], "emitter": "operator", "labels": labels})
    if err:
        _finish_task(task, error=err)
        return jsonify({"error": err}), code
    _finish_task(task, run=run)
    return jsonify(run), 201


@app.route("/api/runs", methods=["POST"])
def create_run():
    body = request.get_json(force=True, silent=True) or {}
    return _execute_run(
        direct=body.get("handle_id"), payload=body.get("input", {}),
        backend=body.get("backend"), timeout_s=body.get("timeout_s"))


@app.route("/api/runs", methods=["GET"])
def list_runs():
    runs = _filter_runs(
        store.find({"type": "run"}),
        handle_id=request.args.get("handle_id"),
        status=request.args.get("status"),
        q=request.args.get("q"),
        since_ms=request.args.get("since_ms"))
    runs.sort(key=lambda r: r.get("started_at", ""), reverse=True)
    try:
        offset = max(0, int(request.args.get("offset", 0)))
        limit = max(1, min(int(request.args.get("limit", 200)), 200))
    except ValueError:
        offset, limit = 0, 200
    return jsonify(runs[offset:offset + limit])


@app.route("/api/runs/<run_id>", methods=["GET"])
def get_run(run_id):
    run = store.get(run_id)
    if not run or run.get("type") != "run":
        return jsonify({"error": "run not found"}), 404
    return jsonify(run)


@app.route("/api/runs", methods=["DELETE"])
def clear_runs():
    deleted = 0
    deleted_ids = set()
    for run in store.find({"type": "run"}):
        if store.delete(run["id"]):
            deleted += 1
            deleted_ids.add(run["id"])
    deleted_tasks = 0
    for task in store.find({"type": "task"}):
        if task.get("run_id") in deleted_ids:
            if store.delete(task["id"]):
                deleted_tasks += 1
    _audit("runs.clear", "run", "*",
           f"cleared execution history ({deleted} runs, {deleted_tasks} tasks)")
    return jsonify({"ok": True, "deleted": deleted, "tasks_deleted": deleted_tasks})


# ── audit ────────────────────────────────────────────────────────────────────

@app.route("/api/audit", methods=["GET"])
def list_audit():
    action = request.args.get("action")
    entity_type = request.args.get("entity_type")
    entity_id = request.args.get("entity_id")
    selector = {"type": "audit"}
    if action:
        selector["action"] = action
    if entity_type:
        selector["entity_type"] = entity_type
    if entity_id:
        selector["entity_id"] = entity_id
    try:
        entries = store.find(selector, sort=[{"ts": "desc"}], limit=300)
    except Exception:
        entries = store.find(selector, limit=3000)
        entries.sort(key=lambda e: e.get("ts", ""), reverse=True)
    return jsonify(entries[:300])


# ── settings ─────────────────────────────────────────────────────────────────

@app.route("/api/settings", methods=["GET"])
def read_settings():
    info = backends.backend_info()
    return jsonify({
        "settings": get_settings(),
        "environment": {
            "docker_image": info["docker_image"],
            "docker_image_ready": info["docker_image_ready"],
            "docker_cli": info["docker_cli"],
            "docker_mem": backends.DOCKER_MEM,
            "docker_cpus": backends.DOCKER_CPUS,
            "default_runtime": os.environ.get("CTES_DEFAULT_RUNTIME", "light"),
            "runtime_profiles": backends.profile_info(),
            "couchdb_url": os.environ.get("COUCHDB_URL", "http://localhost:5984"),
            "db": store.db_name,
            "packages_dir": os.path.relpath(PACKAGES_DIR, _HERE),
        },
    })


@app.route("/api/settings", methods=["PUT"])
def write_settings():
    body = request.get_json(force=True, silent=True) or {}
    clean, err = _validate_settings(body)
    if err:
        return jsonify({"error": err}), 400
    current = store.get("settings") or {}
    doc = {"id": "settings", "type": "settings",
           "created_at": current.get("created_at") or _now(),
           "updated_at": _now(), **clean}
    store.put(doc)
    changed = {k: {"from": current.get(k, DEFAULT_SETTINGS[k]), "to": clean[k]}
               for k in clean
               if current.get(k, DEFAULT_SETTINGS[k]) != clean[k]}
    if changed:
        _audit("settings.update", "settings", "settings",
               "updated " + ", ".join(sorted(changed)), details={"changes": changed})
    return jsonify(doc)


# ── self monitoring ──────────────────────────────────────────────────────────

@app.route("/api/self", methods=["GET"])
def self_monitor():
    # Counts come from reduce views (single small rows), never by downloading
    # the audit/task/run corpora. Field projection keeps run queries tiny.
    counts = _metrics_counts()
    docs = store.find({"type": "handle"})
    active = [d for d in docs if d.get("status") == "active"]
    code_missing = [d for d in docs if not os.path.isdir(_pkg_dir(d["id"]))]
    queue = {}
    by_status = {}
    task_total = 0
    run_total = 0
    task_specs_total = 0
    settings_total = 0
    for (kind, key), n in counts.items():
        if kind == "task":
            queue[key] = queue.get(key, 0) + n
            task_total += n
        elif kind == "run":
            by_status[key] = by_status.get(key, 0) + n
            run_total += n
        elif kind == "task_spec":
            task_specs_total += n
        elif kind == "settings":
            settings_total += n
    if not counts:
        tasks = store.find({"type": "task"}, fields=["id", "state"])
        for t in tasks:
            queue[t.get("state", "?")] = queue.get(t.get("state", "?"), 0) + 1
        task_total = len(tasks)
        runs = store.find({"type": "run"}, fields=["id", "status"])
        for r in runs:
            by_status[r.get("status", "?")] = by_status.get(r.get("status", "?"), 0) + 1
        run_total = len(runs)
        task_specs_total = len(store.find({"type": "task_spec"}, fields=["id"]))
        settings_total = 1 if store.exists("settings") else 0
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat().replace("+00:00", "Z")
    try:
        recent = store.find({"type": "run", "started_at": {"$gte": cutoff}},
                            fields=["id", "status", "started_at"], limit=10_000)
    except Exception:
        recent = store.find({"type": "run", "started_at": {"$gte": cutoff}},
                            fields=["id", "status", "started_at"])
    recent_ok = [r for r in recent if r.get("status") == "completed"]
    try:
        failures = store.find({"type": "run",
                               "status": {"$in": ["failed", "timed_out"]}},
                              fields=["id", "handle_id", "status", "error",
                                      "started_at"], limit=500)
    except Exception:
        failures = []
    failures.sort(key=lambda r: r.get("started_at", ""), reverse=True)
    last_fail = failures[0] if failures else None
    disk = 0
    for dirpath, _, filenames in os.walk(PACKAGES_DIR):
        for fn in filenames:
            try:
                disk += os.path.getsize(os.path.join(dirpath, fn))
            except OSError:
                pass
    type_counts = {
        "handle": len(docs),
        "task_spec": task_specs_total,
        "task": task_total,
        "run": run_total,
        "audit": _audit_count(),
        "settings": settings_total,
    }
    return jsonify({
        "generated_at": _now(),
        "uptime_s": int(time.time() - BOOTED_AT),
        "store": {"db": store.db_name, "docs": type_counts},
        "register": {"handles": len(docs), "active": len(active),
                     "inactive": len(docs) - len(active),
                     "code_missing": len(code_missing),
                     "code_missing_ids": [d["id"] for d in code_missing]},
        "task_specs": type_counts.get("task_spec", 0),
        "queue": {"total": task_total, **queue},
        "runs": {"total": run_total, "by_status": by_status,
                 "last_24h": len(recent),
                 "success_rate_24h": round(len(recent_ok) / len(recent), 3)
                                     if recent else None,
                 "last_failure": ({k: last_fail.get(k) for k in
                                   ("id", "handle_id", "status", "error",
                                    "started_at")} if last_fail else None)},
        "backends": backends.backend_info(),
        "packages": {"handles_on_disk": len(os.listdir(PACKAGES_DIR))
                     if os.path.isdir(PACKAGES_DIR) else 0,
                     "disk_bytes": disk},
        "settings": get_settings(),
    })


# ── export ───────────────────────────────────────────────────────────────────

@app.route("/api/export", methods=["GET"])
def export_data():
    return jsonify({
        "exported_at": _now(),
        "handles": store.find({"type": "handle"}),
        "task_specs": store.find({"type": "task_spec"}),
        "queue": store.find({"type": "task"})[:500],
        "settings": get_settings(),
        "runs": store.find({"type": "run"})[:500],
        "audit": store.find({"type": "audit"})[:500],
    })


# ── plate ────────────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.route("/<path:path>")
def static_files(path):
    return send_from_directory(app.static_folder, path)


if "pytest" not in sys.modules:
    _ensure_retention_worker()
    _ensure_worker()


if __name__ == "__main__":
    port = int(os.environ.get("CTES_PORT", "5015"))
    print("CTES — Computation Task Execution System (app shell)")
    info = backends.backend_info()
    print(f"   backend: {info['default']} (docker cli: {info['docker_cli']})")
    print(f"   Open: http://localhost:{port}")
    app.run(host="0.0.0.0", port=port, debug=True)
