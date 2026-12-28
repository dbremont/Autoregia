"""Tests for CTES — Computation Task Execution System.

Requires a running CouchDB on localhost:5984 (the project default). Uses an
isolated ``ctes_test_`` DB prefix — dropped at import for a clean slate — and
forces the ``subprocess`` execution backend so no docker image is needed.

Covers the app shell and the phase 3 queue: handle lifecycle, task specs and
emit, queued submit/claim/drain, audit, settings, self monitoring, export, and
the task journal.
"""
import json
import os
import shutil
import tempfile

os.environ["COUCHDB_DB_PREFIX"] = "ctes_test_"
os.environ["CTES_EXEC_BACKEND"] = "subprocess"
os.environ["CTES_QUEUE_WORKER"] = "0"
os.environ.setdefault("COUCHDB_URL", "http://localhost:5984")
os.environ.setdefault("COUCHDB_USER", "admin")
os.environ.setdefault("COUCHDB_PASSWORD", "admin")

# Drop any stale test DB before the server module creates & seeds it.
import couchdb  # noqa: E402

_srv = couchdb.Server(os.environ["COUCHDB_URL"])
_srv.resource.credentials = (os.environ["COUCHDB_USER"], os.environ["COUCHDB_PASSWORD"])
try:
    if "ctes_test_ctes" in _srv:
        _srv.delete("ctes_test_ctes")
    _couch_ok = True
except Exception:  # pragma: no cover - CouchDB unreachable
    _couch_ok = False

import pytest  # noqa: E402

if not _couch_ok:  # pragma: no cover
    pytest.skip("CouchDB not reachable on localhost:5984", allow_module_level=True)

import importlib.util  # noqa: E402
import sys  # noqa: E402

_HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("ctes_server", os.path.join(_HERE, "server.py"))
srv = importlib.util.module_from_spec(_spec)
sys.modules["ctes_server"] = srv
_spec.loader.exec_module(srv)


_TEST_PACKAGES = {
    "hello": (
        {"id": "hello", "name": "Hello Test", "entry_point": "main:run",
         "timeout_s": 30},
        "def run(payload):\n"
        "    name = (payload or {}).get('name') or 'world'\n"
        "    return {'message': f'hello, {name}'}\n",
    ),
    "sleepy": (
        {"id": "sleepy", "name": "Sleepy Test", "entry_point": "main:run",
         "timeout_s": 30},
        "import time\n\n"
        "def run(payload):\n"
        "    seconds = min(float((payload or {}).get('seconds', 3)), 30)\n"
        "    time.sleep(seconds)\n"
        "    return {'slept': seconds}\n",
    ),
}


def _install_test_packages():
    import json
    for hid, (manifest, main) in _TEST_PACKAGES.items():
        pkg = os.path.join(srv.PACKAGES_DIR, hid)
        os.makedirs(pkg, exist_ok=True)
        with open(os.path.join(pkg, "manifest.json"), "w", encoding="utf-8") as fh:
            json.dump(manifest, fh)
        with open(os.path.join(pkg, "main.py"), "w", encoding="utf-8") as fh:
            fh.write(main)


def _remove_test_packages():
    for hid in _TEST_PACKAGES:
        pkg = os.path.join(srv.PACKAGES_DIR, hid)
        if os.path.isdir(pkg):
            shutil.rmtree(pkg)


@pytest.fixture
def client():
    # Fresh register + empty history per test. Test handles live in an
    # isolated temporary packages dir; never touch the product packages/.
    original_packages = srv.PACKAGES_DIR
    srv.PACKAGES_DIR = tempfile.mkdtemp(prefix="ctes-test-packages-")
    _install_test_packages()
    for d in srv.store.all():
        srv.store.delete(d["id"])
    srv.scan_packages()
    srv._ensure_settings_doc()
    app = srv.app
    app.config["TESTING"] = True
    try:
        with app.test_client() as c:
            yield c
    finally:
        temp_packages = srv.PACKAGES_DIR
        srv.PACKAGES_DIR = original_packages
        shutil.rmtree(temp_packages, ignore_errors=True)


def _register(client, **over):
    payload = {
        "id": over.pop("id", "echo-test"),
        "entry_point": over.pop("entry_point", "main:run"),
        "name": over.pop("name", "Echo Test"),
        "description": over.pop("description", "Test-only handle."),
        **over,
    }
    return client.post("/api/handles", json=payload)


