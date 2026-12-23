"""ACMS — Cluster Monitoring System.

The observability surface of the PVSM toolbox: what the machine is doing
(CPU, memory, disk, I/O, the container's cgroup footprint), whether the
services behind the unified server answer (CouchDB, Redis, the mounts,
the scheduled pipelines), and what has been wrong for how long (probes,
status, incidents, audit).

Mounted at ``/ate/tool/acms/`` by the ATE host. Read-only with respect
to every other system: it observes, it never mutates.

Run (standalone):  python3 acms/server.py
    Open:          http://localhost:5030
"""
from __future__ import annotations

import json
import os
import sys
import threading

from flask import Flask, jsonify, request, send_from_directory

_HERE = os.path.dirname(os.path.abspath(__file__))
_APP = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(_HERE))))  # app/
_REPO = os.path.dirname(_APP)
sys.path.insert(0, _APP)
sys.path.insert(0, _HERE)

from support.storage import Store  # noqa: E402
from support.lease import LeaderLease  # noqa: E402
import collectors  # noqa: E402
import engine as engine_lib  # noqa: E402
import nodes as node_lib  # noqa: E402
import probes  # noqa: E402
from docker_view import DockerView  # noqa: E402

SEED_PATH = os.path.join(_HERE, "data", "seed.json")
app = Flask(__name__, static_folder=os.path.join(_HERE, "static"))


def _env(name, legacy=None, default=None):
    """Read an ACMS setting, accepting the pre-rename ACIMS name once.

    The tool shipped for a day as ACIMS; an operator's .env may still carry
    the old variable names. The new name always wins, the old one keeps
    working, and the default is the last resort.
    """
    if name in os.environ:
        return os.environ[name]
    if legacy and legacy in os.environ:
        return os.environ[legacy]
    return default


store = Store("acms", seed_paths=[SEED_PATH])
store.ensure_indexes([
    {"name": "idx-type", "fields": ["type"]},
    {"name": "idx-audit", "fields": ["type", "ts"]},
    {"name": "idx-rollups", "fields": ["type", "bucket_ts"]},
    {"name": "idx-incidents", "fields": ["type", "state", "resolved_at"]},
    {"name": "idx-target-incidents", "fields": ["type", "target_id", "state"]},
    {"name": "idx-availability", "fields": ["type", "date"]},
    {"name": "idx-audit-entity", "fields": ["type", "entity_id", "ts"]},
])

SAMPLE_DEFAULTS = {
    "sample_interval_s": 10,
    "node_interval_s": 20,
    "probe_history": 120,
    "rollup_days": 7,
    "log_retention_days": 3,
}

_SETTING_RANGES = {
    "sample_interval_s": (5, 86_400),
    "node_interval_s": (5, 86_400),
    "probe_history": (1, 86_400),
    "rollup_days": (1, 365),
    "log_retention_days": (1, 365),
}


def _load_settings():
    stored = store.get("settings")
    settings = dict(stored) if stored else None
    defaults = [{"alias": "root", "path": "/"}, {"alias": "repo", "path": _REPO}]
    if not settings:
        settings = {"id": "settings", "type": "settings", **SAMPLE_DEFAULTS,
                    "disk_paths": defaults,
                    "created_at": engine_lib.now(), "updated_at": engine_lib.now()}
        store.put(settings)
        return settings
    changed = False
    for key, default in SAMPLE_DEFAULTS.items():
        if key not in settings:
            settings[key] = default
            changed = True
    # A stored path that no longer exists (moved checkout, image rebuild) would
    # silently drop the disk series; fall back to the default mount points.
    paths = [p for p in settings.get("disk_paths") or []
             if isinstance(p, dict) and os.path.isdir(str(p.get("path")))]
    if not paths:
        paths = defaults
    else:
        aliases = {p.get("alias") for p in paths}
        for entry in defaults:
            if entry["alias"] == "repo" and "repo" not in aliases:
                paths.append(entry)
    if paths != (stored or {}).get("disk_paths"):
        settings["disk_paths"] = paths
        changed = True
    if changed:
        settings["updated_at"] = engine_lib.now()
        store.put(settings)
    return settings


