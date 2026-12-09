"""Tests for GSS — General Scratchpad System.

Requires a running CouchDB on localhost:5984 (the project default). Uses an
isolated ``gss_test_`` DB prefix — dropped at import for a clean slate.

Covers the document list (list/create/get/update/delete), title derivation,
per-document share links (create/list/revoke, public read/edit, view-only
403, revoked 404), the legacy singleton aliases, the migration of the old
``GSS-SCRATCHPAD`` document, and the static plates.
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


@pytest.fixture()
def client():
    srv.app.config.update(TESTING=True)
    with srv.app.test_client() as c:
        yield c


def _reset():
    for doc in srv.store.all():
        if str(doc.get("id", "")).startswith(srv.PAD_PREFIX):
            srv.store.delete(doc["id"])
    srv._default_pad()


def _create(client, title="Untitled", body=""):
    r = client.post("/api/pads", json={"title": title, "body": body})
    assert r.status_code == 201
    return r.get_json()


# ── Document list ──────────────────────────────────────────────────────────
def test_list_has_a_default_pad(client):
    _reset()
    r = client.get("/api/pads")
    assert r.status_code == 200
    pads = r.get_json()["pads"]
    assert len(pads) == 1
    assert pads[0]["id"] == srv.FIRST_ID
    assert pads[0]["title"] == "Scratchpad"


def test_create_get_update_delete(client):
    _reset()
    doc = _create(client, title="Fresh", body="hello")
    assert doc["id"].startswith("PAD-")

    assert client.get("/api/pads/" + doc["id"]).get_json()["body"] == "hello"

    r = client.put("/api/pads/" + doc["id"], json={"body": "changed", "title": "Renamed"})
    assert r.status_code == 200
    assert r.get_json()["title"] == "Renamed"

    assert client.delete("/api/pads/" + doc["id"]).status_code == 200
    assert client.get("/api/pads/" + doc["id"]).status_code == 404


def test_title_derives_from_first_heading(client):
    _reset()
    doc = _create(client)
    assert doc["title"] == "Untitled"
    r = client.put("/api/pads/" + doc["id"], json={"body": "# A real heading\n\nbody"})
    assert r.get_json()["title"] == "A real heading"


def test_delete_last_pad_recreates_a_default(client):
    _reset()
    doc = client.get("/api/pads").get_json()["pads"][0]
    assert client.delete("/api/pads/" + doc["id"]).status_code == 200
    pads = client.get("/api/pads").get_json()["pads"]
    assert len(pads) == 1
    assert pads[0]["title"] == "Scratchpad"


def test_reorder_persists(client):
    _reset()
    a = _create(client, title="A")
    b = _create(client, title="B")
    ids = [p["id"] for p in client.get("/api/pads").get_json()["pads"]]
    assert ids == [b["id"], a["id"], srv.FIRST_ID]   # newest goes to the top

    wanted = list(reversed(ids))
    r = client.put("/api/pads/order", json={"ids": wanted})
    assert r.status_code == 200
    assert [p["id"] for p in r.get_json()["pads"]] == wanted
    assert [p["id"] for p in client.get("/api/pads").get_json()["pads"]] == wanted


def test_reorder_requires_every_pad(client):
    _reset()
    doc = _create(client)
    assert client.put("/api/pads/order", json={"ids": [doc["id"]]}).status_code == 400
    assert client.put("/api/pads/order", json={"ids": "nope"}).status_code == 400


def test_autosave_does_not_reorder(client):
    _reset()
    a = _create(client, title="A")
    b = _create(client, title="B")
    before = [p["id"] for p in client.get("/api/pads").get_json()["pads"]]
    client.put("/api/pads/" + b["id"], json={"body": "edited now"})
    after = [p["id"] for p in client.get("/api/pads").get_json()["pads"]]
    assert before == after


def test_unknown_pad_is_404(client):
    _reset()
    assert client.get("/api/pads/PAD-NOPE").status_code == 404
    assert client.put("/api/pads/PAD-NOPE", json={"body": "x"}).status_code == 404
    assert client.delete("/api/pads/PAD-NOPE").status_code == 404


# ── Shares, scoped per document ────────────────────────────────────────────
def test_share_create_list_revoke(client):
    _reset()
    doc = _create(client, title="Shared", body="shared body")

    r = client.post("/api/pads/" + doc["id"] + "/share", json={"permission": "view"})
    assert r.status_code == 201
    grant = r.get_json()
    assert grant["permission"] == "view"
    assert grant["url"].endswith("/share/" + grant["token"])

    shares = client.get("/api/pads/" + doc["id"] + "/shares").get_json()
    assert [s["token"] for s in shares] == [grant["token"]]

    assert client.delete("/api/pads/" + doc["id"] + "/share/" + grant["token"]).status_code == 200
    assert client.get("/api/pads/" + doc["id"] + "/shares").get_json() == []


def test_shares_are_scoped_to_one_document(client):
    _reset()
    a = _create(client, title="A", body="page a")
    b = _create(client, title="B", body="page b")
    grant = client.post("/api/pads/" + a["id"] + "/share", json={"permission": "edit"}).get_json()

    assert client.get("/api/pads/" + b["id"] + "/shares").get_json() == []
    public = client.get("/api/shared/" + grant["token"]).get_json()
    assert public["body"] == "page a"
    assert public["title"] == "A"


def test_shared_read_and_edit(client):
    _reset()
    doc = _create(client, body="before")
    edit = client.post("/api/pads/" + doc["id"] + "/share", json={"permission": "edit"}).get_json()

    r = client.get("/api/shared/" + edit["token"])
    assert r.status_code == 200
    assert r.get_json()["body"] == "before"

    r = client.put("/api/shared/" + edit["token"], json={"body": "after"})
    assert r.status_code == 200
    assert client.get("/api/pads/" + doc["id"]).get_json()["body"] == "after"


def test_view_link_is_read_only(client):
    _reset()
    doc = _create(client, body="frozen")
    view = client.post("/api/pads/" + doc["id"] + "/share", json={"permission": "view"}).get_json()

    assert client.get("/api/shared/" + view["token"]).status_code == 200
    assert client.put("/api/shared/" + view["token"], json={"body": "hacked"}).status_code == 403
    assert client.get("/api/pads/" + doc["id"]).get_json()["body"] == "frozen"


def test_unknown_or_revoked_token_is_404(client):
    _reset()
    assert client.get("/api/shared/nope").status_code == 404
    assert client.put("/api/shared/nope", json={"body": "x"}).status_code == 404

    doc = _create(client)
    grant = client.post("/api/pads/" + doc["id"] + "/share", json={"permission": "edit"}).get_json()
    client.delete("/api/pads/" + doc["id"] + "/share/" + grant["token"])
    assert client.get("/api/shared/" + grant["token"]).status_code == 404


# ── Legacy singleton ───────────────────────────────────────────────────────
def test_legacy_scratch_alias_round_trips(client):
    _reset()
    r = client.put("/api/scratch", json={"body": "legacy write"})
    assert r.status_code == 200
    assert client.get("/api/scratch").get_json()["body"] == "legacy write"

    doc = r.get_json()
    grant = client.post("/api/pads/" + doc["id"] + "/share", json={"permission": "view"}).get_json()
    assert client.get("/api/scratch/shared/" + grant["token"]).status_code == 200


def test_legacy_singleton_is_migrated():
    _reset()
    srv.store.delete(srv.FIRST_ID)
    srv.store.put({"id": srv.LEGACY_ID, "body": "old body", "shares": [],
                   "created_at": "2026-01-01T00:00:00Z",
                   "updated_at": "2026-01-02T00:00:00Z"})
    srv._bootstrap()
    migrated = srv.store.get(srv.FIRST_ID)
    assert migrated["body"] == "old body"
    assert migrated["title"] == "Scratchpad"
    assert srv.store.get(srv.LEGACY_ID) is None
    _reset()


# ── Static plates ──────────────────────────────────────────────────────────
def test_share_page_served(client):
    assert client.get("/share/anything").status_code == 200


def test_static_plate_served(client):
    r = client.get("/")
    assert r.status_code == 200
    assert b"General" in r.data


def test_docs_page_served(client):
    r = client.get("/docs.html")
    assert r.status_code == 200
    assert b"Reordering" in r.data
