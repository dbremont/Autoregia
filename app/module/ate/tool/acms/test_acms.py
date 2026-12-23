"""ACMS — collectors, probe kinds, status machine, incidents, API.

The engine takes its store by injection, so the state machine, incident
lifecycle and rollups are tested offline with an in-memory store. The API
tests need CouchDB and skip at module level when it is unreachable, like
every other store-backed suite.
"""
import importlib.util
import json
import os
import sys
import threading
import time
from datetime import datetime, timezone, timedelta
from pathlib import Path

import pytest

os.environ.setdefault("COUCHDB_DB_PREFIX", "acms_test_")
os.environ.setdefault("ACMS_MONITOR", "0")

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[3]))  # app/
sys.path.insert(0, str(HERE))

import collectors  # noqa: E402
import docker_view as docker_lib  # noqa: E402
import engine as engine_lib  # noqa: E402
import nodes as node_lib  # noqa: E402
import probes  # noqa: E402

srv = None
SRV_ERROR = None
try:
    _spec = importlib.util.spec_from_file_location("acms_test_server", HERE / "server.py")
    srv = importlib.util.module_from_spec(_spec)
    sys.modules["acms_test_server"] = srv
    _spec.loader.exec_module(srv)
    srv.store.db.info()
except Exception as exc:  # pragma: no cover - no CouchDB in the environment
    SRV_ERROR = exc
    srv = None


# ── fakes ──────────────────────────────────────────────────────────────────
class FakeStore:
    """Enough of ``Store`` for the engine: get/put/delete/find/ranges."""

    def __init__(self):
        self.docs = {}

    def get(self, doc_id):
        doc = self.docs.get(doc_id)
        return dict(doc) if doc else None

    def put(self, doc):
        stored = dict(doc)
        self.docs[stored["id"]] = stored
        return dict(stored)

    def delete(self, doc_id):
        return self.docs.pop(doc_id, None) is not None

    def find(self, selector):
        out = []
        for doc in self.docs.values():
            keep = True
            for key, wanted in selector.items():
                value = doc.get(key)
                if isinstance(wanted, dict) and "$lt" in wanted:
                    if value is None or not value < wanted["$lt"]:
                        keep = False
                elif value != wanted:
                    keep = False
            if keep:
                out.append(dict(doc))
        return out

    def ids_range(self, start, end):
        return sorted(i for i in self.docs if start <= i <= end)

    def docs_range(self, start, end):
        return [dict(self.docs[i]) for i in sorted(self.docs) if start <= i <= end]

    def count(self):
        return len(self.docs)


def make_target(**overrides):
    target = {
        "id": "TGT-TEST", "type": "target", "name": "Test target", "kind": "http",
        "group": "Test", "interval_s": 60, "enabled": True,
        "spec": {"url": "/"}, "thresholds": {},
        "failure_threshold": 1, "recovery_threshold": 2,
        "status": "up", "consecutive_failures": 0, "consecutive_ok": 1,
        "last_probe_ms": 0,
    }
    target.update(overrides)
    return target


def make_node(**overrides):
    node = {
        "id": "node-test", "type": "node", "name": "Test node", "role": "app",
        "group": "Test", "container": "test", "required": True, "enabled": True,
        "interval_s": 20, "depends_on": [], "status": "unknown",
        "failure_threshold": 1, "recovery_threshold": 1,
        "consecutive_failures": 0, "consecutive_ok": 0, "last_probe_ms": 0,
    }
    node.update(overrides)
    return node


def container(status="running", health="", restarts=0, name="test"):
    return {
        "name": name, "id": "abc123", "image": "img:local", "image_id": "sha256:abc",
        "status": status, "running": status == "running", "health": health,
        "restart_count": restarts, "started_at": "2026-12-13T00:00:00Z",
        "finished_at": "0001-01-01T00:00:00Z", "exit_code": 0, "error": "",
    }


class FakeDocker:
    """The three readings the engine needs, without a Docker socket."""

    def __init__(self, containers=None, available=True, reason=None, stats=None):
        self._containers = containers or {}
        self._available = available
        self._reason = reason
        self._stats = stats or {}

    def available(self):
        return self._available

    def unavailable_reason(self):
        return self._reason or (None if self._available else "socket not present")

    def containers(self, force=False):
        return self._containers

    def container(self, name):
        return self._containers.get(name)

    def stats(self, name):
        return self._stats.get(name)

    def snapshot(self):
        return {"available": self._available, "socket": "/fake", "reason": self._reason,
                "containers": list(self._containers.values())}


def make_monitor(store=None, docker=None):
    store = store or FakeStore()
    monitor = engine_lib.Monitor(store, {"sample_interval_s": 10, "probe_history": 3,
                                         "rollup_days": 7, "node_interval_s": 20},
                                 context={"metrics": {}}, docker=docker)
    return monitor, store


# ── probe verdicts ────────────────────────────────────────────────────────
def test_verdict_maps_ok_degraded_down():
    assert engine_lib.verdict({"ok": True, "degraded": False}) == "up"
    assert engine_lib.verdict({"ok": True, "degraded": True}) == "degraded"
    assert engine_lib.verdict({"ok": False, "error": "boom"}) == "down"


@pytest.fixture(scope="module")
def live():
    """A real HTTP server on an ephemeral port, for http/system/tcp probes."""
    from flask import Flask, jsonify
    from werkzeug.serving import make_server

    app = Flask("acms_probe_target")

    @app.route("/ok")
    def ok():
        return jsonify({"subsystems": [{"id": "mad"}, {"id": "wos"}],
                        "scheduler": True, "failed": 0})

    @app.route("/failing")
    def failing():
        return jsonify({"scheduler": False, "failed": 3})

    @app.route("/slow")
    def slow():
        time.sleep(0.25)
        return jsonify({"ok": True})

    server = make_server("127.0.0.1", 0, app)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield {"base": f"http://127.0.0.1:{server.server_port}",
           "port": server.server_port}
    server.shutdown()


