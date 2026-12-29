"""Tests for GSS — General Scratchpad System.

Requires a running CouchDB on localhost:5984 (the project default). Uses an
isolated ``gss_test_`` DB prefix — dropped at import for a clean slate.

Covers the document list (list/create/get/update/delete), title derivation,
manual named checkpoints (save/list/get/delete/restore, cascade delete),
per-document share links (create/list/revoke, public read/edit, view-only
403, revoked 404), the legacy singleton aliases, the migration of the old
``GSS-SCRATCHPAD`` document, and the static plates.
"""
import base64
import json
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
    srv._ROOMS.clear()
    srv._PRESENCE.clear()
    for doc in srv.store.all():
        doc_id = str(doc.get("id", ""))
        if (doc_id.startswith(srv.PAD_PREFIX) or doc_id.startswith(srv.OP_PREFIX)
                or doc_id.startswith(srv.CHECKPOINT_PREFIX)):
            srv.store.delete(doc_id)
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


# ── Manual named checkpoints ───────────────────────────────────────────────
def test_checkpoints_are_manual_named_and_persisted(client):
    _reset()
    doc = _create(client, title="Draft", body="first body")

    # Editing never creates a checkpoint — only an explicit named save does.
    client.put("/api/pads/" + doc["id"], json={"body": "second body", "title": "Draft 2"})
    assert client.get("/api/gss/notes/" + doc["id"] + "/checkpoints").get_json()["checkpoints"] == []

    r = client.post("/api/gss/notes/" + doc["id"] + "/checkpoints",
                    json={"name": "  before rewrite  "})
    assert r.status_code == 201
    cp = r.get_json()
    assert cp["id"] == srv.CHECKPOINT_PREFIX + doc["id"] + "-000001"
    assert cp["pad_id"] == doc["id"] and cp["seq"] == 1
    assert cp["name"] == "before rewrite"
    assert cp["title"] == "Draft 2" and cp["body"] == "second body"
    assert cp["words"] == 2 and cp["created_at"]

    stored = srv.store.get(cp["id"])
    assert stored["name"] == "before rewrite" and stored["body"] == "second body"
    assert stored["id"].startswith(srv.CHECKPOINT_PREFIX)
    assert "crdt_state" not in stored

    client.put("/api/pads/" + doc["id"], json={"body": "third body", "title": "Draft 3"})
    r = client.post("/api/gss/notes/" + doc["id"] + "/checkpoints",
                    json={"name": "after rewrite"})
    assert r.status_code == 201 and r.get_json()["seq"] == 2

    listed = client.get("/api/gss/notes/" + doc["id"] + "/checkpoints").get_json()["checkpoints"]
    assert [c["seq"] for c in listed] == [2, 1]
    assert all("body" not in c for c in listed)
    full = client.get("/api/gss/notes/" + doc["id"] + "/checkpoints/1").get_json()
    assert full["body"] == "second body" and full["name"] == "before rewrite"

    # The checkpoint survives a room/process reset and later note edits.
    srv._ROOMS.clear()
    client.put("/api/pads/" + doc["id"], json={"body": "fourth body"})
    assert client.get("/api/gss/notes/" + doc["id"] + "/checkpoints/1").get_json()["body"] == "second body"

    # Deleting a checkpoint removes only that side document.
    assert client.delete("/api/gss/notes/" + doc["id"] + "/checkpoints/1").status_code == 200
    assert client.get("/api/gss/notes/" + doc["id"] + "/checkpoints/1").status_code == 404
    assert [c["seq"] for c in client.get(
        "/api/gss/notes/" + doc["id"] + "/checkpoints").get_json()["checkpoints"]] == [2]
    assert client.get("/api/pads/" + doc["id"]).get_json()["body"] == "fourth body"


