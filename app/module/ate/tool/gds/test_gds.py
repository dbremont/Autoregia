"""Tests for GDS — General Document System.

Requires a running CouchDB on localhost:5984 (the project default). Uses an
isolated ``gds_test_`` DB prefix — dropped at import for a clean slate.
"""
import os

os.environ["COUCHDB_DB_PREFIX"] = "gds_test_"
os.environ.setdefault("COUCHDB_URL", "http://localhost:5984")
os.environ.setdefault("COUCHDB_USER", "admin")
os.environ.setdefault("COUCHDB_PASSWORD", "admin")

import couchdb  # noqa: E402

_srv = couchdb.Server(os.environ["COUCHDB_URL"])
_srv.resource.credentials = (os.environ["COUCHDB_USER"], os.environ["COUCHDB_PASSWORD"])
try:
    if "gds_test_gds" in _srv:
        _srv.delete("gds_test_gds")
    _couch_ok = True
except Exception:  # pragma: no cover - CouchDB unreachable
    _couch_ok = False

import pytest  # noqa: E402

if not _couch_ok:  # pragma: no cover
    pytest.skip("CouchDB not reachable on localhost:5984", allow_module_level=True)

import importlib.util  # noqa: E402
import sys  # noqa: E402

_HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("gds_server", os.path.join(_HERE, "server.py"))
srv = importlib.util.module_from_spec(_spec)
sys.modules["gds_server"] = srv
_spec.loader.exec_module(srv)


@pytest.fixture()
def client():
    srv.app.config.update(TESTING=True)
    with srv.app.test_client() as c:
        yield c


def _reset():
    for doc in srv.store.all():
        doc_id = str(doc.get("id", ""))
        if doc_id.startswith(srv.DOC_PREFIX):
            srv.store.delete(doc_id)


def _create(client, title="Untitled", body=""):
    r = client.post("/api/gds/documents", json={"title": title, "body": body})
    assert r.status_code == 201
    return r.get_json()


def test_list_starts_empty(client):
    _reset()
    r = client.get("/api/gds/documents")
    assert r.status_code == 200
    assert r.get_json()["documents"] == []


def test_create_and_derive_title_from_heading(client):
    _reset()
    doc = _create(client, title="", body="# Brief\n\nSome text")
    assert doc["id"].startswith("DOC-")
    assert doc["title"] == "Brief"
    assert doc["body"] == "# Brief\n\nSome text"


def test_create_get_update_delete(client):
    _reset()
    doc = _create(client, title="Fresh", body="hello")
    doc_id = doc["id"]

    got = client.get("/api/gds/documents/" + doc_id)
    assert got.status_code == 200
    assert got.get_json()["body"] == "hello"

    r = client.put("/api/gds/documents/" + doc_id, json={"body": "changed", "title": "Renamed"})
    assert r.status_code == 200
    updated = r.get_json()
    assert updated["title"] == "Renamed"
    assert updated["body"] == "changed"

    listed = client.get("/api/gds/documents").get_json()["documents"]
    assert len(listed) == 1
    assert listed[0]["id"] == doc_id
    assert listed[0]["words"] == 1

    assert client.delete("/api/gds/documents/" + doc_id).status_code == 200
    assert client.get("/api/gds/documents/" + doc_id).status_code == 404
    assert client.get("/api/gds/documents").get_json()["documents"] == []


def test_body_update_derives_untitled(client):
    _reset()
    doc = _create(client, title="Untitled", body="")
    updated = client.put("/api/gds/documents/" + doc["id"], json={"body": "# Derived\n"}).get_json()
    assert updated["title"] == "Derived"


def test_unknown_and_invalid_input(client):
    _reset()
    assert client.get("/api/gds/documents/DOC-NOPE").status_code == 404
    assert client.get("/api/gds/documents/NOT-DOC").status_code == 404
    assert client.delete("/api/gds/documents/DOC-NOPE").status_code == 404
    assert client.put("/api/gds/documents/DOC-NOPE", json={"body": "x"}).status_code == 404
    bad = client.post("/api/gds/documents", json={"body": 42})
    assert bad.status_code == 400
    bad_title = client.put("/api/gds/documents/DOC-NOPE", json={"title": 42})
    assert bad_title.status_code in (400, 404)


def test_list_sorts_by_updated(client):
    _reset()
    first = _create(client, title="First", body="one")
    second = _create(client, title="Second", body="two")
    listed = client.get("/api/gds/documents").get_json()["documents"]
    assert [d["id"] for d in listed] == [second["id"], first["id"]]
    client.put("/api/gds/documents/" + first["id"], json={"body": "one changed"})
    listed = client.get("/api/gds/documents").get_json()["documents"]
    assert listed[0]["id"] == first["id"]


def test_static_plate_served(client):
    r = client.get("/")
    assert r.status_code == 200
    assert b"General Document System" in r.data
    assert b"/ui/css/tokens.css" in r.data