def test_http_probe_success_and_json_assertion(live):
    target = {"kind": "http", "spec": {"url": "/ok", "expect_status": 200,
                                      "expect_json": True, "pointer": "/subsystems",
                                      "exists": True}}
    result = probes.probe_http(target, {"base_url": live["base"]})
    assert result["ok"] is True and result["degraded"] is False
    assert result["detail"]["status"] == 200


def test_http_probe_expects_status(live):
    target = {"kind": "http", "spec": {"url": "/missing", "expect_status": 200}}
    result = probes.probe_http(target, {"base_url": live["base"]})
    assert result["ok"] is False and "404" in result["error"]


def test_http_probe_latency_threshold_degrades(live):
    target = {"kind": "http", "spec": {"url": "/slow"},
              "thresholds": {"warn_latency_ms": 50}}
    result = probes.probe_http(target, {"base_url": live["base"]})
    assert result["ok"] is True and result["degraded"] is True
    assert result["detail"]["issues"]


def test_system_probe_reads_sibling_health(live):
    healthy = {"kind": "system", "spec": {
        "url": "/ok", "checks": [{"pointer": "/scheduler", "equals": True},
                                 {"pointer": "/failed", "max": 0}]}}
    result = probes.probe_system(healthy, {"base_url": live["base"]})
    assert result["ok"] is True and result["degraded"] is False

    broken = {"kind": "system", "spec": {
        "url": "/failing", "checks": [{"pointer": "/scheduler", "equals": True},
                                      {"pointer": "/failed", "max": 0}]}}
    result = probes.probe_system(broken, {"base_url": live["base"]})
    assert result["ok"] is True and result["degraded"] is True
    assert len(result["detail"]["issues"]) == 2


def test_tcp_probe_open_and_closed(live):
    assert probes.probe_tcp({"spec": {"port": live["port"]}}, {})["ok"] is True
    closed = probes.probe_tcp({"spec": {"host": "127.0.0.1", "port": 1}}, {})
    assert closed["ok"] is False


def test_gauge_probe_thresholds():
    target = {"kind": "gauge", "spec": {"metric": "disk.root.percent",
                                        "direction": "above"},
              "thresholds": {"warn": 85, "alert": 92}}
    assert probes.probe_gauge(target, {"metrics": {"disk.root.percent": 50}})["ok"] is True
    warned = probes.probe_gauge(target, {"metrics": {"disk.root.percent": 88}})
    assert warned["ok"] is True and warned["degraded"] is True
    down = probes.probe_gauge(target, {"metrics": {"disk.root.percent": 95}})
    assert down["ok"] is False


def test_gauge_probe_direction_below():
    target = {"kind": "gauge", "spec": {"metric": "disk.root.free_gb",
                                        "direction": "below"},
              "thresholds": {"warn": 20, "alert": 5}}
    assert probes.probe_gauge(target, {"metrics": {"disk.root.free_gb": 40}})["ok"] is True
    assert probes.probe_gauge(target, {"metrics": {"disk.root.free_gb": 12}})["degraded"] is True
    assert probes.probe_gauge(target, {"metrics": {"disk.root.free_gb": 2}})["ok"] is False


def test_gauge_probe_missing_metric_is_unknown_not_down():
    result = probes.probe_gauge({"spec": {"metric": "nope"}, "thresholds": {}},
                                {"metrics": {}})
    assert result["skip"] is True
    assert engine_lib.verdict(result) == "unknown"


def test_unknown_reading_holds_the_previous_verdict():
    monitor, store = make_monitor()
    target = make_target(status="up", consecutive_ok=5)
    store.put(target)
    probe_doc = monitor.record(target, {"skip": True, "ok": False,
                                        "error": "no reading yet"}, "test")
    assert probe_doc["status"] == "up"
    assert not [i for i in store.find({"type": "incident"})]


def test_filesystem_probe_thresholds(tmp_path):
    target = {"spec": {"path": str(tmp_path), "warn_free_gb": 10 ** 6}}
    result = probes.probe_filesystem(target, {})
    assert result["ok"] is True and result["degraded"] is True

    missing = probes.probe_filesystem({"spec": {"path": str(tmp_path / "nope")}}, {})
    assert missing["ok"] is False


def test_filesystem_probe_writability(tmp_path):
    target = {"spec": {"path": str(tmp_path), "writable": True}}
    assert probes.probe_filesystem(target, {})["ok"] is True
    assert not (tmp_path / ".acms-write-test").exists()


def test_unknown_kind_is_a_configuration_error():
    result = probes.run({"kind": "quantum"}, {})
    assert result["ok"] is False and "unknown probe kind" in result["error"]


# ── status machine ────────────────────────────────────────────────────────
def test_failure_threshold_damps_a_blip():
    monitor, store = make_monitor()
    target = make_target(failure_threshold=2, status="up", consecutive_ok=5)
    store.put(target)

    first = monitor.record(target, {"ok": False, "error": "blip"}, "test")
    assert first["status"] == "up"
    assert store.get("TGT-TEST")["consecutive_failures"] == 1

    second = monitor.record(store.get("TGT-TEST"), {"ok": False, "error": "down"},
                            "test")
    assert second["status"] == "down"


def test_recovery_threshold_holds_until_confirmed():
    monitor, store = make_monitor()
    target = make_target(failure_threshold=1, recovery_threshold=2,
                         status="up", consecutive_ok=5)
    store.put(target)
    monitor.record(target, {"ok": False, "error": "gone"}, "test")
    assert store.get("TGT-TEST")["status"] == "down"

    first = monitor.record(store.get("TGT-TEST"), {"ok": True}, "test")
    assert first["status"] == "down"
    second = monitor.record(store.get("TGT-TEST"), {"ok": True}, "test")
    assert second["status"] == "up"