# The CouchDB check used to list the retired `acims` database and omitted the
# databases added since. Only the exact legacy list is migrated; an operator's
# custom spec is never overwritten.
_LEGACY_COUCH_DBS = [
    "mad", "wos", "ptocs", "ptocs_activity", "pkts", "pkts_raw", "pwts",
    "acsms", "pks", "css", "acims",
]


def _ensure_seed_targets():
    """Add seeded targets an existing store does not have; never overwrite edits.

    Seeded documents carry only the declaration (name, kind, interval, spec,
    node); the runtime fields the status machine and the API read are filled in
    here so a database seeded from the fixture behaves like one seeded at first
    run.
    """
    try:
        with open(SEED_PATH, "r", encoding="utf-8") as fh:
            seeds = json.load(fh)
    except (OSError, ValueError):
        return
    for item in seeds if isinstance(seeds, list) else []:
        if item.get("type") != "target" or not item.get("id"):
            continue
        existing = store.get(item["id"])
        if existing:
            changed = False
            for key, default in (("status", "unknown"), ("consecutive_failures", 0),
                                 ("consecutive_ok", 0), ("last_probe_ms", 0)):
                if key not in existing:
                    existing[key] = default
                    changed = True
            if "node" not in existing and item.get("node"):
                existing["node"] = item["node"]
                changed = True
            existing.setdefault("failure_threshold", item.get("failure_threshold", 1))
            existing.setdefault("recovery_threshold", item.get("recovery_threshold", 2))
            existing.setdefault("enabled", item.get("enabled", True))
            if (item["id"] == "t-couchdb"
                    and isinstance(existing.get("spec"), dict)
                    and existing["spec"].get("databases") == _LEGACY_COUCH_DBS):
                existing["spec"]["databases"] = list(
                    (item.get("spec") or {}).get("databases") or [])
                changed = True
            if changed:
                store.put(existing)
            continue
        store.put({**item, "status": "unknown", "consecutive_failures": 0,
                   "consecutive_ok": 0, "last_probe_ms": 0,
                   "created_at": engine_lib.now(), "updated_at": engine_lib.now()})


def _ensure_seed_nodes():
    """Backfill the declared cluster without touching operator edits."""
    try:
        with open(SEED_PATH, "r", encoding="utf-8") as fh:
            seeds = json.load(fh)
    except (OSError, ValueError):
        return
    for item in seeds if isinstance(seeds, list) else []:
        if item.get("type") != "node" or not item.get("id"):
            continue
        existing = store.get(item["id"])
        if not existing:
            store.put({**item, "status": "unknown", "consecutive_failures": 0,
                       "consecutive_ok": 0, "last_probe_ms": 0,
                       "container_state": None, "stats": {},
                       "required_source": "seed",
                       "created_at": engine_lib.now(), "updated_at": engine_lib.now()})
            continue
        changed = False
        for key, default in (("status", "unknown"), ("consecutive_failures", 0),
                             ("consecutive_ok", 0), ("last_probe_ms", 0)):
            if key not in existing:
                existing[key] = default
                changed = True
        if "container" not in existing and item.get("container"):
            existing["container"] = item["container"]
            changed = True
        if "required" not in existing:
            existing["required"] = item.get("required", True)
            changed = True
        elif (existing.get("required") is True
              and item.get("required") is False
              and existing.get("required_source", "seed") == "seed"):
            # One-time alignment with the light-cluster seed: Nitter, its
            # Redis and Redlib became optional. An operator edit sets
            # required_source=operator and is never overwritten again.
            existing["required"] = False
            changed = True
        if "required_source" not in existing:
            existing["required_source"] = "seed"
            changed = True
        existing.setdefault("depends_on", item.get("depends_on") or [])
        existing.setdefault("enabled", item.get("enabled", True))
        existing.setdefault("interval_s", item.get("interval_s", 20))
        if changed:
            store.put(existing)