def _cleanup_pkg(handle_id):
    pkg = os.path.join(srv.PACKAGES_DIR, handle_id)
    if os.path.isdir(pkg):
        shutil.rmtree(pkg)


# ── the register ─────────────────────────────────────────────────────────────
class TestRegister:
    def test_seeded_handles_present(self, client):
        res = client.get("/api/handles")
        assert res.status_code == 200
        data = res.get_json()
        ids = {h["id"] for h in data}
        assert {"hello", "sleepy"} <= ids
        hello = next(h for h in data if h["id"] == "hello")
        assert hello["entry_point"] == "main:run"
        assert hello["code_path"] == "packages/hello"

    def test_register_records_the_runtime_profile(self, client):
        try:
            res = _register(client, id="runtime-test", runtime="heavy")
            assert res.status_code == 201
            doc = res.get_json()
            assert doc["runtime"] == "heavy"
            with open(os.path.join(srv.PACKAGES_DIR, "runtime-test", "manifest.json"),
                      encoding="utf-8") as fh:
                assert json.load(fh)["runtime"] == "heavy"
            updated = client.put("/api/handles/runtime-test", json={"runtime": "light"})
            assert updated.status_code == 200
            assert updated.get_json()["runtime"] == "light"
        finally:
            _cleanup_pkg("runtime-test")

    def test_register_creates_skeleton_and_doc(self, client):
        res = _register(client)
        assert res.status_code == 201
        doc = res.get_json()
        assert doc["id"] == "echo-test"
        assert doc["type"] == "handle"
        try:
            pkg = os.path.join(srv.PACKAGES_DIR, "echo-test")
            assert os.path.isfile(os.path.join(pkg, "manifest.json"))
            assert os.path.isfile(os.path.join(pkg, "main.py"))
            detail = client.get("/api/handles/echo-test")
            assert detail.status_code == 200
            assert detail.get_json()["code_on_disk"] is True
        finally:
            _cleanup_pkg("echo-test")

    def test_register_rejects_bad_id(self, client):
        res = _register(client, id="Bad_ID")
        assert res.status_code == 400
        assert "invalid handle id" in res.get_json()["error"]

    def test_register_rejects_bad_entry_point(self, client):
        res = _register(client, entry_point="mainrun")
        assert res.status_code == 400
        assert "entry_point" in res.get_json()["error"]

    def test_register_duplicate_conflicts(self, client):
        try:
            assert _register(client).status_code == 201
            assert _register(client).status_code == 409
        finally:
            _cleanup_pkg("echo-test")

    def test_delete_purges_doc_and_code(self, client):
        try:
            assert _register(client).status_code == 201
            res = client.delete("/api/handles/echo-test")
            assert res.status_code == 200
            assert client.get("/api/handles/echo-test").status_code == 404
            assert not os.path.isdir(os.path.join(srv.PACKAGES_DIR, "echo-test"))
        finally:
            _cleanup_pkg("echo-test")

    def test_scan_picks_up_manifest(self, client):
        try:
            # Register, then remove only the register doc (the manifest file
            # stays on disk — a doc delete purges the code, a store delete
            # does not), and let the scan re-import it.
            assert _register(client).status_code == 201
            srv.store.delete("echo-test")
            assert client.get("/api/handles/echo-test").status_code == 404
            res = client.post("/api/handles/scan")
            assert res.status_code == 200
            assert "echo-test" in res.get_json()["handles"]
            assert client.get("/api/handles/echo-test").status_code == 200
        finally:
            _cleanup_pkg("echo-test")