def test_checkpoint_name_and_lookup_validation(client):
    _reset()
    doc = _create(client, body="x")
    for payload in ({}, {"name": ""}, {"name": "   "}, {"name": None}):
        assert client.post("/api/gss/notes/" + doc["id"] + "/checkpoints",
                           json=payload).status_code == 400
    assert client.post("/api/gss/notes/PAD-NOPE/checkpoints",
                       json={"name": "x"}).status_code == 404
    assert client.get("/api/gss/notes/PAD-NOPE/checkpoints").status_code == 404
    assert client.get("/api/gss/notes/" + doc["id"] + "/checkpoints/99").status_code == 404
    assert client.delete("/api/gss/notes/" + doc["id"] + "/checkpoints/99").status_code == 404
    assert client.post("/api/gss/notes/" + doc["id"] + "/checkpoints/99/restore").status_code == 404
    # Scope checkpoints to their own note.
    other = _create(client, title="Other", body="other body")
    cp = client.post("/api/gss/notes/" + doc["id"] + "/checkpoints",
                     json={"name": "only mine"}).get_json()
    assert client.get("/api/gss/notes/" + other["id"] + "/checkpoints/" + str(cp["seq"])).status_code == 404


def test_checkpoint_restore_is_persisted_and_does_not_create_versions(client):
    _reset()
    doc = _create(client, title="Original", body="alpha\nbeta\n")
    cp = client.post("/api/gss/notes/" + doc["id"] + "/checkpoints",
                     json={"name": "known good"}).get_json()

    client.put("/api/pads/" + doc["id"], json={"body": "broken", "title": "Broken"})
    r = client.post("/api/gss/notes/" + doc["id"] + "/checkpoints/1/restore")
    assert r.status_code == 200
    restored = r.get_json()
    assert restored["title"] == "Original" and restored["body"] == "alpha\nbeta\n"

    # Persisted in CouchDB and in the live room, so later live edits build on it.
    assert srv.store.get(doc["id"])["body"] == "alpha\nbeta\n"
    with srv._LOCK:
        assert srv._room_locked(doc["id"]).value == "alpha\nbeta\n"
    assert client.get("/api/pads/" + doc["id"]).get_json()["body"] == "alpha\nbeta\n"

    # Restoring never creates or rewrites checkpoints.
    listed = client.get("/api/gss/notes/" + doc["id"] + "/checkpoints").get_json()["checkpoints"]
    assert len(listed) == 1 and listed[0]["seq"] == cp["seq"]
    assert client.get("/api/gss/notes/" + doc["id"] + "/checkpoints/1").get_json() == cp

    # Restore works after a process restart, purely from the stored snapshot.
    srv._ROOMS.clear()
    client.put("/api/pads/" + doc["id"], json={"body": "later edit"})
    r = client.post("/api/gss/notes/" + doc["id"] + "/checkpoints/1/restore")
    assert r.status_code == 200 and r.get_json()["body"] == "alpha\nbeta\n"


def test_checkpoints_ui_is_wired():
    root = os.path.join(_HERE, "static")
    index = open(os.path.join(root, "index.html"), encoding="utf-8").read()
    gss = open(os.path.join(root, "js", "gss.js"), encoding="utf-8").read()
    css = open(os.path.join(root, "css", "gss.css"), encoding="utf-8").read()
    docs = open(os.path.join(root, "docs.html"), encoding="utf-8").read()
    assert 'id="btnCheckpoints"' in index
    assert 'js/gss.js?v=20261229a' in index
    assert 'css/gss.css?v=20261229a' in index
    assert "GSS.Checkpoints" in gss and "'/checkpoints'" in gss
    assert "/restore" in gss
    assert ".chk-modal" in css and ".chk-item" in css
    assert 'id="checkpoints"' in docs and "Manual only" in docs


def test_checkpoint_title_only_restore_and_cascade_delete(client):
    _reset()
    doc = _create(client, title="Old title", body="same body")
    client.post("/api/gss/notes/" + doc["id"] + "/checkpoints", json={"name": "titled"})
    client.put("/api/pads/" + doc["id"], json={"title": "New title"})
    r = client.post("/api/gss/notes/" + doc["id"] + "/checkpoints/1/restore")
    assert r.status_code == 200
    assert r.get_json()["title"] == "Old title"
    assert r.get_json()["body"] == "same body"
    assert srv.store.get(doc["id"])["title"] == "Old title"

    cp_id = srv._checkpoint_id(doc["id"], 1)
    assert srv.store.get(cp_id) is not None
    assert client.delete("/api/gss/notes/" + doc["id"]).status_code == 200
    assert srv.store.get(cp_id) is None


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


# ── Canonical /api/gss namespace + live CRDT sync ──────────────────────────
def _b64e(data):
    return base64.b64encode(bytes(data)).decode("ascii")


def _b64d(text):
    return base64.b64decode(text)