def _base_url():
    configured = (_env("ACMS_BASE_URL", "ACIMS_BASE_URL", "") or "").strip()
    if configured:
        return configured.rstrip("/")
    port = (os.environ.get("AUTOREGIA_PORT") or "8080").strip()
    return f"http://127.0.0.1:{port}"


settings = _load_settings()
_ensure_seed_targets()
_ensure_seed_nodes()
docker_view = DockerView()

def _context():
    return {
        "base_url": _base_url(),
        "couch": {
            "url": os.environ.get("COUCHDB_URL", "http://localhost:5984"),
            "user": os.environ.get("COUCHDB_USER", "admin"),
            "password": os.environ.get("COUCHDB_PASSWORD", "admin"),
        },
        "redis_url": os.environ.get("REDIS_URL", "redis://localhost:6379/0"),
        "db_prefix": os.environ.get("COUCHDB_DB_PREFIX", ""),
        "repo": _REPO,
        "metrics": {},
    }


monitor_lease = LeaderLease(store, "acms-monitor")
monitor = engine_lib.Monitor(store, settings, context=_context(),
                             docker=docker_view, lease=monitor_lease)
monitor.context["metrics"] = {k: v[1] for k, v in monitor.latest.items()}
collectors.reset()  # prime the CPU counters so the first sample is not 100%


def _reap_paused_incidents():
    """A paused entity is no longer observed; its incidents must not linger."""
    try:
        entities = store.find({"type": "target"}) + store.find({"type": "node"})
    except Exception:
        return
    for entity in entities:
        if entity.get("enabled", True) is False:
            monitor.resolve_target_incidents(entity["id"], "paused")


_reap_paused_incidents()

# Seed checks that no longer exist. The PRAS and AIAS mounts went with their
# systems; an existing database must not keep probing routes that now 404.
RETIRED_SEED_TARGETS = {"t-mount-pras", "t-mount-aias"}


def _remove_retired_targets():
    for target_id in RETIRED_SEED_TARGETS:
        if not store.get(target_id):
            continue
        monitor.resolve_target_incidents(target_id, "target retired")
        store.delete(target_id)


_remove_retired_targets()


def _monitor_enabled():
    if (_env("ACMS_MONITOR", "ACIMS_MONITOR", "1") or "1").strip() == "0":
        return False
    if "pytest" in sys.modules:
        return False
    # A Flask debug reloader imports this module in the parent process too; only
    # the supervising child samples (the standalone entry point runs no reloader).
    if os.environ.get("WERKZEUG_RUN_MAIN") == "false":
        return False
    return True


if _monitor_enabled():
    monitor.start()


# ── helpers ────────────────────────────────────────────────────────────────
def _target_or_none(target_id):
    target = store.get(target_id)
    return target if target and target.get("type") == "target" else None


def _probes_for(target_id, limit=60):
    """Newest probes for an entity: embedded ``recent`` first, legacy fallback.

    New probes live in a bounded ``recent`` array on the target/node document,
    so no PRB-* documents are created per probe. Existing databases may still
    hold legacy PRB-* documents until the first retention sweep; read the newest
    ids for those without pulling the whole history into memory.
    """
    doc = store.get(target_id)
    recent = (doc or {}).get("recent")
    if recent is not None:
        rows = [dict(p) for p in recent]
        rows.sort(key=lambda p: p.get("ts_ms") or 0, reverse=True)
        return rows[:limit]
    prefix = f"PRB-{target_id}-"
    ids = store.ids_range(prefix, prefix + "\uffff", limit=limit, descending=True)
    rows = list(store.get_many(ids).values())
    rows.sort(key=lambda p: p.get("ts_ms") or 0, reverse=True)
    return rows[:limit]