def test_incident_opens_dedupes_and_resolves():
    monitor, store = make_monitor()
    target = make_target(failure_threshold=1, recovery_threshold=1,
                         status="up", consecutive_ok=5)
    store.put(target)

    monitor.record(target, {"ok": False, "error": "connection refused"}, "test")
    incidents = [i for i in store.find({"type": "incident"}) if i["state"] == "open"]
    assert len(incidents) == 1
    incident = incidents[0]
    assert incident["severity"] == "down" and incident["occurrences"] == 1

    monitor.record(store.get("TGT-TEST"), {"ok": False, "error": "still down"}, "test")
    incidents = [i for i in store.find({"type": "incident"}) if i["state"] == "open"]
    assert len(incidents) == 1 and incidents[0]["occurrences"] == 2
    assert incidents[0]["error"] == "still down"  # the register shows the live cause

    monitor.record(store.get("TGT-TEST"), {"ok": True}, "test")
    resolved = [i for i in store.find({"type": "incident"}) if i["state"] == "resolved"]
    assert len(resolved) == 1 and resolved[0]["duration_ms"] is not None
    assert not [i for i in store.find({"type": "incident"}) if i["state"] == "open"]


def test_severity_change_opens_a_new_incident():
    monitor, store = make_monitor()
    target = make_target(failure_threshold=1, recovery_threshold=1,
                         status="up", consecutive_ok=5)
    store.put(target)
    monitor.record(target, {"ok": False, "error": "gone"}, "test")
    monitor.record(store.get("TGT-TEST"), {"ok": True, "degraded": True,
                                          "detail": {"issues": ["slow"]}}, "test")
    incidents = store.find({"type": "incident"})
    open_incidents = [i for i in incidents if i["state"] == "open"]
    assert len(open_incidents) == 1 and open_incidents[0]["severity"] == "degraded"
    assert len([i for i in incidents if i["state"] == "resolved"]) == 1


def test_acknowledgement_is_audited():
    monitor, store = make_monitor()
    target = make_target(failure_threshold=1, status="up")
    store.put(target)
    monitor.record(target, {"ok": False, "error": "gone"}, "test")
    incident = [i for i in store.find({"type": "incident"}) if i["state"] == "open"][0]
    acked = monitor.ack_incident(incident["id"])
    assert acked["acked_at"] and acked["acked_by"] == "operator"
    assert any(a["action"] == "incident.acknowledged"
               for a in store.find({"type": "audit"}))


def test_disabling_a_target_resolves_its_open_incidents():
    monitor, store = make_monitor()
    target = make_target(failure_threshold=1, status="up")
    store.put(target)
    monitor.record(target, {"ok": False, "error": "gone"}, "test")
    assert [i for i in store.find({"type": "incident"}) if i["state"] == "open"]

    monitor.resolve_target_incidents("TGT-TEST", "target paused")
    assert not [i for i in store.find({"type": "incident"}) if i["state"] == "open"]
    resolved = [i for i in store.find({"type": "incident"}) if i["state"] == "resolved"]
    assert resolved[0]["resolution"] == "target paused"


def test_degraded_incident_carries_the_threshold_message():
    monitor, store = make_monitor()
    target = make_target(failure_threshold=1, status="up")
    store.put(target)
    monitor.record(target, {"ok": True, "degraded": True,
                           "detail": {"issues": ["slow: over 1500ms"]}}, "test")
    incident = [i for i in store.find({"type": "incident"}) if i["state"] == "open"][0]
    assert incident["severity"] == "degraded"
    assert incident["error"] == "slow: over 1500ms"


def test_availability_counter_accumulates():
    monitor, store = make_monitor()
    target = make_target(failure_threshold=1, recovery_threshold=1,
                         status="up", consecutive_ok=5)
    store.put(target)
    monitor.record(target, {"ok": True, "latency_ms": 30}, "test")
    monitor.record(target, {"ok": True, "latency_ms": 50}, "test")
    # Counters accumulate in memory until the batched flush.
    assert monitor._availability_today() == 100.0
    assert store.find({"type": "availability"}) == []
    assert monitor.flush_availability() == 1
    docs = [d for d in store.find({"type": "availability"})]
    assert len(docs) == 1
    assert docs[0]["up"] == 2 and docs[0]["latency_sum_ms"] == 80
    assert store.find({"type": "availability"})[0]["up"] == 2
    assert monitor.availability_pending() == []


def test_probe_history_is_pruned_per_target():
    monitor, store = make_monitor()
    monitor.settings = {"sample_interval_s": 10, "probe_history": 3}
    target = make_target(status="up")
    store.put(target)
    for _ in range(30):
        monitor.record(store.get("TGT-TEST"), {"ok": True}, "test")
    assert store.ids_range("PRB-TGT-TEST-", "PRB-TGT-TEST-\uffff") == []
    recent = store.get("TGT-TEST")["recent"]
    assert len(recent) == 3
    assert all(p["id"].startswith("PRB-TGT-TEST-") for p in recent)
    assert all(p["status"] == "up" for p in recent)


def test_node_recent_history_is_capped_for_node_docs():
    monitor, store = make_monitor()
    monitor.settings = {"sample_interval_s": 10, "probe_history": 120}
    store.put(make_node(id="node-cap", container="app", name="Cap"))
    for _ in range(30):
        monitor.record(store.get("node-cap"), {"ok": True}, "test")
    assert len(store.get("node-cap")["recent"]) == engine_lib.NODE_PROBE_HISTORY