class _SSE:
    """Minimal reader for a streaming Flask test-client SSE response."""

    def __init__(self, resp):
        self.resp = resp
        self.it = iter(resp.response)
        self.buf = ""

    def next_event(self):
        while True:
            while "\n\n" in self.buf:
                block, self.buf = self.buf.split("\n\n", 1)
                event, data = None, []
                for line in block.splitlines():
                    if line.startswith("event: "):
                        event = line[len("event: "):].strip()
                    elif line.startswith("data: "):
                        data.append(line[len("data: "):])
                if event:
                    return event, json.loads("\n".join(data) or "{}")
            try:
                chunk = next(self.it)
            except StopIteration:
                raise AssertionError("SSE stream ended early")
            self.buf += chunk.decode() if isinstance(chunk, bytes) else chunk

    def close(self):
        self.resp.close()


def _open_pad_stream(client, pad_id):
    resp = client.get("/api/gss/notes/" + pad_id + "/events", buffered=False)
    assert resp.status_code == 200
    assert resp.mimetype == "text/event-stream"
    stream = _SSE(resp)
    event, data = stream.next_event()
    assert event == "sync"
    return stream, data


def _next_named(stream, name):
    """Read until the named SSE event; pad-list ``pads`` events share the stream."""
    while True:
        event, data = stream.next_event()
        if event == name:
            return data


def _client_doc(state_b64):
    from pycrdt import Doc, Text
    doc = Doc()
    doc.apply_update(_b64d(state_b64))
    return doc, doc.get("body", type=Text)


def test_gss_namespace_and_legacy_aliases(client):
    _reset()
    r = client.post("/api/gss/notes", json={"title": "Live", "body": "one"})
    assert r.status_code == 201
    doc = r.get_json()
    assert doc["id"].startswith(srv.PAD_PREFIX)

    assert client.get("/api/gss/notes").get_json()["pads"][0]["title"] == "Live"
    assert client.get("/api/pads/" + doc["id"]).get_json()["body"] == "one"
    assert client.get("/api/gss/notes/" + doc["id"]).get_json()["id"] == doc["id"]


def test_ops_merge_concurrently_and_broadcast(client):
    _reset()
    doc = _create(client, title="Collab", body="hello")
    stream, sync = _open_pad_stream(client, doc["id"])
    try:
        a, ta = _client_doc(sync["state"])
        b, tb = _client_doc(sync["state"])
        sa, sb = a.get_state(), b.get_state()
        with a.transaction():
            ta.insert(len(str(ta)), " world")
        with b.transaction():
            tb.insert(0, "Oh, ")
        up_a = _b64e(a.get_update(sa))
        up_b = _b64e(b.get_update(sb))

        other = srv.app.test_client()
        assert other.post("/api/gss/notes/" + doc["id"] + "/ops",
                          json={"update": up_a}).status_code == 200
        data = _next_named(stream, "update")
        assert data["update"] == up_a
        assert other.post("/api/gss/notes/" + doc["id"] + "/ops",
                          json={"update": up_b}).status_code == 200
        data = _next_named(stream, "update")
        assert data["update"] == up_b

        body = other.get("/api/gss/notes/" + doc["id"]).get_json()["body"]
        assert body == "Oh, hello world"
    finally:
        stream.close()


def test_ops_reject_garbage_and_404(client):
    _reset()
    doc = _create(client, body="x")
    r = client.post("/api/gss/notes/" + doc["id"] + "/ops", json={"update": "not base64!"})
    assert r.status_code == 400
    bad = client.post("/api/gss/notes/" + doc["id"] + "/ops",
                      json={"update": _b64e(b"not a yjs update")})
    assert bad.status_code == 400
    assert client.post("/api/gss/notes/PAD-NOPE/ops",
                       json={"update": _b64e(b"x")}).status_code == 404


def test_legacy_put_diffs_into_crdt_with_multibyte(client):
    _reset()
    doc = _create(client, body="héllo 😀")
    r = client.put("/api/gss/notes/" + doc["id"], json={"body": "héllo 🌍!"})
    assert r.status_code == 200
    assert r.get_json()["body"] == "héllo 🌍!"
    assert client.get("/api/pads/" + doc["id"]).get_json()["body"] == "héllo 🌍!"
    with srv._LOCK:
        room = srv._room_locked(doc["id"])
        assert room.value == "héllo 🌍!"