# ── async queue ───────────────────────────────────────────────────────────────
class TestQueue:
    def test_submit_idempotency_and_drain(self, client):
        first = client.post("/api/queue", json={
            "handle_id": "hello", "payload": {"name": "queued"},
            "objective": "Greet queued", "emitter": "wos",
            "labels": {"job": "test"}, "idempotency_key": "wos:test:1",
        })
        assert first.status_code == 202
        task = first.get_json()
        assert task["state"] == "pending" and task["emitter"] == "wos"
        again = client.post("/api/queue", json={
            "handle_id": "hello", "payload": {"name": "queued"},
            "idempotency_key": "wos:test:1"})
        assert again.status_code == 200 and again.get_json()["id"] == task["id"]

        assert srv._drain_once() is True
        done = client.get(f"/api/queue/{task['id']}").get_json()
        assert done["state"] == "completed"
        assert done["run_id"] and done["result"]["message"] == "hello, queued"
        run = client.get(f"/api/runs/{done['run_id']}").get_json()
        assert run["task_id"] == task["id"] and run["emitter"] == "wos"

    def test_queue_rejects_missing_or_inactive_handle(self, client):
        assert client.post("/api/queue", json={"handle_id": "nope"}).status_code == 404
        client.post("/api/handles/hello/status", json={"status": "inactive"})
        assert client.post("/api/queue", json={"handle_id": "hello"}).status_code == 409

    def test_queue_counts_appear_in_self_monitoring(self, client):
        client.post("/api/queue", json={"handle_id": "hello", "emitter": "wos"})
        blob = client.get("/api/self").get_json()
        assert blob["queue"]["pending"] == 1
        assert blob["store"]["docs"]["task"] == 1

    def test_sync_run_creates_task_journal_with_run_and_audit(self, client):
        res = client.post("/api/runs", json={
            "handle_id": "hello", "input": {"name": "sync"}})
        assert res.status_code == 201
        run = res.get_json()
        tasks = client.get(f"/api/queue?run_id={run['id']}").get_json()
        assert len(tasks) == 1
        task = tasks[0]
        assert task["state"] == "completed" and task["run_id"] == run["id"]
        assert task["duration_ms"] == run["duration_ms"]
        assert run["task_id"] == task["id"]
        detail = client.get(f"/api/queue/{task['id']}").get_json()
        assert detail["run"]["id"] == run["id"]
        assert any(e["state"] == "Running" for e in detail["events"])
        assert any(a["action"] == "queue.completed" for a in detail["audit"])

    def test_legacy_run_backfills_into_a_task(self, client):
        run = client.post("/api/runs", json={
            "handle_id": "hello", "input": {}}).get_json()
        task = client.get(f"/api/queue?run_id={run['id']}").get_json()[0]
        srv.store.delete(task["id"])
        assert client.get(f"/api/queue?run_id={run['id']}").get_json() == []
        assert srv._backfill_legacy_tasks() == 1
        rebuilt = client.get(f"/api/queue?run_id={run['id']}").get_json()[0]
        assert rebuilt["state"] == "completed"
        assert rebuilt["labels"]["legacy"] is True
        assert rebuilt["run_id"] == run["id"]


    def test_task_links_events_result_and_callback(self, client, monkeypatch):
        task = client.post("/api/queue", json={
            "handle_id": "hello", "payload": {},
            "callback": {"url": "http://127.0.0.1:1/callback",
                         "events": ["completed", "failed"]},
        }).get_json()
        assert task["links"]["events"].endswith("/events")
        events = client.get(f"/api/queue/{task['id']}/events?after_seq=0").get_json()
        assert events["next_seq"] >= 1 and events["events"]
        result = client.get(f"/api/queue/{task['id']}/result").get_json()
        assert result["task_id"] == task["id"]
        doc = srv.store.get(task["id"])
        doc["state"] = "completed"
        srv.store.put(doc)
        calls = []

        class _Response:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *args): return False

        def fake_urlopen(req, timeout=10):
            calls.append(req)
            return _Response()

        monkeypatch.setattr(srv.urllib.request, "urlopen", fake_urlopen)
        srv._deliver_callback(task["id"])
        assert calls
        assert srv.store.get(task["id"])["callback_status"] == "sent"