def _availability_today():
    today = engine_lib.utc_date()
    docs = list(store.find({"type": "availability", "date": today}))
    docs.extend(monitor.availability_pending())
    totals = {}
    for doc in docs:
        target_id = doc.get("target_id")
        if not target_id:
            continue
        bucket = totals.setdefault(target_id, [0, 0])
        bucket[0] += int(doc.get("up") or 0)
        bucket[1] += sum(int(doc.get(s) or 0) for s in engine_lib.STATUSES)
    out = {}
    for target_id, (up, total) in totals.items():
        if total:
            out[target_id] = round(up / total * 100, 1)
    return out


def _clean_entity(doc):
    """Strip internal fields (lease, embedded probe history) from a copy."""
    doc = dict(doc)
    doc.pop("lease_until_ms", None)
    doc.pop("recent", None)
    return doc


def _clean_target(target):
    """The API shape: target fields plus derived readings, no internal noise."""
    target = _clean_entity(target)
    target.setdefault("status", "unknown")
    target.setdefault("enabled", True)
    target.setdefault("interval_s", 60)
    target.setdefault("last_probe_ms", 0)
    return target


# ── read surfaces ──────────────────────────────────────────────────────────
@app.route("/api/self")
def api_self():
    payload = monitor.self_payload()
    payload["base_url"] = _base_url()
    payload["collectors"] = {"psutil": collectors.available()}
    payload["storage"] = {"db": store.db_name, "docs": store.count()}
    payload["repo"] = _REPO
    return jsonify(payload)


@app.route("/api/metrics")
def api_metrics():
    return jsonify({
        "catalog": collectors.CATALOG,
        "latest": monitor.latest_payload(),
        "series": monitor.series_payload(limit=180),
        "sample_interval_s": monitor.setting("sample_interval_s"),
    })


@app.route("/api/metrics/<path:metric>/series")
def api_metric_series(metric):
    range_ = request.args.get("range", "1h")
    return jsonify({"metric": metric, "range": range_,
                    "points": monitor.history(metric, range_)})


@app.route("/api/resources")
def api_resources():
    snapshot = collectors.snapshot(monitor.disk_paths)
    snapshot["gauges"] = monitor.latest_payload()
    snapshot["rates"] = {key: monitor.latest[key][1] for key in
                         ("disk.read_mbps", "disk.write_mbps", "net.rx_mbps", "net.tx_mbps")
                         if key in monitor.latest}
    snapshot["scope_note"] = ("Inside the container, memory and load come from the "
                              "host; the container block reads the cgroup limit.")
    return jsonify(snapshot)


@app.route("/api/targets")
def api_targets():
    node = request.args.get("node")
    targets = [_clean_target(t) for t in store.find({"type": "target"})]
    if node:
        targets = [t for t in targets if t.get("node") == node]
    availability = _availability_today()
    for target in targets:
        target["availability_today"] = availability.get(target["id"])
    targets.sort(key=lambda t: ((t.get("group") or ""), (t.get("name") or "")))
    return jsonify(targets)


@app.route("/api/targets", methods=["POST"])
def api_create_target():
    body = request.get_json(silent=True) or {}
    name = (body.get("name") or "").strip()
    kind = (body.get("kind") or "http").strip()
    if not name:
        return jsonify({"error": "name is required"}), 400
    if kind not in probes.KINDS:
        return jsonify({"error": f"kind must be one of {sorted(probes.KINDS)}"}), 400
    target_id = engine_lib.new_id("TGT")
    target = {
        "id": target_id, "type": "target", "name": name, "kind": kind,
        "group": (body.get("group") or "Custom").strip(),
        "description": (body.get("description") or "").strip(),
        "interval_s": max(10, int(body.get("interval_s") or 60)),
        "enabled": bool(body.get("enabled", True)),
        "spec": body.get("spec") or {},
        "thresholds": body.get("thresholds") or {},
        "failure_threshold": int(body.get("failure_threshold") or 1),
        "recovery_threshold": int(body.get("recovery_threshold") or 2),
        "status": "unknown", "consecutive_failures": 0, "consecutive_ok": 0,
        "last_probe_ms": 0, "created_at": engine_lib.now(),
        "updated_at": engine_lib.now(),
    }
    store.put(target)
    monitor.invalidate_cache("target")
    monitor.audit("target.created", "target", target_id, f"created {name}",
                  {"kind": kind, "spec": target["spec"]})
    return jsonify(_clean_target(target)), 201