def test_room_rebuilds_from_snapshot_and_ops(client):
    _reset()
    doc = _create(client, body="base")
    _stream, sync = _open_pad_stream(client, doc["id"])
    a, ta = _client_doc(sync["state"])
    sv = a.get_state()
    with a.transaction():
        ta.insert(len(str(ta)), "-one")
    upd = _b64e(a.get_update(sv))
    assert client.post("/api/gss/notes/" + doc["id"] + "/ops",
                       json={"update": upd}).status_code == 200

    srv._ROOMS.clear()  # simulate process restart
    with srv._LOCK:
        room = srv._room_locked(doc["id"])
        assert room.value == "base-one"
        assert room.seq == 1


def test_compaction_merges_ops_into_snapshot(client, monkeypatch):
    _reset()
    monkeypatch.setattr(srv, "COMPACT_EVERY", 2)
    doc = _create(client, body="")
    _stream, sync = _open_pad_stream(client, doc["id"])
    a, ta = _client_doc(sync["state"])
    for i in range(3):
        sv = a.get_state()
        with a.transaction():
            ta.insert(len(str(ta)), str(i))
        r = client.post("/api/gss/notes/" + doc["id"] + "/ops",
                        json={"update": _b64e(a.get_update(sv))})
        assert r.status_code == 200
    stored = srv.store.get(doc["id"])
    assert stored["body"] == "012"
    assert stored["crdt_snap_seq"] >= 2
    assert stored.get("crdt_state")
    with srv._LOCK:
        remaining = srv._ops_for(doc["id"])
        assert all(op["seq"] > stored["crdt_snap_seq"] for op in remaining)
    srv._ROOMS.clear()  # rebuild from snapshot + newer ops
    with srv._LOCK:
        assert srv._room_locked(doc["id"]).value == "012"


def test_pad_list_uses_prefix_range(client, monkeypatch):
    _reset()
    _create(client, title="Range")
    def fail():
        raise AssertionError("pad list must not scan every GSS document")
    monkeypatch.setattr(srv.store, "all", fail)
    r = client.get("/api/gss/notes")
    assert r.status_code == 200
    assert any(p["title"] == "Range" for p in r.get_json()["pads"])


def test_rest_documents_omit_crdt_snapshot(client):
    _reset()
    doc = _create(client, title="Snap", body="hello")
    assert client.put("/api/gss/notes/" + doc["id"], json={"body": "hello!"}).status_code == 200
    stored = srv.store.get(doc["id"])
    assert stored.get("crdt_state")
    payloads = [
        client.post("/api/gss/notes", json={"title": "Fresh", "body": "x"}).get_json(),
        client.get("/api/gss/notes/" + doc["id"]).get_json(),
        client.put("/api/gss/notes/" + doc["id"], json={"title": "Snap 2"}).get_json(),
        client.put("/api/pads/" + doc["id"], json={"body": "hello?"}).get_json(),
        client.get("/api/scratch").get_json(),
        client.put("/api/scratch", json={"body": "scratch!"}).get_json(),
    ]
    for payload in payloads:
        assert "crdt_state" not in payload


def test_broadcast_skips_share_channels():
    pad_q = srv.broker.subscribe("pad:one")
    global_q = srv.broker.subscribe("global")
    share_q = srv.broker.subscribe("share:token")
    try:
        srv.broker.broadcast("pads", {"reason": "updated"}, exclude_prefix="share:")
        assert pad_q.get_nowait()["event"] == "pads"
        assert global_q.get_nowait()["event"] == "pads"
        assert share_q.empty()
    finally:
        srv.broker.unsubscribe("pad:one", pad_q)
        srv.broker.unsubscribe("global", global_q)
        srv.broker.unsubscribe("share:token", share_q)