def test_log_retention_purges_old_logs_but_keeps_live_state():
    monitor, store = make_monitor()
    assert engine_lib.DEFAULTS["log_retention_days"] == 3
    old = "2020-01-01T00:00:00Z"
    store.put({"id": "AUD-OLD", "type": "audit", "ts": old})
    store.put({"id": "MR-OLD", "type": "metric_rollup",
               "bucket_ts": 1_000_000, "metric": "cpu.percent"})
    store.put({"id": "INC-OLD", "type": "incident", "state": "resolved",
               "target_id": "TGT-TEST", "resolved_at": old,
               "opened_at": old})
    store.put({"id": "INC-OPEN", "type": "incident", "state": "open",
               "target_id": "TGT-TEST", "opened_at": old})
    store.put({"id": "PRB-LEGACY-1", "type": "probe", "target_id": "TGT-TEST",
               "ts": old, "ts_ms": 1})
    store.put({"id": "AV-TGT-TEST-2020-01-01", "type": "availability",
               "target_id": "TGT-TEST", "date": "2020-01-01", "up": 5})
    target = make_target(status="up")
    store.put(target)
    monitor.record(target, {"ok": True}, "test")
    # A stale embedded probe (e.g. an entity that stopped probing) is trimmed.
    current = store.get("TGT-TEST")
    current["recent"].append({"id": "PRB-OLD-REAL", "ts_ms": 1, "ts": old})
    store.put(current)

    counts = monitor.run_retention()

    assert store.get("AUD-OLD") is None
    assert store.get("MR-OLD") is None
    assert store.get("INC-OLD") is None
    assert store.get("PRB-LEGACY-1") is None
    assert store.get("AV-TGT-TEST-2020-01-01") is None
    assert store.get("INC-OPEN") is not None
    kept = store.get("TGT-TEST")
    assert kept is not None and len(kept["recent"]) == 1
    assert counts["audit"] == 1 and counts["probes"] == 1
    assert counts["incident"] == 1 and counts["recent_trimmed"] == 1


# ── rollups ───────────────────────────────────────────────────────────────
def test_minute_rollup_folds_avg_min_max():
    monitor, store = make_monitor()
    stamp = int(datetime(2026, 12, 13, 12, 6, 0, tzinfo=timezone.utc).timestamp() * 1000)
    monitor._minute = {"key": "05", "values": {"cpu.percent": [10.0, 20.0, 30.0]}}
    monitor._rollup_tick(stamp)
    doc = store.get("MR-cpu.percent-2026121312")
    assert doc["type"] == "metric_rollup"
    assert doc["minutes"]["05"] == [20.0, 10.0, 30.0]
    assert doc["bucket_ts"] == stamp - (stamp % 3_600_000)


def test_minute_rollup_accumulates_within_the_hour():
    monitor, store = make_monitor()
    first = int(datetime(2026, 12, 13, 12, 6, 0, tzinfo=timezone.utc).timestamp() * 1000)
    monitor._minute = {"key": "05", "values": {"mem.percent": [40.0]}}
    monitor._rollup_tick(first)
    second = int(datetime(2026, 12, 13, 12, 7, 0, tzinfo=timezone.utc).timestamp() * 1000)
    monitor._minute = {"key": "06", "values": {"mem.percent": [44.0]}}
    monitor._rollup_tick(second)
    doc = store.get("MR-mem.percent-2026121312")
    assert set(doc["minutes"]) == {"05", "06"}


def test_history_reads_rollups_beyond_the_hour():
    monitor, store = make_monitor()
    recent = datetime.now(timezone.utc) - timedelta(hours=2)
    stamp = int(recent.replace(minute=6, second=0, microsecond=0).timestamp() * 1000)
    monitor._minute = {"key": "05", "values": {"cpu.percent": [10.0]}}
    monitor._rollup_tick(stamp)
    points = monitor.history("cpu.percent", "24h")
    assert points and points[0][1] == 10.0


# ── collectors ────────────────────────────────────────────────────────────
@pytest.mark.skipif(not collectors.available(), reason="psutil not installed")
def test_collectors_sample_has_the_series_keys(tmp_path):
    collectors.reset()
    values = collectors.sample([{"alias": "root", "path": "/"},
                                {"alias": "tmp", "path": str(tmp_path)}])
    for key in ("cpu.percent", "mem.percent", "disk.root.percent",
                "disk.tmp.percent", "disk.root.free_gb"):
        assert key in values
    assert 0 <= values["cpu.percent"] <= 100
    assert 0 <= values["mem.percent"] <= 100


@pytest.mark.skipif(not collectors.available(), reason="psutil not installed")
def test_collectors_snapshot_reports_disks_and_processes(tmp_path):
    snapshot = collectors.snapshot([{"alias": "tmp", "path": str(tmp_path)}])
    assert snapshot["available"] is True
    assert snapshot["disks"][0]["alias"] == "tmp"
    assert isinstance(snapshot["top"], list)
    assert snapshot["processes"] >= 1


def test_catalog_covers_every_seeded_gauge():
    with open(HERE / "data" / "seed.json", encoding="utf-8") as fh:
        import json
        seeds = json.load(fh)
    keys = {m["key"] for m in collectors.CATALOG}
    gauges = [t for t in seeds if t.get("type") == "target" and t.get("kind") == "gauge"]
    assert gauges, "the seed must bind at least one gauge to the status machine"
    for target in gauges:
        assert target["spec"]["metric"] in keys


# ── nodes and the cluster ─────────────────────────────────────────────────
def test_container_verdicts():
    assert node_lib.container_verdict(container("running", "healthy"))[0] == "up"
    assert node_lib.container_verdict(container("running"))[0] == "up"
    assert node_lib.container_verdict(container("running", "starting"))[0] == "degraded"
    assert node_lib.container_verdict(container("running", "unhealthy"))[0] == "down"
    assert node_lib.container_verdict(container("restarting"))[0] == "down"
    assert node_lib.container_verdict(container("exited"))[0] == "down"
    assert node_lib.container_verdict(None, docker_available=True)[0] == "down"
    status, reason = node_lib.container_verdict(None, docker_available=False)
    assert status == "unknown" and "unavailable" in reason


def test_dependency_degrades_but_never_fails():
    status, detail = node_lib.dependency_verdict({"node-a": "down"})
    assert status == "degraded" and detail["down"] == ["node-a"]
    status, _ = node_lib.dependency_verdict({"node-a": "degraded"})
    assert status == "degraded"
    assert node_lib.dependency_verdict({"node-a": "up"})[0] == "up"
    assert node_lib.dependency_verdict({})[0] == "up"


