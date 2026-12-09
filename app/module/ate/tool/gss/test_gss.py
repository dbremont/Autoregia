"""Tests for GSS — General Scratchpad System.

Requires a running CouchDB on localhost:5984 (the project default). Uses an
isolated ``gss_test_`` DB prefix — dropped at import for a clean slate.

Covers the singleton contract, body updates, and the share-link lifecycle:
create (view / edit), list, revoke, public read/write, view-only 403, and
invalid-token 404.
"""
import os

os.environ["COUCHDB_DB_PREFIX"] = "gss_test_"
os.environ.setdefault("COUCHDB_URL", "http://localhost:5984")
os.environ.setdefault("COUCHDB_USER", "admin")
os.environ.setdefault("COUCHDB_PASSWORD", "admin")

import couchdb  # noqa: E402

_srv = couchdb.Server(os.environ["COUCHDB_URL"])
_srv.resource.credentials = (os.environ["COUCHDB_USER"], os.environ["COUCHDB_PASSWORD"])
try:
    if "gss_test_gss" in _srv:
        _srv.delete("gss_test_gss")
    _couch_ok = True
except Exception:  # pragma: no cover - CouchDB unreachable
    _couch_ok = False

import pytest  # noqa: E402

if not _couch_ok:  # pragma: no cover
    pytest.skip("CouchDB not reachable on localhost:5984", allow_module_level=True)

import importlib.util  # noqa: E402
import sys  # noqa: E402

_HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("gss_server", os.path.join(_HERE, "server.py"))
srv = importlib.util.module_from_spec(_spec)
sys.modules["gss_server"] = srv
_spec.loader.exec_module(srv)

import pytest  # noqa: E402,F811

DOC_ID = srv.DOC_ID


@pytest.fixture()
def client():
    srv.app.config.update(TESTING=True)
    with srv.app.test_client() as c:
        yield c


def _reset():
    doc = srv.store.get(DOC_ID)
    if doc:
        srv.store.put({"id": DOC_ID, "body": "", "shares": [],
                       "created_at": doc.get("created_at"),
                       "updated_at": doc.get("updated_at")})


# ── Singleton ──────────────────────────────────────────────────────────────
def test_get_creates_singleton(client):
    _reset()
    r = client.get("/api/scratch")
    assert r.status_code == 200
    d = r.get_json()
    assert d["id"] == DOC_ID
    assert d["body"] == ""
    assert d["shares"] == []


def test_put_updates_body_and_timestamp(client):
    _reset()
    r = client.put("/api/scratch", json={"body": "# Hello\n\n$A=\\pi r^2$"})
    assert r.status_code == 200
    d = r.get_json()
    assert d["body"] == "# Hello\n\n$A=\\pi r^2$"
    assert d["updated_at"]
    assert client.get("/api/scratch").get_json()["body"] == d["body"]


def test_body_is_a_singleton_not_a_collection(client):
    _reset()
    client.put("/api/scratch", json={"body": "one"})
    client.put("/api/scratch", json={"body": "two"})
    docs = [d for d in srv.store.all() if d.get("id") == DOC_ID]
    assert len(docs) == 1
    assert client.get("/api/scratch").get_json()["body"] == "two"


# ── Share links ────────────────────────────────────────────────────────────
def test_share_create_list_revoke(client):
    _reset()
    client.put("/api/scratch", json={"body": "shared body"})

    r = client.post("/api/scratch/share", json={"permission": "view"})
    assert r.status_code == 201
    grant = r.get_json()
    assert grant["permission"] == "view"
    assert grant["url"].endswith("/share/" + grant["token"])

    shares = client.get("/api/scratch/shares").get_json()
    assert [s["token"] for s in shares] == [grant["token"]]

    assert client.delete("/api/scratch/share/" + grant["token"]).status_code == 200
    assert client.get("/api/scratch/shares").get_json() == []


def test_share_permission_validated(client):
    assert client.post("/api/scratch/share", json={"permission": "admin"}).status_code == 400


def test_shared_read_and_edit(client):
    _reset()
    client.put("/api/scratch", json={"body": "before"})
    edit = client.post("/api/scratch/share", json={"permission": "edit"}).get_json()

    r = client.get("/api/scratch/shared/" + edit["token"])
    assert r.status_code == 200
    assert r.get_json()["body"] == "before"

    r = client.put("/api/scratch/shared/" + edit["token"], json={"body": "after"})
    assert r.status_code == 200
    assert client.get("/api/scratch").get_json()["body"] == "after"


def test_view_link_is_read_only(client):
    _reset()
    client.put("/api/scratch", json={"body": "frozen"})
    view = client.post("/api/scratch/share", json={"permission": "view"}).get_json()

    assert client.get("/api/scratch/shared/" + view["token"]).status_code == 200
    r = client.put("/api/scratch/shared/" + view["token"], json={"body": "hacked"})
    assert r.status_code == 403
    assert client.get("/api/scratch").get_json()["body"] == "frozen"


def test_unknown_or_revoked_token_is_404(client):
    _reset()
    assert client.get("/api/scratch/shared/nope").status_code == 404
    assert client.put("/api/scratch/shared/nope", json={"body": "x"}).status_code == 404

    grant = client.post("/api/scratch/share", json={"permission": "edit"}).get_json()
    client.delete("/api/scratch/share/" + grant["token"])
    assert client.get("/api/scratch/shared/" + grant["token"]).status_code == 404


def test_share_page_served(client):
    assert client.get("/share/anything").status_code == 200


def test_static_plate_served(client):
    r = client.get("/")
    assert r.status_code == 200
    assert b"General" in r.data