# ── runs ─────────────────────────────────────────────────────────────────────
class TestRuns:
    def test_run_hello_completed(self, client):
        res = client.post("/api/runs", json={
            "handle_id": "hello", "input": {"name": "ctes"}})
        assert res.status_code == 201
        run = res.get_json()
        assert run["status"] == "completed"
        assert run["backend"] == "subprocess"
        assert run["result"]["message"] == "hello, ctes"
        assert run["exit_code"] == 0
        assert run["handle_id"] == "hello"

    def test_run_unknown_handle(self, client):
        res = client.post("/api/runs", json={"handle_id": "nope"})
        assert res.status_code == 404

    def test_run_missing_code_conflicts(self, client):
        try:
            assert _register(client).status_code == 201
            _cleanup_pkg("echo-test")
            res = client.post("/api/runs", json={"handle_id": "echo-test"})
            assert res.status_code == 409
            assert "missing on disk" in res.get_json()["error"]
        finally:
            client.delete("/api/handles/echo-test")

    def test_run_import_failure(self, client):
        try:
            res = _register(client, id="broken-h",
                            entry_point="definitely_missing_module:run")
            assert res.status_code == 201
            run = client.post("/api/runs", json={"handle_id": "broken-h"})
            assert run.status_code == 201
            body = run.get_json()
            assert body["status"] == "failed"
            assert "cannot import" in body["error"]
            assert body["exit_code"] == 1
        finally:
            _cleanup_pkg("broken-h")
            client.delete("/api/handles/broken-h")

    def test_run_payload_invalid_json_shape(self, client):
        res = client.post("/api/runs", json={"handle_id": "hello", "input": "str"})
        assert res.status_code == 400

    def test_run_timeout(self, client):
        res = client.post("/api/runs", json={
            "handle_id": "sleepy", "input": {"seconds": 6}, "timeout_s": 1})
        assert res.status_code == 201
        run = res.get_json()
        assert run["status"] == "timed_out"
        assert run["exit_code"] is None
        assert "timed out" in run["error"]

    def test_run_history_listing_and_filters(self, client):
        client.post("/api/runs", json={"handle_id": "hello", "input": {}})
        client.post("/api/runs", json={
            "handle_id": "sleepy", "input": {"seconds": 0}})
        res = client.get("/api/runs")
        assert res.status_code == 200
        assert len(res.get_json()) == 2
        by_handle = client.get("/api/runs?handle_id=hello").get_json()
        assert {r["handle_id"] for r in by_handle} == {"hello"}
        done = client.get("/api/runs?status=completed").get_json()
        assert len(done) == 2
        run_id = done[0]["id"]
        assert client.get(f"/api/runs/{run_id}").status_code == 200
        assert client.get("/api/runs/RUN-nonexist").status_code == 404

    def test_clear_runs(self, client):
        client.post("/api/runs", json={"handle_id": "hello", "input": {}})
        res = client.delete("/api/runs")
        assert res.status_code == 200
        assert res.get_json()["deleted"] >= 1
        assert client.get("/api/runs").get_json() == []
        assert client.get("/api/queue").get_json() == []


# ── api index ────────────────────────────────────────────────────────────────
class TestIndex:
    def test_api_index(self, client):
        res = client.get("/api")
        assert res.status_code == 200
        data = res.get_json()
        assert data["name"].startswith("CTES")
        assert "backends" in data

    def test_plate_served(self, client):
        res = client.get("/")
        assert res.status_code == 200
        assert b"CTES" in res.data


# ── runtime profiles ─────────────────────────────────────────────────────────
class TestRuntimeProfiles:
    def test_profile_registry_is_public_and_mode_checked(self, monkeypatch):
        monkeypatch.setenv("CTES_RUNTIME_PROFILES", json.dumps({
            "heavy": {"mode": "http", "url": "http://heavy:8099/execute",
                      "token": "secret"},
            "broken": {"mode": "nonsense"},
        }))
        info = srv.backends.profile_info()
        assert info == {"heavy": {"mode": "http",
                                  "url": "http://heavy:8099/execute",
                                  "image": None, "network": False}}
        assert "secret" not in json.dumps(info)

    def test_invalid_profile_url_fails_the_task_not_the_request(self, client, monkeypatch):
        monkeypatch.setenv("CTES_RUNTIME_PROFILES", json.dumps({
            "heavy": {"mode": "http", "url": "not-a-url"}}))
        out = srv.backends.execute(
            os.path.join(srv.PACKAGES_DIR, "hello"), "main:run",
            {}, 5, backend="subprocess", runtime="heavy")
        assert out["status"] == "failed"
        assert out["backend"] == "runtime:heavy"
        assert "no valid http url" in out["error"]

    def test_invalid_profile_json_does_not_break_light(self, client, monkeypatch):
        monkeypatch.setenv("CTES_RUNTIME_PROFILES", "{not json")
        assert srv.backends.profile_info() == {}
        run = srv.backends.execute(
            os.path.join(srv.PACKAGES_DIR, "hello"), "main:run",
            {"name": "light"}, 5, backend="subprocess", runtime="light")
        assert run["status"] == "completed"
        assert run["result"]["message"] == "hello, light"