@app.route("/api/targets/<target_id>")
def api_get_target(target_id):
    target = _target_or_none(target_id)
    if not target:
        return jsonify({"error": "target not found"}), 404
    incidents = [i for i in store.find({"type": "incident", "target_id": target_id})]
    incidents.sort(key=lambda i: i.get("opened_at") or "", reverse=True)
    audit = [a for a in store.find({"type": "audit", "entity_id": target_id})]
    audit.sort(key=lambda a: a.get("ts") or "", reverse=True)
    return jsonify({**_clean_target(target), "probes": _probes_for(target_id),
                    "incidents": incidents[:30], "audit": audit[:30],
                    "availability_today": _availability_today().get(target_id)})


@app.route("/api/targets/<target_id>", methods=["PATCH"])
def api_patch_target(target_id):
    target = _target_or_none(target_id)
    if not target:
        return jsonify({"error": "target not found"}), 404
    body = request.get_json(silent=True) or {}
    for field in ("name", "group", "description"):
        if field in body:
            target[field] = str(body[field]).strip()
    if "kind" in body:
        if body["kind"] not in probes.KINDS:
            return jsonify({"error": f"kind must be one of {sorted(probes.KINDS)}"}), 400
        target["kind"] = body["kind"]
    if "enabled" in body:
        target["enabled"] = bool(body["enabled"])
        if not target["enabled"]:
            # A paused target is no longer observed, so its open incidents must
            # not linger as permanent red states.
            monitor.resolve_target_incidents(target_id, "target paused")
    if "node" in body:
        node_id = body["node"]
        if node_id and not (store.get(node_id) or {}).get("type") == "node":
            return jsonify({"error": "node does not exist"}), 400
        target["node"] = node_id or None
    if "interval_s" in body:
        try:
            target["interval_s"] = max(10, int(body["interval_s"]))
        except (TypeError, ValueError):
            return jsonify({"error": "interval_s must be an integer"}), 400
    if "spec" in body and isinstance(body["spec"], dict):
        target["spec"] = body["spec"]
    if "thresholds" in body and isinstance(body["thresholds"], dict):
        target["thresholds"] = body["thresholds"]
    for field in ("failure_threshold", "recovery_threshold"):
        if field in body:
            try:
                target[field] = max(1, int(body[field]))
            except (TypeError, ValueError):
                return jsonify({"error": f"{field} must be an integer"}), 400
    if body.get("probe_now"):
        target["last_probe_ms"] = 0
    target["updated_at"] = engine_lib.now()
    store.put(target)
    monitor.invalidate_cache()
    monitor.audit("target.updated", "target", target_id,
                  "updated " + ", ".join(sorted(body)), {"changes": body})
    return jsonify(_clean_target(target))


@app.route("/api/targets/<target_id>", methods=["DELETE"])
def api_delete_target(target_id):
    target = _target_or_none(target_id)
    if not target:
        return jsonify({"error": "target not found"}), 404
    monitor.resolve_target_incidents(target_id, "target deleted")
    store.delete(target_id)
    monitor.invalidate_cache()
    monitor.audit("target.deleted", "target", target_id,
                  f"deleted {target.get('name') or target_id}", {})
    return jsonify({"ok": True, "deleted": target_id})


@app.route("/api/targets/<target_id>/probe", methods=["POST"])
def api_probe_target(target_id):
    target = _target_or_none(target_id)
    if not target:
        return jsonify({"error": "target not found"}), 404
    result = probes.run(target, monitor.context)
    probe_doc = monitor.record(target, result, triggered_by="manual")
    return jsonify({"ok": True, "probe": probe_doc,
                    "target": _clean_target(store.get(target_id) or target)})