def test_posture_counts_required_nodes_only():
    nodes = [make_node(id="a", status="up"), make_node(id="b", status="up"),
             make_node(id="c", status="down", required=False)]
    posture, counts = node_lib.posture(nodes)
    assert posture == "healthy" and counts["all"]["down"] == 1
    nodes[0]["status"] = "degraded"
    assert node_lib.posture(nodes)[0] == "degraded"
    nodes[0]["status"] = "down"
    assert node_lib.posture(nodes)[0] == "down"
    nodes[0]["enabled"] = False
    nodes[1]["status"] = "up"
    assert node_lib.posture(nodes)[0] == "healthy"


def test_node_verdict_ignores_a_missing_container_half():
    assert node_lib.node_verdict(None, "down", "up", has_container=False) == "down"
    assert node_lib.node_verdict(None, "up", "up", has_container=False) == "up"
    assert node_lib.node_verdict("up", "down", "up") == "down"
    assert node_lib.node_verdict("up", "up", "degraded") == "degraded"
    # A node with no checks has an unknown service half: ignorance, not a fault.
    assert node_lib.node_verdict("up", "unknown", "up") == "up"
    assert node_lib.node_verdict("up", None, "up") == "up"


def test_an_optional_dependency_does_not_degrade_a_dependent():
    docker = FakeDocker({
        "optional": container("exited", name="optional"),
        "app": container("running", "healthy", name="app"),
    })
    monitor, store = make_monitor(docker=docker)
    store.put(make_node(id="node-optional", name="Optional", container="optional",
                        required=False))
    store.put(make_node(id="node-app", name="App", container="app",
                        depends_on=["node-optional"]))
    monitor.check_nodes(force=True)
    assert store.get("node-optional")["status"] == "down"
    assert store.get("node-app")["status"] == "up"
    assert store.get("node-app")["own_status"] == "up"


def test_a_node_without_checks_reports_its_own_health():
    docker = FakeDocker({"app": container("running", "healthy", name="app")})
    monitor, store = make_monitor(docker=docker)
    store.put(make_node(id="node-app", container="app"))
    monitor.check_nodes(force=True)
    assert store.get("node-app")["status"] == "up"


def test_docker_view_never_reads_the_environment():
    class FakeContainer:
        name = "secretive"
        id = "0123456789abcdef"
        attrs = {
            "State": {"Status": "running", "Running": True, "Health": {"Status": "healthy"}},
            "Config": {"Image": "img:local",
                       "Env": ["COUCHDB_PASSWORD=hunter2", "GOOGLE_SECRET=shh"]},
            "Image": "sha256:abcdef0123456789",
            "RestartCount": 2,
        }

    record = docker_lib._describe(FakeContainer())
    assert set(record) == set(docker_lib.CONTAINER_FIELDS)
    assert "Env" not in record
    assert "hunter2" not in json.dumps(record)


def test_docker_view_without_a_socket_degrades_quietly():
    view = docker_lib.DockerView(socket_path="/nonexistent/docker.sock")
    assert view.available() is False
    assert view.unavailable_reason()
    assert view.containers() == {}
    assert view.stats("anything") is None

    monitor, store = make_monitor(docker=view)
    store.put(make_node(id="node-couchdb", container="couchdb"))
    results = monitor.check_nodes(force=True)
    assert results[0][1] == "unknown"
    assert store.get("node-couchdb")["status"] == "unknown"
    assert not [i for i in store.find({"type": "incident"})]


def test_check_nodes_reads_container_and_child_checks():
    docker = FakeDocker({"app": container("running", "healthy", name="app")},
                        stats={"app": {"cpu_percent": 12.5, "mem_used_mb": 300.0,
                                       "mem_percent": 30.0}})
    monitor, store = make_monitor(docker=docker)
    store.put(make_node(id="node-app", container="app", name="App"))
    store.put(make_target(id="TGT-APP", node="node-app", status="up"))

    results = monitor.check_nodes(force=True)
    assert results[0][1] == "up"
    node = store.get("node-app")
    assert node["status"] == "up"
    assert node["container_state"]["status"] == "running"
    assert node["stats"]["cpu_percent"] == 12.5
    assert monitor.node_history("node-app")
    assert store.ids_range("PRB-node-app-", "PRB-node-app-\uffff") == []
    assert node["recent"][0]["id"].startswith("PRB-node-app-")
    assert node["recent"][0]["entity_type"] == "node"


def test_node_incident_suppresses_its_children():
    docker = FakeDocker({"app": container("running", "healthy", name="app")})
    monitor, store = make_monitor(docker=docker)
    store.put(make_node(id="node-app", container="app", name="App"))
    store.put(make_target(id="TGT-APP", node="node-app", name="App check",
                          status="up", consecutive_ok=5))

    # The check fails first; its own incident is the only one open.
    monitor.record(store.get("TGT-APP"), {"ok": False, "error": "boom"}, "test")
    child = [i for i in store.find({"type": "incident"}) if i["state"] == "open"]
    assert len(child) == 1 and not child[0].get("suppressed")

    # The container goes down: one node incident, the child collapses under it.
    docker._containers = {"app": container("exited", name="app")}
    monitor.check_nodes(force=True)
    node_incident = [i for i in store.find({"type": "incident"})
                     if i["state"] == "open" and i.get("entity_type") == "node"]
    assert len(node_incident) == 1 and node_incident[0]["severity"] == "down"
    child = [i for i in store.find({"type": "incident"})
             if i["state"] == "open" and i.get("entity_type") == "target"]
    assert len(child) == 1 and child[0]["suppressed"] is True
    assert child[0]["caused_by"] == node_incident[0]["id"]
    assert child[0]["caused_by_node"] == "node-app"