# ── docker backend (skipped without the CLI + base image) ───────────────────
def _docker_ready():
    return srv.backends.docker_image_ready()


@pytest.mark.skipif(not _docker_ready(),
                    reason="docker CLI or python:3.12-alpine image not available")
class TestDockerBackend:
    def test_run_hello_in_container(self, client):
        res = client.post("/api/runs", json={
            "handle_id": "hello", "input": {"name": "container"},
            "backend": "docker"})
        assert res.status_code == 201
        run = res.get_json()
        assert run["backend"] == "docker"
        assert run["status"] == "completed"
        assert run["result"]["message"] == "hello, container"


# ── phase 2: handle lifecycle ────────────────────────────────────────────────
class TestHandleLifecycle:
    def test_list_includes_status_and_stats(self, client):
        data = client.get("/api/handles").get_json()
        hello = next(h for h in data if h["id"] == "hello")
        assert hello["status"] == "active"
        assert hello["code_on_disk"] is True
        assert hello["stats"]["total"] == 0

    def test_register_creates_audit_record(self, client):
        try:
            _register(client)
            audit = client.get("/api/audit?action=handle.register").get_json()
            assert len(audit) == 1
            assert audit[0]["entity_id"] == "echo-test"
            assert audit[0]["entity_type"] == "handle"
        finally:
            _cleanup_pkg("echo-test")

    def test_update_rewrites_manifest_and_audits(self, client):
        try:
            assert _register(client).status_code == 201
            res = client.put("/api/handles/echo-test", json={
                "description": "Updated description.", "timeout_s": 90})
            assert res.status_code == 200
            doc = res.get_json()
            assert doc["description"] == "Updated description."
            assert doc["timeout_s"] == 90
            manifest = json.load(open(os.path.join(
                srv.PACKAGES_DIR, "echo-test", "manifest.json"), encoding="utf-8"))
            assert manifest["description"] == "Updated description."
            audit = client.get("/api/audit?action=handle.update").get_json()
            assert len(audit) == 1
            assert "timeout_s" in audit[0]["details"]["changes"]
            res = client.put("/api/handles/echo-test", json={"timeout_s": "x"})
            assert res.status_code == 400
        finally:
            _cleanup_pkg("echo-test")

    def test_inactivate_blocks_runs_then_activate_restores(self, client):
        res = client.post("/api/handles/hello/status", json={"status": "inactive"})
        assert res.status_code == 200
        assert res.get_json()["status"] == "inactive"
        blocked = client.post("/api/runs", json={"handle_id": "hello", "input": {}})
        assert blocked.status_code == 409
        assert "inactive" in blocked.get_json()["error"]
        res = client.post("/api/handles/hello/status", json={"status": "active"})
        assert res.get_json()["status"] == "active"
        ok = client.post("/api/runs", json={"handle_id": "hello", "input": {}})
        assert ok.get_json()["status"] == "completed"
        actions = [e["action"] for e in
                   client.get("/api/audit?action=handle.inactivate").get_json()]
        assert "handle.inactivate" in actions
        assert client.post("/api/handles/hello/status",
                           json={"status": "sideways"}).status_code == 400

    def test_delete_purges_doc_and_code_keeps_runs(self, client):
        try:
            assert _register(client).status_code == 201
            run = client.post("/api/runs", json={"handle_id": "echo-test"})
            assert run.status_code == 201
            res = client.delete("/api/handles/echo-test")
            assert res.status_code == 200
            assert res.get_json()["files_purged"] >= 2
            assert client.get("/api/handles/echo-test").status_code == 404
            assert not os.path.isdir(os.path.join(srv.PACKAGES_DIR, "echo-test"))
            past = client.get(f"/api/runs/{run.get_json()['id']}")
            assert past.status_code == 200  # journal survives the delete
            audit = client.get("/api/audit?action=handle.delete").get_json()
            assert audit[0]["entity_id"] == "echo-test"
            assert client.delete("/api/handles/echo-test").status_code == 404
        finally:
            _cleanup_pkg("echo-test")

    def test_file_viewer_reads_and_contains(self, client):
        res = client.get("/api/handles/hello/files/main.py")
        assert res.status_code == 200
        assert "def run(payload)" in res.get_json()["content"]
        assert client.get("/api/handles/hello/files/nope.py").status_code == 404
        esc = client.get("/api/handles/hello/files/../../server.py")
        assert esc.status_code in (403, 404)
        assert client.get("/api/handles/ghost/files/main.py").status_code == 404