def test_share_token_live_permissions(client):
    _reset()
    doc = _create(client, title="Shared", body="start")
    view = client.post("/api/gss/notes/" + doc["id"] + "/share",
                       json={"permission": "view"}).get_json()
    edit = client.post("/api/gss/notes/" + doc["id"] + "/share",
                       json={"permission": "edit"}).get_json()

    resp = client.get("/api/gss/shared/" + view["token"] + "/events", buffered=False)
    assert resp.status_code == 200
    stream = _SSE(resp)
    try:
        event, sync = stream.next_event()
        assert event == "sync"
        assert sync["permission"] == "view"
        a, ta = _client_doc(sync["state"])
        sv = a.get_state()
        with a.transaction():
            ta.insert(len(str(ta)), "!")
        upd = _b64e(a.get_update(sv))
        assert client.post("/api/gss/shared/" + view["token"] + "/ops",
                           json={"update": upd}).status_code == 403
        assert client.post("/api/gss/shared/" + edit["token"] + "/ops",
                           json={"update": upd}).status_code == 200
        data = _next_named(stream, "update")
        assert data["update"] == upd
    finally:
        stream.close()

    assert client.get("/api/gss/shared/" + view["token"]).get_json()["body"] == "start!"
    client.delete("/api/gss/notes/" + doc["id"] + "/share/" + edit["token"])
    assert client.post("/api/gss/shared/" + edit["token"] + "/ops",
                       json={"update": upd}).status_code == 404


def test_revoked_share_stream_is_notified(client):
    _reset()
    doc = _create(client, body="x")
    grant = client.post("/api/gss/notes/" + doc["id"] + "/share",
                        json={"permission": "view"}).get_json()
    resp = client.get("/api/gss/shared/" + grant["token"] + "/events", buffered=False)
    stream = _SSE(resp)
    try:
        assert stream.next_event()[0] == "sync"
        other = srv.app.test_client()
        other.delete("/api/gss/notes/" + doc["id"] + "/share/" + grant["token"])
        _next_named(stream, "revoked")
    finally:
        stream.close()


def test_global_pads_stream_announces_changes(client):
    _reset()
    resp = client.get("/api/gss/events", buffered=False)
    stream = _SSE(resp)
    try:
        event, sync = stream.next_event()
        assert event == "sync" and "pads" in sync
        other = srv.app.test_client()
        doc = other.post("/api/gss/notes", json={"title": "New"}).get_json()
        event, data = stream.next_event()
        assert event == "pads" and data["reason"] == "created"
        other.put("/api/gss/notes/" + doc["id"], json={"title": "Renamed"})
        event, data = stream.next_event()
        assert event == "pads"
        other.delete("/api/gss/notes/" + doc["id"])
        event, data = stream.next_event()
        assert event == "pads" and data["reason"] == "deleted"
    finally:
        stream.close()


def test_events_404_for_missing_pad(client):
    _reset()
    assert client.get("/api/gss/notes/PAD-NOPE/events").status_code == 404
    assert client.get("/api/gss/shared/nope/events").status_code == 404


def test_state_snapshot_fallback_reflects_ops(client):
    _reset()
    doc = _create(client, title="Fallback", body="offline")
    r = client.get("/api/gss/notes/" + doc["id"] + "/state")
    assert r.status_code == 200
    state = r.get_json()
    assert state["pad_id"] == doc["id"]
    assert state["title"] == "Fallback"
    assert state["shares"] == []
    assert state["presences"] == []
    assert "crdt_state" not in state
    a, ta = _client_doc(state["state"])
    assert str(ta) == "offline"

    sv = a.get_state()
    with a.transaction():
        ta.insert(len(str(ta)), "!")
    upd = _b64e(a.get_update(sv))
    assert client.post("/api/gss/notes/" + doc["id"] + "/ops",
                       json={"update": upd}).status_code == 200
    polled = client.get("/api/gss/notes/" + doc["id"] + "/state").get_json()
    assert polled["seq"] == state["seq"] + 1
    _b, tb = _client_doc(polled["state"])
    assert str(tb) == "offline!"
    # Legacy pads alias returns the same snapshot.
    assert client.get("/api/pads/" + doc["id"] + "/state").get_json()["seq"] == polled["seq"]
    assert client.get("/api/gss/notes/PAD-NOPE/state").status_code == 404


def test_shared_state_snapshot_fallback_permissions(client):
    _reset()
    doc = _create(client, title="Shared state", body="base")
    view = client.post("/api/gss/notes/" + doc["id"] + "/share",
                       json={"permission": "view"}).get_json()
    edit = client.post("/api/gss/notes/" + doc["id"] + "/share",
                       json={"permission": "edit"}).get_json()

    rv = client.get("/api/gss/shared/" + view["token"] + "/state")
    assert rv.status_code == 200
    vs = rv.get_json()
    assert vs["permission"] == "view" and vs["title"] == "Shared state"
    assert vs["presences"] == []
    assert str(_client_doc(vs["state"])[1]) == "base"

    re = client.get("/api/gss/shared/" + edit["token"] + "/state")
    assert re.status_code == 200 and re.get_json()["permission"] == "edit"
    assert client.get("/api/shared/" + edit["token"] + "/state").status_code == 200

    client.delete("/api/gss/notes/" + doc["id"] + "/share/" + edit["token"])
    assert client.get("/api/gss/shared/" + edit["token"] + "/state").status_code == 404
    assert client.get("/api/gss/shared/nope/state").status_code == 404


