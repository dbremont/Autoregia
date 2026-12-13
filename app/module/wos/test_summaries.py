"""Tests for the summaries API — the human-in-the-loop reading of a window.

Run after ``test_wos.py`` (the Makefile order): that suite drops the shared
``wos_test_`` database at import, and this one rides on the store it recreates.

The Summary view exports a window's observations as JSON with a prompt; the
model's answer is pasted back and stored here. Requires CouchDB on
localhost:5984 with the ``wos_test_`` prefix, like the other suites.
"""
import os

os.environ["COUCHDB_DB_PREFIX"] = "wos_test_"
os.environ.setdefault("COUCHDB_URL", "http://localhost:5984")
os.environ.setdefault("COUCHDB_USER", "admin")
os.environ.setdefault("COUCHDB_PASSWORD", "admin")

import couchdb  # noqa: E402

try:
    _srv = couchdb.Server(os.environ["COUCHDB_URL"])
    _srv.resource.credentials = (os.environ["COUCHDB_USER"], os.environ["COUCHDB_PASSWORD"])
    _srv.version  # reachable?
    _couch_ok = True
except Exception:  # pragma: no cover
    _couch_ok = False

import pytest  # noqa: E402

if not _couch_ok:
    pytest.skip("CouchDB not reachable on localhost:5984", allow_module_level=True)

import sys  # noqa: E402

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import wos.server as srv  # noqa: E402


@pytest.fixture
def client():
    # Only the summaries document is cleared: other suites share this test DB.
    try:
        srv.store.delete("SUMMARIES")
    except Exception:
        pass
    srv.app.config["TESTING"] = True
    with srv.app.test_client() as c:
        yield c


def test_summaries_start_empty(client):
    r = client.get("/api/summaries")
    assert r.status_code == 200
    assert r.get_json() == {"entries": [], "total": 0}


def test_summary_roundtrip(client):
    body = {"window_hours": 168, "from_ms": 1000, "to_ms": 2000,
            "count": 12, "text": "## The week\n- something happened"}
    r = client.post("/api/summaries", json=body)
    assert r.status_code == 201
    entry = r.get_json()
    assert entry["id"].startswith("SUMMARY-")
    assert entry["text"] == body["text"]
    assert entry["window_hours"] == 168

    r = client.get("/api/summaries")
    j = r.get_json()
    assert j["total"] == 1
    assert j["entries"][0]["id"] == entry["id"]


def test_summary_requires_text(client):
    assert client.post("/api/summaries", json={"text": "  "}).status_code == 400
    assert client.post("/api/summaries", json={}).status_code == 400


def test_summary_rejects_oversized_text(client):
    r = client.post("/api/summaries", json={"text": "x" * 200_001})
    assert r.status_code == 400


def test_summaries_are_newest_first(client):
    for i in range(3):
        client.post("/api/summaries", json={"text": f"reading {i}", "count": i})
    j = client.get("/api/summaries").get_json()
    texts = [e["text"] for e in j["entries"]]
    assert texts == ["reading 2", "reading 1", "reading 0"]


def test_summary_delete(client):
    entry = client.post("/api/summaries", json={"text": "gone soon"}).get_json()
    r = client.delete(f"/api/summaries/{entry['id']}")
    assert r.status_code == 200
    assert client.get("/api/summaries").get_json()["total"] == 0
    assert client.delete(f"/api/summaries/{entry['id']}").status_code == 404


def test_summary_cap_keeps_the_archive_bounded(client):
    for i in range(55):
        r = client.post("/api/summaries", json={"text": f"reading {i}"})
        assert r.status_code == 201
    j = client.get("/api/summaries").get_json()
    assert j["total"] <= 50