def test_child_incident_opened_under_a_failing_node_is_suppressed():
    docker = FakeDocker({"app": container("exited", name="app")})
    monitor, store = make_monitor(docker=docker)
    store.put(make_node(id="node-app", container="app", name="App"))
    store.put(make_target(id="TGT-APP", node="node-app", name="App check",
                          status="up", consecutive_ok=5))
    monitor.check_nodes(force=True)
    assert [i for i in store.find({"type": "incident"})
            if i.get("entity_type") == "node" and i["state"] == "open"]

    monitor.record(store.get("TGT-APP"), {"ok": False, "error": "boom"}, "test")
    child = [i for i in store.find({"type": "incident"})
             if i.get("entity_type") == "target"][0]
    assert child["suppressed"] is True and child["caused_by_node"] == "node-app"


def test_node_recovery_releases_children():
    docker = FakeDocker({"app": container("exited", name="app")})
    monitor, store = make_monitor(docker=docker)
    store.put(make_node(id="node-app", container="app", name="App"))
    store.put(make_target(id="TGT-APP", node="node-app", name="App check",
                          status="up", consecutive_ok=5))
    monitor.record(store.get("TGT-APP"), {"ok": False, "error": "boom"}, "test")
    monitor.check_nodes(force=True)
    assert [i for i in store.find({"type": "incident"})
            if i.get("suppressed") is True]

    # Container back, but the child check is still failing: the node's own
    # health recovers, so the symptom re-surfaces instead of staying hidden.
    docker._containers = {"app": container("running", "healthy", name="app")}
    monitor.check_nodes(force=True)
    monitor.check_nodes(force=True)  # recovery needs two consecutive readings
    node = store.get("node-app")
    assert node["own_status"] == "up"
    assert node["status"] == "down"  # its child check still fails
    assert not [i for i in store.find({"type": "incident"})
                if i.get("state") == "open" and i.get("entity_type") == "node"]
    child = [i for i in store.find({"type": "incident"})
             if i.get("entity_type") == "target" and i["state"] == "open"]
    assert child and child[0]["suppressed"] is False


def test_a_down_dependency_degrades_its_dependent():
    docker = FakeDocker({
        "base": container("exited", name="base"),
        "app": container("running", "healthy", name="app"),
    })
    monitor, store = make_monitor(docker=docker)
    store.put(make_node(id="node-base", name="Base", container="base"))
    store.put(make_node(id="node-app", name="App", container="app",
                        depends_on=["node-base"]))
    monitor.check_nodes(force=True)
    assert store.get("node-base")["status"] == "down"
    assert store.get("node-app")["status"] == "degraded"
    assert "node-base" in store.get("node-app")["last_detail"]["dependencies"]["down"]


def test_cluster_payload_excludes_suppressed_from_attention():
    docker = FakeDocker({"app": container("exited", name="app")})
    monitor, store = make_monitor(docker=docker)
    store.put(make_node(id="node-app", container="app", name="App"))
    store.put(make_target(id="TGT-APP", node="node-app", name="App check", status="up"))
    monitor.record(store.get("TGT-APP"), {"ok": False, "error": "boom"}, "test")
    monitor.check_nodes(force=True)
    payload = monitor.cluster_payload()
    assert payload["posture"] in ("down", "degraded")
    assert payload["suppressed"] >= 1
    assert all(not i.get("suppressed") for i in payload["attention"])
    assert payload["docker"]["available"] is True


def test_seed_declares_the_cluster_and_binds_every_check():
    with open(HERE / "data" / "seed.json", encoding="utf-8") as fh:
        seeds = json.load(fh)
    nodes = [s for s in seeds if s.get("type") == "node"]
    targets = [s for s in seeds if s.get("type") == "target"]
    ids = {n["id"] for n in nodes}
    assert {"node-autoregia", "node-couchdb", "node-redis", "node-nitter",
            "node-nitter-redis", "node-redlib", "node-market-research"} == ids
    containers = {n.get("container") for n in nodes}
    assert {"autoregia", "couchdb", "nitter", "nitter-redis", "redlib"} <= containers
    for target in targets:
        assert target.get("node") in ids, target["id"]
    by_id = {n["id"]: n for n in nodes}
    assert by_id["node-nitter"]["depends_on"] == ["node-nitter-redis"]
    assert by_id["node-redis"]["required"] is False
    assert by_id["node-nitter"]["required"] is False
    assert by_id["node-nitter-redis"]["required"] is False
    assert by_id["node-redlib"]["required"] is False
    assert by_id["node-market-research"]["container"] is None
    assert by_id["node-market-research"]["required"] is True
    assert by_id["node-autoregia"]["required"] is True



# ── API (needs CouchDB) ───────────────────────────────────────────────────
requires_store = pytest.mark.skipif(srv is None, reason=f"CouchDB unavailable: {SRV_ERROR}")


@pytest.fixture
def client():
    for doc in srv.store.all():
        srv.store.delete(doc["id"])
    srv.store.seed([srv.SEED_PATH])
    srv._ensure_seed_targets()
    srv.store.put(srv.settings)
    srv.app.config["TESTING"] = True
    with srv.app.test_client() as c:
        yield c


@requires_store
def test_seed_targets_are_registered_and_grouped(client):
    targets = client.get("/api/targets").get_json()
    assert len(targets) == 24
    ids = {t["id"] for t in targets}
    assert {"t-api", "t-couchdb", "t-disk-root", "t-css"} <= ids
    groups = {t["group"] for t in targets}
    assert groups == {"Runtime", "Data", "Dependencies", "Resources", "Pipeline"}
    assert all(t["status"] in engine_lib.STATUSES for t in targets)


@requires_store
def test_self_reports_the_monitor_and_collectors(client):
    blob = client.get("/api/self").get_json()
    assert blob["system"] == "ACMS"
    assert blob["targets"]["total"] == 24
    assert "psutil" in blob["collectors"]
    assert blob["storage"]["db"].endswith("acms")