@app.route("/api/probe-all", methods=["POST"])
def api_probe_all():
    targets = [t for t in store.find({"type": "target"}) if t.get("enabled", True)]
    for target in targets:
        target["last_probe_ms"] = 0
    if targets:
        store.bulk_put(targets)
    monitor.invalidate_cache("target")
    thread = threading.Thread(target=monitor.check_once, daemon=True)
    thread.start()
    return jsonify({"ok": True, "queued": len(targets)}), 202


# ── the cluster ────────────────────────────────────────────────────────────
@app.route("/api/cluster")
def api_cluster():
    payload = monitor.cluster_payload()
    payload["availability_today"] = _availability_today()
    for node in payload["nodes"]:
        series = monitor.node_history(node["id"])
        node["series"] = series[-60:]
    return jsonify(payload)


@app.route("/api/cluster/check", methods=["POST"])
def api_check_cluster():
    results = monitor.check_nodes(force=True)
    nodes = []
    for node, status, own, detail, stats in results:
        fresh = _clean_entity(store.get(node["id"]) or node)
        fresh["series"] = monitor.node_history(node["id"])[-60:]
        nodes.append(fresh)
    posture, counts = node_lib.posture(store.find({"type": "node"}))
    return jsonify({"ok": True, "posture": posture, "counts": counts, "nodes": nodes})


@app.route("/api/nodes")
def api_nodes():
    nodes = monitor.cluster_payload()["nodes"]
    availability = _availability_today()
    for node in nodes:
        node["availability_today"] = availability.get(node["id"])
    return jsonify(nodes)


@app.route("/api/nodes/<node_id>")
def api_node(node_id):
    node = store.get(node_id)
    if not node or node.get("type") != "node":
        return jsonify({"error": "node not found"}), 404
    checks = [_clean_target(t) for t in store.find({"type": "target"})
              if t.get("node") == node_id]
    checks.sort(key=lambda t: (t.get("enabled", True) is False, t.get("name") or ""))
    child_ids = {t["id"] for t in checks}
    incidents = [i for i in store.find({"type": "incident",
                                        "target_id": {"$in": [node_id, *child_ids]}})]
    incidents.sort(key=lambda i: i.get("opened_at") or "", reverse=True)
    audit = [a for a in store.find({"type": "audit", "entity_id": node_id})]
    audit.sort(key=lambda a: a.get("ts") or "", reverse=True)
    return jsonify({
        **_clean_entity(node),
        "checks": checks,
        "probes": _probes_for(node_id),
        "series": monitor.node_history(node_id),
        "incidents": incidents[:40],
        "audit": audit[:30],
        "availability_today": _availability_today().get(node_id),
    })


@app.route("/api/nodes/<node_id>", methods=["PATCH"])
def api_patch_node(node_id):
    node = store.get(node_id)
    if not node or node.get("type") != "node":
        return jsonify({"error": "node not found"}), 404
    body = request.get_json(silent=True) or {}
    for field in ("required", "enabled"):
        if field in body:
            node[field] = bool(body[field])
            if field == "required":
                node["required_source"] = "operator"
    if "interval_s" in body:
        try:
            node["interval_s"] = max(10, int(body["interval_s"]))
        except (TypeError, ValueError):
            return jsonify({"error": "interval_s must be an integer"}), 400
    if "name" in body:
        node["name"] = str(body["name"]).strip()
    node["updated_at"] = engine_lib.now()
    store.put(node)
    monitor.invalidate_cache("node")
    monitor.audit("node.updated", "node", node_id,
                  "updated " + ", ".join(sorted(body)), {"changes": body})
    return jsonify(_clean_entity(node))


@app.route("/api/nodes/<node_id>/check", methods=["POST"])
def api_check_node(node_id):
    node = store.get(node_id)
    if not node or node.get("type") != "node":
        return jsonify({"error": "node not found"}), 404
    monitor.check_nodes(force=True)
    refreshed = _clean_entity(store.get(node_id) or node)
    return jsonify({"ok": True, "node": refreshed,
                    "series": monitor.node_history(node_id)})


@app.route("/api/nodes/<node_id>/series")
def api_node_series(node_id):
    return jsonify({"node_id": node_id, "points": monitor.node_history(node_id)})