# ── phase 2: task specs ──────────────────────────────────────────────────────
class TestTaskSpecs:
    def _mk(self, client, **over):
        payload = {
            "objective": over.pop("objective", "Greet the operator"),
            "handler_id": over.pop("handler_id", "hello"),
            "payload": over.pop("payload", {"name": "spec"}),
            "expected_output": over.pop("expected_output", "a greeting"),
            **over,
        }
        return client.post("/api/tasks", json=payload)

    def test_create_get_list_delete(self, client):
        res = self._mk(client)
        assert res.status_code == 201
        spec = res.get_json()
        assert spec["id"].startswith("TASK-")
        assert spec["constraints"]["timeout_s"] is None  # unset → handle/settings default at emit
        got = client.get(f"/api/tasks/{spec['id']}")
        assert got.status_code == 200
        assert got.get_json()["handler"]["id"] == "hello"
        assert len(client.get("/api/tasks").get_json()) == 1
        assert client.delete(f"/api/tasks/{spec['id']}").status_code == 200
        assert client.get(f"/api/tasks/{spec['id']}").status_code == 404

    def test_create_requires_handler_and_objective(self, client):
        res = self._mk(client, handler_id="ghost")
        assert res.status_code == 400
        res = self._mk(client, objective="")
        assert res.status_code == 400
        res = client.post("/api/tasks", json={"objective": "x"})
        assert res.status_code == 400

    def test_update(self, client):
        spec = self._mk(client).get_json()
        res = client.put(f"/api/tasks/{spec['id']}", json={
            "objective": "Greet the operator loudly", "priority": "high"})
        assert res.status_code == 200
        assert res.get_json()["objective"] == "Greet the operator loudly"
        assert res.get_json()["priority"] == "high"
        assert client.put(f"/api/tasks/{spec['id']}",
                          json={"priority": "urgent"}).status_code == 400

    def test_emit_runs_and_links_spec(self, client):
        spec = self._mk(client).get_json()
        res = client.post(f"/api/tasks/{spec['id']}/emit", json={
            "payload": {"name": "emitted"}})
        assert res.status_code == 201
        run = res.get_json()
        assert run["status"] == "completed"
        assert run["task_spec_id"] == spec["id"]
        assert run["result"]["message"] == "hello, emitted"
        assert run["spec"]["objective"] == "Greet the operator"
        assert run["code_sha256"] and len(run["code_sha256"]) == 64
        assert run["code_files"] >= 2
        audit = client.get("/api/audit?action=spec.emit").get_json()
        assert len(audit) == 1

    def test_emit_async_enqueues(self, client):
        spec = self._mk(client).get_json()
        client.put(f"/api/tasks/{spec['id']}", json={"temporal_mode": "async"})
        res = client.post(f"/api/tasks/{spec['id']}/emit", json={"payload": {"name": "async"}})
        assert res.status_code == 202
        task = res.get_json()
        assert task["state"] == "pending" and task["task_spec_id"] == spec["id"]
        assert srv._drain_once() is True
        done = client.get(f"/api/queue/{task['id']}").get_json()
        assert done["state"] == "completed"
        assert done["result"]["message"] == "hello, async"

    def test_emit_with_inactive_handler_blocked(self, client):
        spec = self._mk(client).get_json()
        client.post("/api/handles/hello/status", json={"status": "inactive"})
        res = client.post(f"/api/tasks/{spec['id']}/emit")
        assert res.status_code == 409


