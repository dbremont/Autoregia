"""AOOS action document-link tests.

Requires CouchDB on localhost:5984. Uses an isolated ``aoos_test_`` DB prefix.
"""
import os

os.environ["COUCHDB_DB_PREFIX"] = "aoos_test_"
os.environ.setdefault("COUCHDB_URL", "http://localhost:5984")
os.environ.setdefault("COUCHDB_USER", "admin")
os.environ.setdefault("COUCHDB_PASSWORD", "admin")

import couchdb  # noqa: E402

_srv = couchdb.Server(os.environ["COUCHDB_URL"])
_srv.resource.credentials = (os.environ["COUCHDB_USER"], os.environ["COUCHDB_PASSWORD"])
try:
    if "aoos_test_aoos" in _srv:
        _srv.delete("aoos_test_aoos")
    _couch_ok = True
except Exception:  # pragma: no cover - CouchDB unreachable
    _couch_ok = False

import pytest  # noqa: E402

if not _couch_ok:  # pragma: no cover
    pytest.skip("CouchDB not reachable on localhost:5984", allow_module_level=True)

import importlib.util  # noqa: E402
import sys  # noqa: E402

_HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("aoos_docs_server", os.path.join(_HERE, "server.py"))
srv = importlib.util.module_from_spec(_spec)
sys.modules["aoos_docs_server"] = srv
_spec.loader.exec_module(srv)


@pytest.fixture()
def client():
    for doc in srv.store.all():
        if str(doc.get("id", "")) in ("ACT-TEST-DOCS", "ACT-TEST-NODOCS"):
            srv.store.delete(doc["id"])
    srv.app.config.update(TESTING=True)
    with srv.app.test_client() as c:
        yield c


def test_action_document_ids_create_and_update(client):
    created = client.post("/api/actions", json={
        "id": "ACT-TEST-DOCS",
        "title": "Write the brief",
        "kind": "Task",
        "document_ids": ["DOC-ONE", "DOC-ONE", " DOC-TWO ", ""],
    })
    assert created.status_code == 201
    action = created.get_json()
    assert action["document_ids"] == ["DOC-ONE", "DOC-TWO"]

    linked = client.put("/api/actions/ACT-TEST-DOCS", json={
        "document_ids": ["DOC-THREE"],
    }).get_json()
    assert linked["document_ids"] == ["DOC-THREE"]
    assert linked["title"] == "Write the brief"

    removed = client.put("/api/actions/ACT-TEST-DOCS", json={"document_ids": []}).get_json()
    assert removed["document_ids"] == []


def test_action_document_ids_default_empty(client):
    created = client.post("/api/actions", json={
        "id": "ACT-TEST-NODOCS",
        "title": "No documents",
        "kind": "Task",
    }).get_json()
    assert created["document_ids"] == []