@app.route("/api/incidents")
def api_incidents():
    state = request.args.get("state", "open")
    include_suppressed = request.args.get("include_suppressed", "0") in ("1", "true", "yes")
    unacked = request.args.get("unacked", "0") in ("1", "true", "yes")
    incidents = store.find({"type": "incident"} if state == "all"
                           else {"type": "incident", "state": state})
    if not include_suppressed:
        incidents = [i for i in incidents if not i.get("suppressed")]
    if unacked:
        incidents = [i for i in incidents if not i.get("acked_at")]
    incidents.sort(key=lambda i: i.get("last_seen") or i.get("opened_at") or "",
                   reverse=True)
    try:
        limit = max(1, min(int(request.args.get("limit", 100)), 500))
    except ValueError:
        limit = 100
    return jsonify(incidents[:limit])


@app.route("/api/incidents/ack", methods=["POST"])
def api_ack_incidents():
    """Acknowledge one or more open incidents from the mini app."""
    body = request.get_json(silent=True) or {}
    if body.get("all") is True:
        ids = [i["id"] for i in store.find({"type": "incident", "state": "open"})
               if not i.get("acked_at") and not i.get("suppressed")]
    else:
        raw = body.get("ids")
        if not isinstance(raw, list) or not raw:
            return jsonify({"error": "ids must be a non-empty list, or all=true"}), 400
        ids = [str(x) for x in raw if isinstance(x, str)]
        if not ids:
            return jsonify({"error": "ids must contain strings"}), 400
    acked = 0
    for incident_id in ids:
        if monitor.ack_incident(incident_id):
            acked += 1
    remaining = sum(1 for i in store.find({"type": "incident", "state": "open"})
                    if not i.get("acked_at") and not i.get("suppressed"))
    return jsonify({"ok": True, "acked": acked, "unacked": remaining})


@app.route("/api/incidents/<incident_id>/ack", methods=["POST"])
def api_ack_incident(incident_id):
    incident = monitor.ack_incident(incident_id)
    if not incident:
        return jsonify({"error": "incident not found"}), 404
    return jsonify(incident)


@app.route("/api/audit")
def api_audit():
    entries = store.find({"type": "audit"})
    entries.sort(key=lambda e: e.get("ts") or "", reverse=True)
    try:
        limit = max(1, min(int(request.args.get("limit", 200)), 1000))
    except ValueError:
        limit = 200
    return jsonify(entries[:limit])


@app.route("/api/settings")
def api_settings():
    return jsonify(settings)


@app.route("/api/settings", methods=["PATCH"])
def api_patch_settings():
    body = request.get_json(silent=True) or {}
    for field, (lo, hi) in _SETTING_RANGES.items():
        if field in body:
            try:
                settings[field] = max(lo, min(int(body[field]), hi))
            except (TypeError, ValueError):
                return jsonify({"error": f"{field} must be an integer"}), 400
    if "disk_paths" in body:
        paths = body["disk_paths"]
        if not isinstance(paths, list) or not all(
                isinstance(p, dict) and p.get("alias") and os.path.isdir(str(p.get("path")))
                for p in paths):
            return jsonify({"error": "disk_paths must be [{alias, path}] with existing directories"}), 400
        settings["disk_paths"] = [{"alias": str(p["alias"]), "path": str(p["path"])}
                                  for p in paths]
    settings["updated_at"] = engine_lib.now()
    store.put(settings)
    monitor.settings = settings
    monitor.audit("settings.updated", "settings", "settings",
                  "updated " + ", ".join(sorted(body)), {"changes": body})
    return jsonify(settings)


@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.route("/<path:path>")
def static_files(path):
    return send_from_directory(app.static_folder, path)


if __name__ == "__main__":
    port = int(os.environ.get("ACMS_PORT", "5030"))
    print("ACMS — Cluster Monitoring System")
    print(f"   base url monitored: {_base_url()}")
    print(f"   Open: http://localhost:{port}")
    app.run(debug=True, port=port, host="0.0.0.0")