# ── phase 2: settings ────────────────────────────────────────────────────────
class TestSettings:
    def test_get_returns_defaults_and_env(self, client):
        res = client.get("/api/settings")
        assert res.status_code == 200
        body = res.get_json()
        assert body["settings"]["default_backend"] == "auto"
        assert body["environment"]["db"].endswith("ctes")

    def test_put_updates_and_audits(self, client):
        res = client.put("/api/settings", json={
            "default_timeout_s": 120, "default_backend": "subprocess"})
        assert res.status_code == 200
        assert res.get_json()["default_timeout_s"] == 120
        audit = client.get("/api/audit?action=settings.update").get_json()
        assert audit[0]["details"]["changes"]["default_timeout_s"]["to"] == 120

    def test_put_rejects_invalid(self, client):
        assert client.put("/api/settings",
                          json={"default_backend": "quantum"}).status_code == 400
        assert client.put("/api/settings",
                          json={"default_timeout_s": "soon"}).status_code == 400
        assert client.put("/api/settings",
                          json={"run_retention": -5}).status_code == 200  # clamped
        assert client.get("/api/settings").get_json()["settings"]["run_retention"] == 0
        # Global log retention defaults to 3 days; 3 is accepted, out-of-range clamps.
        initial = client.get("/api/settings").get_json()["settings"]
        assert initial["retention_days"] == 3
        res = client.put("/api/settings", json={"retention_days": 5})
        assert res.status_code == 200
        assert res.get_json()["retention_days"] == 5
        res = client.put("/api/settings", json={"retention_days": 0})
        assert res.get_json()["retention_days"] == 1

    def test_run_retention_purges_old_logs_only(self, client):
        old = "2020-01-01T00:00:00Z"
        srv.store.put({"id": "AUD-OLD-R", "type": "audit", "ts": old,
                       "action": "old"})
        srv.store.put({"id": "TASK-OLD-DONE", "type": "task",
                       "state": "completed", "finished_at": old})
        srv.store.put({"id": "TASK-OLD-PENDING", "type": "task",
                       "state": "pending", "finished_at": old})
        srv.store.put({"id": "TASK-OLD-RUNNING", "type": "task",
                       "state": "running", "finished_at": old})
        srv.store.put({"id": "RUN-OLD", "type": "run", "status": "completed",
                       "started_at": old})
        srv.store.put({"id": "HANDLE-OLD", "type": "handle",
                       "status": "active", "created_at": old})
        srv.store.put({"id": "SYSLOCK-KEEP", "type": "lease", "owner": "x"})
        counts = srv.run_retention()
        assert srv.store.get("AUD-OLD-R") is None
        assert srv.store.get("TASK-OLD-DONE") is None
        assert srv.store.get("RUN-OLD") is None
        assert srv.store.get("TASK-OLD-PENDING") is not None
        assert srv.store.get("TASK-OLD-RUNNING") is not None
        assert srv.store.get("HANDLE-OLD") is not None
        assert srv.store.get("SYSLOCK-KEEP") is not None
        assert srv.store.get("settings") is not None
        assert counts["audit"] >= 1 and counts["tasks"] >= 1 and counts["runs"] >= 1

    def test_store_bulk_get_and_purge(self, client):
        docs = [{"id": f"STORE-{i}", "type": "meta", "n": i} for i in range(3)]
        assert srv.store.bulk_put(docs) == 3
        assert srv.store.bulk_put([{"id": "STORE-1", "type": "meta", "n": 9}]) == 1
        got = srv.store.get_many([d["id"] for d in docs])
        assert set(got) == {"STORE-0", "STORE-1", "STORE-2"}
        assert got["STORE-1"]["n"] == 9
        assert srv.store.get_many(["missing-id"]) == {}
        assert srv.store.find_ids({"type": "meta", "n": 9}) == ["STORE-1"]
        assert srv.store.purge_many(["STORE-0", "STORE-1"]) == 2
        assert srv.store.get("STORE-0") is None
        assert srv.store.get("STORE-1") is None
        assert srv.store.get("STORE-2") is not None
        assert srv.store.ids_range("STORE-0", "STORE-9", descending=True,
                                   limit=1) == ["STORE-2"]

    def test_run_retention_prunes(self, client):
        client.put("/api/settings", json={"run_retention": 3})
        for i in range(5):
            client.post("/api/runs", json={"handle_id": "hello",
                                           "input": {"n": i}})
        runs = client.get("/api/runs?limit=200").get_json()
        assert len(runs) == 3
        inputs = sorted(r["input"]["n"] for r in runs)
        assert inputs == [2, 3, 4]  # newest kept
        assert len(client.get("/api/queue").get_json()) == 3


# ── phase 2: self monitoring + export ────────────────────────────────────────
class TestSelfAndExport:
    def test_self_blob(self, client):
        client.post("/api/runs", json={"handle_id": "hello", "input": {}})
        res = client.get("/api/self")
        assert res.status_code == 200
        blob = res.get_json()
        assert blob["store"]["db"].endswith("ctes")
        assert blob["register"]["active"] >= 2
        assert blob["runs"]["total"] >= 1
        assert "uptime_s" in blob
        assert "default" in blob["backends"]

    def test_export_bundle(self, client):
        client.post("/api/runs", json={"handle_id": "hello", "input": {}})
        res = client.get("/api/export")
        assert res.status_code == 200
        bundle = res.get_json()
        assert any(h["id"] == "hello" for h in bundle["handles"])
        assert len(bundle["runs"]) >= 1
        assert "settings" in bundle