@requires_store
def test_create_patch_delete_target_is_audited(client, monkeypatch):
    monkeypatch.setitem(probes.KINDS, "http",
                        lambda target, ctx: {"ok": True, "degraded": False,
                                             "latency_ms": 4, "detail": {},
                                             "error": None})
    created = client.post("/api/targets", json={
        "name": "Postgres", "kind": "http", "group": "Data",
        "interval_s": 30, "spec": {"url": "/api/"}, "thresholds": {}})
    assert created.status_code == 201
    target_id = created.get_json()["id"]
    assert client.get(f"/api/targets/{target_id}").status_code == 200

    probe = client.post(f"/api/targets/{target_id}/probe").get_json()
    assert probe["target"]["status"] == "up"

    patched = client.patch(f"/api/targets/{target_id}",
                           json={"enabled": False, "interval_s": 120})
    assert patched.status_code == 200
    assert patched.get_json()["enabled"] is False
    assert patched.get_json()["interval_s"] == 120

    assert client.delete(f"/api/targets/{target_id}").status_code == 200
    assert client.get(f"/api/targets/{target_id}").status_code == 404
    actions = {a["action"] for a in client.get("/api/audit").get_json()}
    assert {"target.created", "target.updated", "target.deleted"} <= actions


@requires_store
def test_create_target_validates_kind_and_name(client):
    assert client.post("/api/targets", json={"kind": "http"}).status_code == 400
    assert client.post("/api/targets", json={"name": "x", "kind": "nope"}).status_code == 400


@requires_store
def test_probe_endpoint_degrades_an_unreachable_target(client):
    target_id = client.post("/api/targets", json={
        "name": "Nothing listens here", "kind": "tcp",
        "spec": {"host": "127.0.0.1", "port": 1}, "interval_s": 60}).get_json()["id"]
    payload = client.post(f"/api/targets/{target_id}/probe").get_json()
    assert payload["probe"]["ok"] is False
    assert payload["target"]["status"] == "down"
    open_incidents = client.get("/api/incidents?state=open").get_json()
    assert [i for i in open_incidents if i["target_id"] == target_id]


@requires_store
def test_incident_acknowledgement_endpoint(client):
    target_id = client.post("/api/targets", json={
        "name": "Dead port", "kind": "tcp",
        "spec": {"host": "127.0.0.1", "port": 1}, "interval_s": 60}).get_json()["id"]
    client.post(f"/api/targets/{target_id}/probe")
    incident = [i for i in client.get("/api/incidents?state=open").get_json()
                if i["target_id"] == target_id][0]
    acked = client.post(f"/api/incidents/{incident['id']}/ack").get_json()
    assert acked["acked_by"] == "operator" and acked["acked_at"]
    assert client.post("/api/incidents/NOPE/ack").status_code == 404


@requires_store
def test_incident_bulk_ack_and_unacked_filter(client):
    for name in ("Dead one", "Dead two"):
        target_id = client.post("/api/targets", json={
            "name": name, "kind": "tcp",
            "spec": {"host": "127.0.0.1", "port": 1},
            "interval_s": 60}).get_json()["id"]
        client.post(f"/api/targets/{target_id}/probe")
    unacked = client.get("/api/incidents?state=open&unacked=1").get_json()
    assert unacked and all(not i.get("acked_at") for i in unacked)

    result = client.post("/api/incidents/ack", json={"all": True}).get_json()
    assert result["ok"] is True and result["acked"] >= 2
    assert result["unacked"] == 0
    assert client.get("/api/incidents?state=open&unacked=1").get_json() == []
    assert client.post("/api/incidents/ack", json={"ids": []}).status_code == 400


@requires_store
def test_incident_bulk_ack_with_ids_leaves_others_open(client):
    for name in ("Shown one", "Shown two", "Still open"):
        target_id = client.post("/api/targets", json={
            "name": name, "kind": "tcp",
            "spec": {"host": "127.0.0.1", "port": 1},
            "interval_s": 60}).get_json()["id"]
        client.post(f"/api/targets/{target_id}/probe")
    unacked = client.get("/api/incidents?state=open&unacked=1").get_json()
    assert len(unacked) >= 3
    shown = [i["id"] for i in unacked[:2]]
    result = client.post("/api/incidents/ack", json={"ids": shown}).get_json()
    assert result["ok"] is True and result["acked"] == 2
    remaining = client.get("/api/incidents?state=open&unacked=1").get_json()
    assert result["unacked"] == len(remaining)
    assert shown[0] not in {i["id"] for i in remaining}
    assert shown[1] not in {i["id"] for i in remaining}


@requires_store
def test_metrics_catalog_latest_and_series_shape(client):
    payload = client.get("/api/metrics").get_json()
    keys = {m["key"] for m in payload["catalog"]}
    assert {"cpu.percent", "mem.percent", "disk.root.percent"} <= keys
    assert isinstance(payload["series"], dict)
    if payload["latest"]:
        key = next(iter(payload["latest"]))
        assert isinstance(payload["latest"][key], (int, float))
        series = client.get(f"/api/metrics/{key}/series?range=1h").get_json()
        assert series["metric"] == key


@requires_store
def test_resources_surface_exposes_disks_and_scopes(client):
    payload = client.get("/api/resources").get_json()
    assert "disks" in payload and "container" in payload
    assert "scope" in payload["container"]
    assert "host" in payload["scope_note"]


@requires_store
def test_settings_patch_validates_and_audits(client):
    patched = client.patch("/api/settings", json={"probe_history": 90})
    assert patched.status_code == 200 and patched.get_json()["probe_history"] == 90
    # Global log retention defaults to 3 days and accepts the full 1–365 range.
    days = client.patch("/api/settings",
                        json={"rollup_days": 3, "log_retention_days": 3})
    assert days.status_code == 200
    body = days.get_json()
    assert body["rollup_days"] == 3 and body["log_retention_days"] == 3
    assert client.get("/api/settings").get_json()["log_retention_days"] == 3
    assert client.patch("/api/settings",
                        json={"log_retention_days": 0}).get_json()["log_retention_days"] == 1
    assert client.patch("/api/settings",
                        json={"disk_paths": [{"alias": "x", "path": "/nope"}]}).status_code == 400
    assert any(a["action"] == "settings.updated"
               for a in client.get("/api/audit").get_json())