def test_client_wires_state_fallback():
    root = os.path.join(_HERE, "static")
    live = open(os.path.join(root, "js", "live.js"), encoding="utf-8").read()
    gss = open(os.path.join(root, "js", "gss.js"), encoding="utf-8").read()
    share = open(os.path.join(root, "share.html"), encoding="utf-8").read()
    index = open(os.path.join(root, "index.html"), encoding="utf-8").read()
    assert "stateUrl" in live and "_fetchState" in live and "STATE_FALLBACK_MS" in live
    assert "api/gss/notes/' + encodeURIComponent(id) + '/state'" in gss
    assert "encodeURIComponent(TOKEN) + '/state'" in share
    assert 'js/live.js?v=20261218a' in index
    assert '/ate/tool/gss/js/live.js?v=20261218a' in share


# ── Ephemeral presence (carets/selections) ─────────────────────────────────
def test_presence_broadcasts_across_pad_and_share_channels(client):
    _reset()
    doc = _create(client, title="Presence", body="hello")
    edit = client.post("/api/gss/notes/" + doc["id"] + "/share",
                       json={"permission": "edit"}).get_json()

    pad_stream, sync = _open_pad_stream(client, doc["id"])
    assert sync["presences"] == []

    share_resp = client.get("/api/gss/shared/" + edit["token"] + "/events", buffered=False)
    assert share_resp.status_code == 200
    share_stream = _SSE(share_resp)
    event, share_sync = share_stream.next_event()
    assert event == "sync" and share_sync["presences"] == []

    anchor, head = _b64e(b"anchor"), _b64e(b"head")
    payload = {
        "session_id": "s1", "stream_id": "st1", "name": "Ada",
        "color": "#2563EB", "anchor": anchor, "head": head,
    }
    try:
        r = client.post("/api/gss/notes/" + doc["id"] + "/presence", json=payload)
        assert r.status_code == 200
        assert r.get_json() == {"ok": True, "session_id": "s1", "left": False}

        pad_event = _next_named(pad_stream, "presence")
        assert pad_event["session_id"] == "s1" and pad_event["name"] == "Ada"
        assert pad_event["color"] == "#2563EB"
        assert pad_event["anchor"] == anchor and pad_event["head"] == head
        assert not pad_event.get("leave")

        share_event = _next_named(share_stream, "presence")
        assert share_event["session_id"] == "s1"
        assert share_event["anchor"] == anchor and share_event["head"] == head

        # A new participant receives the current presence in its sync snapshot.
        later, later_sync = _open_pad_stream(client, doc["id"])
        try:
            assert [p["session_id"] for p in later_sync["presences"]] == ["s1"]
        finally:
            later.close()

        # Leaving broadcasts a removal and clears the snapshot.
        r = client.post("/api/pads/" + doc["id"] + "/presence",
                        json={"session_id": "s1", "leave": True})
        assert r.status_code == 200 and r.get_json()["left"] is True
        assert _next_named(pad_stream, "presence").get("leave") is True
        assert _next_named(share_stream, "presence").get("leave") is True
        check, check_sync = _open_pad_stream(client, doc["id"])
        try:
            assert check_sync["presences"] == []
        finally:
            check.close()
    finally:
        pad_stream.close()
        share_stream.close()


