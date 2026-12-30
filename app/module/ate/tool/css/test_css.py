"""CSS — schedule, run history and audit."""
import os
import sys
from pathlib import Path

import pytest

os.environ.setdefault("COUCHDB_DB_PREFIX", "schedules_test_")
os.environ.setdefault("CSS_SCHEDULER", "0")

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[3]))  # app/
sys.path.insert(0, str(HERE))
try:
    import importlib.util
    _spec = importlib.util.spec_from_file_location(
        "css_test_server", HERE / "server.py")
    srv = importlib.util.module_from_spec(_spec)
    sys.modules["css_test_server"] = srv
    _spec.loader.exec_module(srv)
except Exception as exc:  # pragma: no cover
    pytest.skip(f"schedules store unavailable: {exc}", allow_module_level=True)

try:
    srv.store.db.info()
except Exception as exc:  # pragma: no cover
    pytest.skip(f"CouchDB unavailable: {exc}", allow_module_level=True)


@pytest.fixture
def client():
    for d in srv.store.all():
        srv.store.delete(d["id"])
    srv.store.seed([srv.SEED_PATH])
    srv.app.config["TESTING"] = True
    with srv.app.test_client() as c:
        yield c


def test_seed_schedule_and_self(client):
    schedules = client.get("/api/schedules").get_json()
    assert [j["id"] for j in schedules] == ["wos-enrich", "wos-ivs", "wos-poll-gen"]
    blob = client.get("/api/self").get_json()
    assert blob["schedules"] == 3 and blob["enabled"] == 3
    assert blob["scheduler"] is False


def test_run_ping_and_audit(client, monkeypatch):
    monkeypatch.setitem(srv.TARGETS, "ping", lambda schedule: {"ok": True, "n": 1})
    schedule = {
        "id": "ping-schedule", "type": "schedule", "name": "Ping", "target": "ping",
        "enabled": True, "schedule": {"kind": "interval", "every_s": 60},
        "next_run_ms": 0, "created_at": srv._now(), "updated_at": srv._now(),
    }
    srv.store.put(schedule)
    run = srv.execute_schedule(schedule, "test")
    assert run["status"] == "completed" and run["result"]["n"] == 1
    schedule2 = srv.store.get("ping-schedule")
    assert schedule2["last_status"] == "completed"
    assert schedule2["next_run_ms"] > 0
    assert client.get("/api/runs?schedule_id=ping-schedule").get_json()[0]["id"] == run["id"]
    audit = client.get("/api/audit").get_json()
    assert any(a.get("run_id") == run["id"] for a in audit)
    detail = client.get(f"/api/schedules/ping-schedule/runs/{run['id']}").get_json()
    assert detail["run"]["id"] == run["id"]
    assert detail["schedule"]["id"] == "ping-schedule"
    assert {a["action"] for a in detail["audit"]} >= {"schedule.run.start",
                                                     "schedule.run.completed"}


def test_patch_pause_and_manual_run(client, monkeypatch):
    monkeypatch.setitem(srv.TARGETS, "ping", lambda schedule: {"ok": True})
    schedule = {
        "id": "ping-schedule", "type": "schedule", "name": "Ping", "target": "ping",
        "enabled": True, "schedule": {"kind": "interval", "every_s": 60},
        "next_run_ms": 0, "created_at": srv._now(), "updated_at": srv._now(),
    }
    srv.store.put(schedule)
    r = client.patch("/api/schedules/ping-schedule", json={"enabled": False})
    assert r.status_code == 200 and r.get_json()["enabled"] is False
    assert client.post("/api/schedules/ping-schedule/run").status_code == 202
    assert client.get("/api/schedules/ping-schedule").status_code == 200


def test_seed_names_are_camel_singular():
    schedules = srv.store.find({"type": "schedule"})
    names = {s["id"]: s.get("name") for s in schedules}
    assert names["wos-poll-gen"] == "WosPollGen"
    assert names["wos-ivs"] == "WosIvs"
    assert names["wos-enrich"] == "WosEnrich"
    targets = {s["id"]: s.get("target") for s in schedules}
    assert targets["wos-poll-gen"] == "WosPollGen"
    assert targets["wos-ivs"] == "WosIvs"
    assert targets["wos-enrich"] == "WosEnrich"


def test_shell_uses_icon_registry_and_singular_surfaces():
    html = (HERE / "static" / "index.html").read_text(encoding="utf-8")
    assert "icons.js" in html
    assert "cssPalette" in html
    for icon in ("home", "calendar", "book-open", "info"):
        assert f'data-icon="{icon}"' in html
    for glyph in ("◈", "▤", "▭", "○"):
        assert glyph not in html
    assert ">Schedule<" in html
    assert "brand-wordmark" in html and "Computation" in html
    assert '<span class="brand-name">Computation</span>' in html
    assert '<span class="brand-kind">Scheduling System</span>' in html
    assert ">Run history<" not in html and ">Audit<" not in html


def test_dashboard_renders_now_and_results():
    js = (HERE / "static" / "js" / "app.js").read_text(encoding="utf-8")
    for token in ("cssNow", "css-now", "resultSummary", "IVS pending", "Run history"):
        assert token in js
    assert "window.CSSApp" in js


def test_self_reports_tick():
    blob = srv.app.test_client().get("/api/self").get_json()
    assert "last_tick_ms" in blob and "tick_count" in blob


def test_legacy_wos_sweep_schedule_is_migrated():
    for d in srv.store.all():
        srv.store.delete(d["id"])
    srv.store.put({
        "id": "wos-sweep", "type": "schedule", "name": "WosSweep",
        "target": "WosSweep", "enabled": False, "last_run_ms": 12345,
        "schedule": {"kind": "interval", "every_s": 60},
    })
    srv._ensure_seed_schedules()
    assert srv.store.get("wos-sweep") is None
    migrated = srv.store.get("wos-poll-gen")
    assert migrated["target"] == "WosPollGen"
    assert migrated["name"] == "WosPollGen"
    assert migrated["enabled"] is False
    assert migrated["last_run_ms"] == 12345


def test_interrupted_run_is_reaped():
    run = {"id": "JRUN-STALE", "type": "run", "status": "running",
           "schedule_id": "wos-poll-gen", "started_ms": srv._now_ms() - 5000}
    srv.store.put(run)
    srv._reap_running_runs()
    assert srv.store.get("JRUN-STALE")["status"] == "failed"
    assert "restart" in srv.store.get("JRUN-STALE")["error"]


def test_retention_purges_old_audit_only(client):
    srv.store.put({"id": "AUD-OLD", "type": "audit", "ts": "2020-01-01T00:00:00Z"})
    srv.store.put({"id": "AUD-NEW", "type": "audit", "ts": srv._now()})
    counts = srv.run_retention(days=3, batch=10, sleep_s=0)
    assert counts["audit"] >= 1
    assert srv.store.get("AUD-OLD") is None
    assert srv.store.get("AUD-NEW") is not None


def test_run_history_is_the_ledger_and_audit_lives_on_the_run():
    js = (HERE / "static" / "js" / "app.js").read_text(encoding="utf-8")
    assert "['Run', 'Status', 'Started', 'Duration', 'Audit']" in js
    assert "Trigger" not in js
    assert "/runs/${esc(r.id)}" in js
    assert "drawRunDetail" in js and "loadRunDetail" in js