@requires_store
def test_leader_lease_is_exclusive_and_released():
    from support.lease import LeaderLease
    name = "test-lease-exclusive"
    first = LeaderLease(srv.store, name, owner="first", renew_s=1, ttl_s=5)
    second = LeaderLease(srv.store, name, owner="second", renew_s=1, ttl_s=5)
    try:
        assert first.hold() is True
        assert second.hold() is False
        first.release()
        assert second.hold() is True
    finally:
        first.release()
        second.release()
        try:
            srv.store.delete(f"SYSLOCK-{name}")
        except Exception:
            pass


@requires_store
def test_probe_all_queues_every_enabled_target(client, monkeypatch):
    monkeypatch.setattr(srv.monitor, "check_once", lambda: None)
    response = client.post("/api/probe-all")
    assert response.status_code == 202
    assert response.get_json()["queued"] >= 20


@requires_store
def test_pausing_a_check_resolves_its_incidents(client):
    target_id = client.post("/api/targets", json={
        "name": "Dead again", "kind": "tcp",
        "spec": {"host": "127.0.0.1", "port": 1}, "interval_s": 60}).get_json()["id"]
    client.post(f"/api/targets/{target_id}/probe")
    assert [i for i in client.get("/api/incidents?state=open").get_json()
            if i["target_id"] == target_id]
    client.patch(f"/api/targets/{target_id}", json={"enabled": False})
    assert not [i for i in client.get("/api/incidents?state=open").get_json()
                if i["target_id"] == target_id]


@requires_store
def test_cluster_exposes_the_declared_nodes(client):
    payload = client.get("/api/cluster").get_json()
    ids = {n["id"] for n in payload["nodes"]}
    assert {"node-autoregia", "node-couchdb", "node-redis", "node-nitter",
            "node-nitter-redis", "node-redlib", "node-market-research"} <= ids
    assert payload["posture"] in ("healthy", "degraded", "down", "unknown")
    assert "available" in payload["docker"]
    node = client.get("/api/nodes/node-nitter").get_json()
    assert node["container"] == "nitter"
    assert node["depends_on"] == ["node-nitter-redis"]
    assert node["probes"] == []
    assert client.get("/api/nodes/not-a-node").status_code == 404


@requires_store
def test_node_check_and_patch_are_api_surface(client, monkeypatch):
    monkeypatch.setattr(srv.monitor, "docker", FakeDocker({
        "couchdb": container("running", "healthy", name="couchdb"),
        "autoregia": container("running", name="autoregia"),
    }))
    response = client.post("/api/cluster/check")
    assert response.status_code == 200
    nodes = {n["id"]: n for n in response.get_json()["nodes"]}
    # The container half is proven; the service half is still unprobed, so the
    # reported status is honest about that.
    assert nodes["node-couchdb"]["own_status"] == "up"
    assert nodes["node-couchdb"]["status"] in ("up", "unknown")
    assert nodes["node-couchdb"]["container_state"]["status"] == "running"

    patched = client.patch("/api/nodes/node-couchdb",
                           json={"required": False, "interval_s": 60})
    assert patched.status_code == 200
    assert patched.get_json()["required"] is False
    assert client.patch("/api/nodes/node-couchdb",
                        json={"interval_s": "soon"}).status_code == 400
    assert any(a["action"] == "node.updated"
               for a in client.get("/api/audit").get_json())


@requires_store
def test_node_incident_collapses_child_incidents_in_the_api(client, monkeypatch):
    target_id = client.post("/api/targets", json={
        "name": "Dead port", "kind": "tcp", "group": "Test",
        "spec": {"host": "127.0.0.1", "port": 1}, "interval_s": 60}).get_json()["id"]
    client.patch(f"/api/targets/{target_id}", json={"node": "node-autoregia"})
    client.post(f"/api/targets/{target_id}/probe")
    child = [i for i in client.get("/api/incidents?state=open").get_json()
             if i["target_id"] == target_id]
    assert child and not child[0].get("suppressed")

    monkeypatch.setattr(srv.monitor, "docker", FakeDocker({}))
    client.post("/api/cluster/check")
    visible = client.get("/api/incidents?state=open").get_json()
    assert not [i for i in visible if i["target_id"] == target_id]
    everything = client.get("/api/incidents?state=open&include_suppressed=1").get_json()
    suppressed = [i for i in everything if i["target_id"] == target_id]
    assert suppressed and suppressed[0]["suppressed"] is True
    assert suppressed[0]["caused_by_node"] == "node-autoregia"
    node_incident = [i for i in visible if i["entity_type"] == "node"
                     and i["target_id"] == "node-autoregia"]
    assert node_incident and node_incident[0]["severity"] == "down"


# ── plate contract ────────────────────────────────────────────────────────
def test_shell_uses_the_shared_layer_and_icon_registry():
    html = (HERE / "static" / "index.html").read_text(encoding="utf-8")
    assert "/ui/css/tokens.css" in html and "/ui/css/base.css" in html
    assert "icons.js" in html and "acmsPalette" in html
    for icon in ("network", "cpu", "target", "alert-triangle", "book-open", "info"):
        assert f'data-icon="{icon}"' in html
    assert '<span class="brand-name">Cluster</span>' in html
    assert '<span class="brand-kind">Monitor</span>' in html
    assert href_marker("#cluster") in html
    assert href_marker("#nodes/") not in html  # node links are per node, not in the shell
    assert "cdn" not in html.lower()


def href_marker(value):
    return f'href="{value}"'


def test_client_renders_cluster_and_nodes():
    js = (HERE / "static" / "js" / "app.js").read_text(encoding="utf-8")
    for token in ("acms-node", "acms-spark", "Needs attention", "Acknowledge",
                  "state.range", "caused_by", "loadCluster", "loadNode"):
        assert token in js
    assert "window.ACMSApp" in js
    assert "/ui/" not in js  # the client never hardcodes the shared layer