def test_shared_presence_requires_edit_permission_and_valid_positions(client):
    _reset()
    doc = _create(client, body="x")
    view = client.post("/api/gss/notes/" + doc["id"] + "/share",
                       json={"permission": "view"}).get_json()
    edit = client.post("/api/gss/notes/" + doc["id"] + "/share",
                       json={"permission": "edit"}).get_json()
    good = {
        "session_id": "s2", "name": "Guest 2",
        "color": "not-a-color", "anchor": _b64e(b"a"), "head": _b64e(b"b"),
    }

    assert client.post("/api/gss/shared/" + view["token"] + "/presence",
                       json=good).status_code == 403
    r = client.post("/api/gss/shared/" + edit["token"] + "/presence", json=good)
    assert r.status_code == 200
    # Invalid values fall back to the server defaults instead of breaking fan-out.
    stored = srv._PRESENCE[doc["id"]]["s2"]
    assert stored["color"] == "#7A1A2A"

    assert client.post("/api/shared/" + edit["token"] + "/presence",
                       json={"session_id": "s3", "anchor": "%%%", "head": _b64e(b"b")}).status_code == 400
    assert client.post("/api/gss/shared/" + edit["token"] + "/presence",
                       json={"anchor": _b64e(b"a"), "head": _b64e(b"b")}).status_code == 400
    assert client.post("/api/gss/notes/PAD-NOPE/presence", json=good).status_code == 404


def test_presence_cleans_up_when_sse_stream_closes(client):
    _reset()
    doc = _create(client, body="hello")
    resp = client.get(
        "/api/gss/notes/" + doc["id"] + "/events?session=s4&stream=stA",
        buffered=False,
    )
    stream = _SSE(resp)
    try:
        assert stream.next_event()[0] == "sync"
        r = client.post("/api/gss/notes/" + doc["id"] + "/presence",
                        json={
                            "session_id": "s4", "stream_id": "stA",
                            "name": "Ada", "anchor": _b64e(b"a"), "head": _b64e(b"b"),
                        })
        assert r.status_code == 200
        _next_named(stream, "presence")
    finally:
        stream.close()
    with srv._LOCK:
        assert srv._PRESENCE.get(doc["id"], {}) == {}


def test_presence_protocol_is_wired_across_clients():
    root = os.path.join(_HERE, "static")
    live = open(os.path.join(root, "js", "live.js"), encoding="utf-8").read()
    presence = open(os.path.join(root, "js", "presence.js"), encoding="utf-8").read()
    gss = open(os.path.join(root, "js", "gss.js"), encoding="utf-8").read()
    share = open(os.path.join(root, "share.html"), encoding="utf-8").read()
    index = open(os.path.join(root, "index.html"), encoding="utf-8").read()
    css = open(os.path.join(root, "css", "gss.css"), encoding="utf-8").read()
    assert "presenceUrl" in live and "addEventListener('presence'" in live
    assert "createRelativePositionFromTypeIndex" in live
    assert "createAbsolutePositionFromRelativePosition" in live
    assert "presence-caret" in presence and "remotePresence" not in presence
    assert "GSSPresence.create" in gss and "presenceUrl" in gss
    assert "GSSPresence.create" in share and "presence.js" in share
    assert "editorPresence" in index and "presence.js" in index
    assert ".presence-caret" in css and ".presence-selection" in css


# ── Static plates ──────────────────────────────────────────────────────────
def test_share_page_served(client):
    assert client.get("/share/anything").status_code == 200


def test_share_page_has_contents_rail():
    root = os.path.join(_HERE, "static")
    share = open(os.path.join(root, "share.html"), encoding="utf-8").read()
    css = open(os.path.join(root, "css", "gss.css"), encoding="utf-8").read()
    assert "Markdown.outline(body, 3)" in share
    assert "share-toc" in share and "shareTocNav" in share
    assert "IntersectionObserver" in share
    assert "aria-current" in share and "scroll-margin-top" in css
    assert ".share-layout.has-toc" in css and ".share-toc a.is-current" in css
    assert "/ate/tool/gss/css/gss.css?v=20261229a" in share


def test_share_meta_uses_unified_pills():
    root = os.path.join(_HERE, "static")
    share = open(os.path.join(root, "share.html"), encoding="utf-8").read()
    css = open(os.path.join(root, "css", "gss.css"), encoding="utf-8").read()
    assert 'id="shareMeta"' in share and "share-meta" in css
    assert 'name="clock"' in share and "<time datetime=" in share
    assert "name=\"' + (editable ? 'pencil-line' : 'eye')" in share
    assert "(editable ? 'edit' : 'view')" in share
    assert ".share-pill.is-time" in css


def test_static_plate_served(client):
    r = client.get("/")
    assert r.status_code == 200
    assert b"General" in r.data


def test_docs_page_served(client):
    r = client.get("/docs.html")
    assert r.status_code == 200
    assert b"Reordering" in r.data