# ── wos-poll worker package ─────────────────────────────────────────────────
def _run_wos_poll(monkeypatch, env, payload):
    """Run packages/wos-poll/main.py against fake source + fake ingest."""
    mod_path = os.path.join(_HERE, "packages", "wos-poll", "main.py")
    spec = importlib.util.spec_from_file_location("wos_poll_test_mod", mod_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    import types
    app_root = os.path.abspath(os.path.join(_HERE, "..", "..", "..", "..", ".."))
    wos_root = os.path.join(app_root, "app", "module")
    if wos_root not in sys.path:
        sys.path.insert(0, wos_root)
    import wos.sources as wos_sources
    from wos.sources import http_util
    from wos.sources.base import Observation

    class FakeSource:
        def poll(self, query, since_ms):
            return [Observation(
                source="fake", source_type="post", native_id="1",
                native_url="https://example.test/1",
                observed_at_ms=1750000000123, author="a", title="t")]

    monkeypatch.setattr(wos_sources, "SOURCE_REGISTRY", {"fake": FakeSource()})
    for key in ("WOS_BASE_URL", "WOS_SELF_URL", "AUTOREGIA_PORT"):
        monkeypatch.delenv(key, raising=False)
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    # Never let _setup() load the repo's real .env during unit tests.
    monkeypatch.setitem(sys.modules, "dotenv", types.SimpleNamespace(
        load_dotenv=lambda *a, **k: False))

    calls = []

    def fake_post(url, body=None, headers=None, timeout=None):
        calls.append((url, body))
        return {"written": 1, "rejected": 0}

    monkeypatch.setattr(http_util, "post_json", fake_post)
    result = mod.run({"source_id": "fake-1", "source": "fake", "query": "q",
                      **payload})
    return calls, result


def test_wos_poll_ingest_uses_explicit_base(monkeypatch):
    calls, result = _run_wos_poll(monkeypatch, {
        "WOS_BASE_URL": "http://autoregia:8080/wos",
        "WOS_SELF_URL": "http://ignored.example/wos",
        "AUTOREGIA_PORT": "9999",
    }, {})
    assert calls and calls[0][0] == "http://autoregia:8080/wos/api/ingest"
    assert result["written"] == 1 and result["fetched"] == 1


def test_wos_poll_payload_base_wins(monkeypatch):
    calls, _ = _run_wos_poll(monkeypatch, {
        "WOS_BASE_URL": "http://ignored.example/wos",
    }, {"wos_base_url": "http://payload.example/wos/"})
    assert calls and calls[0][0] == "http://payload.example/wos/api/ingest"


def test_wos_poll_falls_back_to_self_url(monkeypatch):
    calls, _ = _run_wos_poll(monkeypatch, {
        "WOS_SELF_URL": "http://autoregia:8080/wos/",
    }, {})
    assert calls and calls[0][0] == "http://autoregia:8080/wos/api/ingest"


def test_wos_poll_local_fallback_uses_app_port(monkeypatch):
    calls, _ = _run_wos_poll(monkeypatch, {"AUTOREGIA_PORT": "8080"}, {})
    assert calls and calls[0][0] == "http://127.0.0.1:8080/wos/api/ingest"


def test_compose_gives_worker_wos_network_env():
    app_root = os.path.abspath(os.path.join(_HERE, "..", "..", "..", "..", ".."))
    text = open(os.path.join(app_root, "ops", "cluster", "compose.yml"),
                encoding="utf-8").read()
    worker = text.split("  ctes-worker:", 1)[1].split("\n  # Heavy profile", 1)[0]
    for key in ("WOS_BASE_URL", "WOS_SELF_URL", "WOS_NITTER_INSTANCES",
                "WOS_REDLIB_INSTANCES", "WOS_REDLIB_URL"):
        assert f"{key}:" in worker, key
    app_block = text.split("  autoregia:", 1)[1].split("\n  ctes-worker:", 1)[0]
    assert "WOS_BASE_URL:" in app_block
