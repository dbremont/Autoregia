"""
General Scratchpad System (GSS) — server.

The agent's working surface: a small set of persistent Markdown + LaTeX
pages — scratchpads — authored with an edit/split/preview editor and shared
per page by link (view or edit). It is deliberately *not* a knowledge base:
anything that must be tracked, scheduled, or kept as a record belongs
elsewhere (MAD holds records, PKS holds knowledge, AOOS holds action).

    /ate/tool/gss/                          app
    /ate/tool/gss/api/gss/notes             GET list | POST create
    /ate/tool/gss/api/gss/notes/order       PUT reorder
    /ate/tool/gss/api/gss/notes/<id>        GET | PUT | DELETE
    /ate/tool/gss/api/gss/notes/<id>/events SSE live session (sync + updates)
    /ate/tool/gss/api/gss/notes/<id>/state  GET one-shot sync snapshot fallback
    /ate/tool/gss/api/gss/notes/<id>/ops    POST a Yjs CRDT update
    /ate/tool/gss/api/gss/notes/<id>/checkpoints  manual named checkpoints
    /ate/tool/gss/api/gss/notes/<id>/share[s]
    /ate/tool/gss/api/gss/shared/<token>    public read/edit by share token
    /ate/tool/gss/api/gss/shared/<token>/events|state|ops  live share session
    /ate/tool/gss/api/gss/events            global SSE (pad list changes)
    /ate/tool/gss/share/<token>             public share page

The old ``/api/pads…``, ``/api/shared/…`` and ``/api/scratch…`` routes remain
as aliases for existing clients and links.

Store DB: ``gss``, documents ``PAD-*``, seeded from data/pads.json.
Manual named checkpoints are ``GSSCHK-*`` side documents in the same DB;
they hold plain title/body snapshots and are independent of the CRDT log.
The legacy singleton ``GSS-SCRATCHPAD`` is migrated to ``PAD-SCRATCHPAD``
on first touch, so existing bodies and share tokens survive.

Live edits are Conflict-free Replicated Data Type (CRDT) updates: the body is
a Yjs ``Y.Text``; clients exchange updates over SSE + HTTP and the server
keeps the authoritative document with ``pycrdt``, persists an append-only op
log with periodic snapshots, and materializes ``body`` for REST consumers.

Run (standalone):  python3 gss/server.py
Mounted (unified): /ate/tool/gss/  (via ../../server.py TOOLS)
"""
import os
import re
import secrets
import sys
import threading
import time
import uuid
from collections import OrderedDict
from datetime import datetime, timezone

from flask import Flask, Response, jsonify, request, send_from_directory

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(  # app/ — for support.storage
    os.path.dirname(os.path.dirname(os.path.dirname(_HERE)))))
sys.path.insert(0, _HERE)  # for sync

from support.storage import Store  # noqa: E402
from sync import (  # noqa: E402
    COMPACT_EVERY,
    OP_PREFIX,
    ROOM_LIMIT,
    Room,
    b64d,
    b64e,
    broker,
    make_publisher,
    sse_generator,
)

app = Flask(__name__, static_folder=os.path.join(_HERE, "static"))

SEED_PATH = os.path.join(_HERE, "data", "pads.json")
PAD_PREFIX = "PAD-"
CHECKPOINT_PREFIX = "GSSCHK-"
FIRST_ID = "PAD-SCRATCHPAD"
LEGACY_ID = "GSS-SCRATCHPAD"
SHARE_PERMISSIONS = ("view", "edit")

store = Store("gss", seed_paths=[SEED_PATH])

# One process serves every pad: serialise pad-document read/modify/write and
# CRDT room access with a single lock (small scratchpad corpus, single user).
_LOCK = threading.RLock()
_ROOMS = OrderedDict()  # pad_id -> Room
_PRESENCE = {}  # pad_id -> {session_id: ephemeral caret/selection record}
PRESENCE_TTL = 45.0
_MISSING = object()


def now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


# ── Documents ──────────────────────────────────────────────────────────────
def _clean_title(title):
    return (title or "").strip()[:120] or "Untitled"


def _title_from_body(body):
    """First markdown H1, used when a document has no explicit title."""
    for line in (body or "").splitlines():
        if line.startswith("# "):
            return line[2:].strip()[:120] or "Untitled"
    return "Untitled"


def _new_doc(title="Untitled", body="", pad_id=None, order=0):
    now = now_iso()
    return {
        "id": pad_id or (PAD_PREFIX + uuid.uuid4().hex[:8].upper()),
        "title": _clean_title(title),
        "body": body or "",
        "order": order,
        "shares": [],
        "created_at": now,
        "updated_at": now,
    }


def _raw_pads():
    return [d for d in store.docs_range(PAD_PREFIX, PAD_PREFIX + "~")
            if str(d.get("id", "")).startswith(PAD_PREFIX)]


def _public_doc(doc):
    """The REST document without the internal CRDT snapshot blob."""
    out = dict(doc)
    out.pop("crdt_state", None)
    return out


def _pads():
    """Pads in the manual order (drag-and-drop), not recency."""
    return sorted(_raw_pads(), key=lambda d: (d.get("order", 0), d.get("updated_at") or ""))


def _bootstrap():
    """Migrate the pre-list singleton, then assign an initial order once."""
    if not store.get(FIRST_ID):
        legacy = store.get(LEGACY_ID)
        if legacy:
            legacy["id"] = FIRST_ID
            legacy.setdefault("title", "Scratchpad")
            legacy.setdefault("shares", [])
            store.put(legacy)
            store.delete(LEGACY_ID)

    unordered = [d for d in _raw_pads() if "order" not in d]
    if unordered:
        ordered = sorted(_raw_pads(),
                         key=lambda d: d.get("updated_at") or "", reverse=True)
        for i, doc in enumerate(ordered):
            doc["order"] = i
            store.put(doc)


def _get_pad(pad_id):
    if not pad_id or not pad_id.startswith(PAD_PREFIX):
        return None
    doc = store.get(pad_id)
    if doc and doc.get("id", "").startswith(PAD_PREFIX):
        doc.setdefault("shares", [])
        return doc
    return None


def _default_pad():
    pads = _pads()
    if pads:
        return pads[0]
    doc = _new_doc(title="Scratchpad", pad_id=FIRST_ID)
    store.put(doc)
    return doc


def _summary(doc):
    body = doc.get("body") or ""
    return {
        "id": doc["id"],
        "title": doc.get("title") or "Untitled",
        "order": doc.get("order", 0),
        "created_at": doc.get("created_at"),
        "updated_at": doc.get("updated_at"),
        "words": len(body.split()),
        "shares": len(doc.get("shares") or []),
    }


def _find_by_token(token):
    for doc in _pads():
        for grant in doc.get("shares") or []:
            if grant.get("token") == token:
                return doc, grant
    return None, None


# ── Manual named checkpoints (persistent side documents) ──────────────────
def _checkpoint_id(pad_id, seq):
    return f"{CHECKPOINT_PREFIX}{pad_id}-{int(seq):06d}"


def _checkpoints(pad_id):
    """All checkpoint docs for one pad, oldest first, read from the store."""
    start = f"{CHECKPOINT_PREFIX}{pad_id}-"
    docs = [d for d in store.docs_range(start, start + "~")
            if d.get("pad_id") == pad_id]
    return sorted(docs, key=lambda d: int(d.get("seq") or 0))


def _checkpoint_or_none(pad_id, seq):
    cp = store.get(_checkpoint_id(pad_id, seq))
    if (cp and cp.get("pad_id") == pad_id
            and int(cp.get("seq") or 0) == int(seq)
            and str(cp.get("id", "")).startswith(CHECKPOINT_PREFIX)):
        return cp
    return None


def _checkpoint_summary(cp):
    return {k: cp.get(k) for k in (
        "id", "pad_id", "seq", "name", "title", "words", "created_at")}


def _clean_checkpoint_name(name):
    text = name.strip() if isinstance(name, str) else ""
    if not text:
        raise ValueError("a checkpoint name is required")
    return text[:120]


def _next_checkpoint_seq(pad_id):
    existing = _checkpoints(pad_id)
    return (int(existing[-1].get("seq") or 0) + 1) if existing else 1


def _delete_checkpoints(pad_id):
    for cp in _checkpoints(pad_id):
        store.delete(cp["id"])


# ── CRDT rooms, persistence, live events ──────────────────────────────────
def _ops_for(pad_id):
    start = f"{OP_PREFIX}{pad_id}-"
    return sorted(store.docs_range(start, start + "~"),
                  key=lambda d: int(d.get("seq") or 0))


def _delete_ops_upto(pad_id, seq):
    for op in _ops_for(pad_id):
        if int(op.get("seq") or 0) <= seq:
            store.delete(op["id"])


def _room_locked(pad_id, pad=None):
    """Return the in-memory CRDT room for a pad (caller holds ``_LOCK``).

    Missing rooms are rebuilt from the pad's snapshot plus any op docs newer
    than the snapshot. A pre-CRDT document is initialized from its stored
    ``body`` and snapshotted immediately (lazy migration).
    """
    room = _ROOMS.get(pad_id)
    if room is not None:
        _ROOMS.move_to_end(pad_id)
        return room
    if pad is None:
        pad = _get_pad(pad_id)
    if not pad:
        return None
    state = None
    if pad.get("crdt_state"):
        try:
            state = b64d(pad["crdt_state"])
        except Exception:
            state = None
    room = Room(state=state, body=pad.get("body") or "")
    if state is not None:
        snap_seq = int(pad.get("crdt_snap_seq") or 0)
        latest = int(pad.get("crdt_seq") or 0)
        for op in _ops_for(pad_id):
            op_seq = int(op.get("seq") or 0)
            if op_seq <= snap_seq:
                continue
            try:
                room.apply_update(b64d(op.get("update")))
            except Exception:
                continue
            latest = max(latest, op_seq)
        room.seq = latest
    else:
        # Pre-CRDT document (or a fresh pad): persist the baseline snapshot and
        # drop any orphaned ops that cannot belong to this document.
        _delete_ops_upto(pad_id, 10 ** 9)
        pad["crdt_state"] = b64e(room.full_state())
        pad["crdt_snap_seq"] = 0
        pad["crdt_seq"] = 0
        store.put(pad)
        room.seq = 0
    _ROOMS[pad_id] = room
    while len(_ROOMS) > ROOM_LIMIT:
        _ROOMS.popitem(last=False)
    return room


def _update_payload(pad, room, seq, update):
    body = room.value
    return {
        "pad_id": pad["id"],
        "seq": seq,
        "update": b64e(update),
        "title": pad.get("title") or "Untitled",
        "updated_at": pad.get("updated_at"),
        "words": len(body.split()),
    }


def _apply_update_locked(pad, room, update, title=_MISSING):
    """Apply a Yjs update to room+pad, persist op log/snapshot; return event."""
    room.apply_update(update)          # raises on malformed input
    room.seq += 1
    seq = room.seq
    body = room.value
    now = now_iso()
    if title is not _MISSING:
        pad["title"] = _clean_title(title)
    elif (pad.get("title") or "") in ("", "Untitled"):
        pad["title"] = _title_from_body(body)
    pad["body"] = body
    pad["updated_at"] = now
    pad["crdt_seq"] = seq
    store.put({
        "id": f"{OP_PREFIX}{pad['id']}-{seq:08d}",
        "pad_id": pad["id"],
        "seq": seq,
        "update": b64e(update),
        "created_at": now,
    })
    snap_seq = int(pad.get("crdt_snap_seq") or 0)
    compact = seq - snap_seq >= COMPACT_EVERY
    if compact:
        pad["crdt_state"] = b64e(room.full_state())
        pad["crdt_snap_seq"] = seq
    store.put(pad)
    if compact:
        _delete_ops_upto(pad["id"], seq)
    return _update_payload(pad, room, seq, update)


def _publish_update(pad, event):
    broker.publish(make_publisher(pad["id"]), "update", event)
    for grant in pad.get("shares") or []:
        broker.publish(f"share:{grant.get('token')}", "update", event)
    broker.broadcast("pads", {"reason": "updated", "pad_id": pad["id"]},
                     exclude_prefix="share:")


def _publish_meta(pad):
    data = {
        "pad_id": pad["id"],
        "title": pad.get("title") or "Untitled",
        "updated_at": pad.get("updated_at"),
        "shares": pad.get("shares") or [],
    }
    broker.publish(make_publisher(pad["id"]), "meta", data)
    share_meta = {k: data[k] for k in ("pad_id", "title", "updated_at")}
    for grant in pad.get("shares") or []:
        broker.publish(f"share:{grant.get('token')}", "meta", share_meta)
    broker.broadcast("pads", {"reason": "meta", "pad_id": pad["id"]},
                     exclude_prefix="share:")


def _publish_global(reason, pad_id=None):
    broker.broadcast("pads", {"reason": reason, "pad_id": pad_id},
                     exclude_prefix="share:")


# ── Ephemeral presence (carets/selections) ────────────────────────────────
def _prune_presence_locked(pad_id):
    bucket = _PRESENCE.get(pad_id)
    if not bucket:
        return
    cutoff = time.monotonic() - PRESENCE_TTL
    stale = [sid for sid, rec in bucket.items() if rec.get("_seen", 0) < cutoff]
    for sid in stale:
        bucket.pop(sid, None)
    if not bucket:
        _PRESENCE.pop(pad_id, None)


def _presence_public(rec):
    return {
        "session_id": rec.get("session_id"),
        "name": rec.get("name") or "Guest",
        "color": rec.get("color") or "#7A1A2A",
        "anchor": rec.get("anchor"),
        "head": rec.get("head"),
    }


def _presence_list_locked(pad_id):
    _prune_presence_locked(pad_id)
    bucket = _PRESENCE.get(pad_id) or {}
    return [_presence_public(rec) for rec in bucket.values()]


def _publish_presence(pad, event):
    broker.publish(make_publisher(pad["id"]), "presence", event)
    for grant in pad.get("shares") or []:
        broker.publish(f"share:{grant.get('token')}", "presence", event)


def _decode_presence(data):
    raw_sid = data.get("session_id")
    if not isinstance(raw_sid, str) or not raw_sid.strip():
        raise ValueError("session_id is required")
    session_id = raw_sid.strip()[:128]
    if data.get("leave"):
        return session_id, None
    anchor = data.get("anchor")
    head = data.get("head")
    if not isinstance(anchor, str) or not isinstance(head, str) or not anchor or not head:
        raise ValueError("anchor and head are required")
    for val in (anchor, head):
        if len(val) > 4096:
            raise ValueError("presence position is too long")
        try:
            b64d(val)
        except Exception:
            raise ValueError("anchor and head must be base64 relative positions")
    name = data.get("name")
    name = name.strip()[:40] if isinstance(name, str) else "Guest"
    name = name or "Guest"
    color = data.get("color")
    if not isinstance(color, str) or not re.fullmatch(r"#[0-9A-Fa-f]{6}", color):
        color = "#7A1A2A"
    stream = data.get("stream_id")
    stream = stream.strip()[:128] if isinstance(stream, str) else ""
    return session_id, {
        "session_id": session_id,
        "name": name,
        "color": color,
        "anchor": anchor,
        "head": head,
        "stream_id": stream,
    }


def _presence_apply_locked(pad, session_id, record):
    pad_id = pad["id"]
    _prune_presence_locked(pad_id)
    if record is None:
        bucket = _PRESENCE.get(pad_id)
        existing = bucket.pop(session_id, None) if bucket else None
        if bucket is not None and not bucket:
            _PRESENCE.pop(pad_id, None)
        if existing:
            _publish_presence(pad, {
                "pad_id": pad_id,
                "session_id": session_id,
                "leave": True,
            })
        return False
    rec = dict(record)
    rec["_seen"] = time.monotonic()
    _PRESENCE.setdefault(pad_id, {})[session_id] = rec
    event = {"pad_id": pad_id}
    event.update(_presence_public(rec))
    _publish_presence(pad, event)
    return True


def _presence_leave(pad_id, session_id, stream_id=None):
    if not pad_id or not session_id:
        return
    with _LOCK:
        bucket = _PRESENCE.get(pad_id)
        if not bucket:
            return
        rec = bucket.get(session_id)
        if not rec:
            return
        if stream_id and rec.get("stream_id") != stream_id:
            return
        bucket.pop(session_id, None)
        if not bucket:
            _PRESENCE.pop(pad_id, None)
        pad = _get_pad(pad_id)
        if pad:
            _publish_presence(pad, {
                "pad_id": pad_id,
                "session_id": session_id,
                "leave": True,
            })


def _sse_response(channel, snapshot_fn, on_close=None):
    """Subscribe first, then build the snapshot, so no update is missed."""
    q = broker.subscribe(channel)
    try:
        initial = snapshot_fn()
    except Exception:
        broker.unsubscribe(channel, q)
        raise
    return Response(
        sse_generator(channel, q, initial, on_close=on_close),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


def _pad_snapshot_events(pad_id):
    with _LOCK:
        pad = _get_pad(pad_id)
        if not pad:
            return [("deleted", {"pad_id": pad_id})]
        room = _room_locked(pad_id, pad)
        body = room.value
        return [("sync", {
            "pad_id": pad["id"],
            "seq": room.seq,
            "state": b64e(room.full_state()),
            "title": pad.get("title") or "Untitled",
            "updated_at": pad.get("updated_at"),
            "words": len(body.split()),
            "shares": pad.get("shares") or [],
            "presences": _presence_list_locked(pad["id"]),
        })]


def _share_snapshot_events(token):
    with _LOCK:
        pad, grant = _find_by_token(token)
        if not grant:
            return [("revoked", {})]
        room = _room_locked(pad["id"], pad)
        body = room.value
        return [("sync", {
            "seq": room.seq,
            "state": b64e(room.full_state()),
            "title": pad.get("title") or "Untitled",
            "updated_at": pad.get("updated_at"),
            "permission": grant.get("permission"),
            "words": len(body.split()),
            "presences": _presence_list_locked(pad["id"]),
        })]


def _global_snapshot_events():
    with _LOCK:
        return [("sync", {"pads": [_summary(d) for d in _pads()]})]


def _decode_update(data):
    raw = data.get("update")
    if not isinstance(raw, str) or not raw:
        raise ValueError("update must be a base64 Yjs update")
    return b64d(raw)


_bootstrap()


# ── Document API (canonical /api/gss/notes + legacy /api/pads aliases) ─────
@app.route("/api/gss/notes", methods=["GET"])
@app.route("/api/pads", methods=["GET"])
def list_pads():
    with _LOCK:
        return jsonify({"pads": [_summary(d) for d in _pads()]})


@app.route("/api/gss/notes", methods=["POST"])
@app.route("/api/pads", methods=["POST"])
def create_pad():
    data = request.get_json(silent=True) or {}
    with _LOCK:
        pads = _pads()
        top = min((p.get("order", 0) for p in pads), default=1) - 1
        doc = _new_doc(title=data.get("title") or "Untitled",
                       body=data.get("body") or "", order=top)
        store.put(doc)
        _publish_global("created", doc["id"])
    return jsonify(_public_doc(doc)), 201


@app.route("/api/gss/notes/order", methods=["PUT"])
@app.route("/api/pads/order", methods=["PUT"])
def reorder_pads():
    """Persist the drag-and-drop order: {ids: [...]} in visual order."""
    data = request.get_json(silent=True) or {}
    ids = data.get("ids")
    with _LOCK:
        pads = {d["id"]: d for d in _raw_pads()}
        if (not isinstance(ids, list) or not all(isinstance(i, str) for i in ids)
                or set(ids) != set(pads.keys()) or len(ids) != len(pads)):
            return jsonify({"error": "ids must list every scratchpad exactly once"}), 400
        for i, pad_id in enumerate(ids):
            doc = pads[pad_id]
            doc["order"] = i
            store.put(doc)
        _publish_global("reordered")
        return jsonify({"pads": [_summary(d) for d in _pads()]})


@app.route("/api/gss/notes/<pad_id>", methods=["GET"])
@app.route("/api/pads/<pad_id>", methods=["GET"])
def get_pad(pad_id):
    with _LOCK:
        doc = _get_pad(pad_id)
        if not doc:
            return jsonify({"error": "no such scratchpad"}), 404
        return jsonify(_public_doc(doc))


@app.route("/api/gss/notes/<pad_id>", methods=["PUT"])
@app.route("/api/pads/<pad_id>", methods=["PUT"])
def update_pad(pad_id):
    data = request.get_json(silent=True) or {}
    with _LOCK:
        doc = _get_pad(pad_id)
        if not doc:
            return jsonify({"error": "no such scratchpad"}), 404
        room = _room_locked(pad_id, doc)
        title = data["title"] if "title" in data else _MISSING
        update = b""
        if "body" in data:
            update = room.replace_text(data.get("body") or "")
        if update:
            event = _apply_update_locked(doc, room, update, title=title)
            _publish_update(doc, event)
            return jsonify(_public_doc(doc))
        if title is not _MISSING:
            doc["title"] = _clean_title(title)
        elif "body" in data and (doc.get("title") or "") in ("", "Untitled"):
            doc["title"] = _title_from_body(room.value)
        doc["updated_at"] = now_iso()
        store.put(doc)
        _publish_meta(doc)
        return jsonify(_public_doc(doc))


@app.route("/api/gss/notes/<pad_id>", methods=["DELETE"])
@app.route("/api/pads/<pad_id>", methods=["DELETE"])
def delete_pad(pad_id):
    with _LOCK:
        doc = _get_pad(pad_id)
        if not doc:
            return jsonify({"error": "no such scratchpad"}), 404
        shares = doc.get("shares") or []
        store.delete(pad_id)
        _delete_ops_upto(pad_id, 10 ** 9)
        _delete_checkpoints(pad_id)
        _ROOMS.pop(pad_id, None)
        _PRESENCE.pop(pad_id, None)
        remaining = _pads()
        if not remaining:
            _default_pad()
        broker.publish(make_publisher(pad_id), "deleted", {"pad_id": pad_id})
        for grant in shares:
            broker.publish(f"share:{grant.get('token')}", "revoked", {})
        _publish_global("deleted", pad_id)
    return jsonify({"deleted": pad_id})


# ── Live session API ───────────────────────────────────────────────────────
@app.route("/api/gss/events")
def global_events():
    return _sse_response("global", _global_snapshot_events)


@app.route("/api/gss/notes/<pad_id>/events")
def notes_events(pad_id):
    with _LOCK:
        if not _get_pad(pad_id):
            return jsonify({"error": "no such scratchpad"}), 404
    session = (request.args.get("session") or "").strip()[:128]
    stream = (request.args.get("stream") or "").strip()[:128]
    on_close = (lambda: _presence_leave(pad_id, session, stream)) if session else None
    return _sse_response(make_publisher(pad_id), lambda: _pad_snapshot_events(pad_id),
                         on_close=on_close)


@app.route("/api/gss/notes/<pad_id>/state")
@app.route("/api/pads/<pad_id>/state")
def notes_state(pad_id):
    """One-shot snapshot fallback for proxies that buffer SSE streams."""
    events = _pad_snapshot_events(pad_id)
    for event, data in events:
        if event == "sync":
            return jsonify(data)
    return jsonify({"error": "no such scratchpad"}), 404


@app.route("/api/gss/notes/<pad_id>/ops", methods=["POST"])
def notes_ops(pad_id):
    data = request.get_json(silent=True) or {}
    try:
        update = _decode_update(data)
    except Exception:
        return jsonify({"error": "update must be a base64 Yjs update"}), 400
    with _LOCK:
        doc = _get_pad(pad_id)
        if not doc:
            return jsonify({"error": "no such scratchpad"}), 404
        room = _room_locked(pad_id, doc)
        title = data["title"] if "title" in data else _MISSING
        try:
            event = _apply_update_locked(doc, room, update, title=title)
        except Exception:
            return jsonify({"error": "invalid Yjs update"}), 400
        _publish_update(doc, event)
        return jsonify({"seq": event["seq"], "title": event["title"],
                        "updated_at": event["updated_at"], "words": event["words"]})


@app.route("/api/gss/notes/<pad_id>/presence", methods=["POST"])
@app.route("/api/pads/<pad_id>/presence", methods=["POST"])
def notes_presence(pad_id):
    data = request.get_json(silent=True) or {}
    with _LOCK:
        doc = _get_pad(pad_id)
        if not doc:
            return jsonify({"error": "no such scratchpad"}), 404
        try:
            session_id, record = _decode_presence(data)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        _presence_apply_locked(doc, session_id, record)
    return jsonify({"ok": True, "session_id": session_id, "left": record is None})


# ── Share links (view / edit), scoped to one document ──────────────────────
# Tokens are unguessable URL-safe secrets; the public surface is
# /api/gss/shared/<token>, served to humans at GET /share/<token>.
def _share_url(token):
    """Absolute share URL under the tool's mount (request.url_root carries
    SCRIPT_NAME, so the tail is relative to the tool root)."""
    return request.url_root.rstrip("/") + "/share/" + token


@app.route("/api/gss/notes/<pad_id>/share", methods=["POST"])
@app.route("/api/pads/<pad_id>/share", methods=["POST"])
def create_share(pad_id):
    data = request.get_json(silent=True) or {}
    permission = data.get("permission", "view")
    if permission not in SHARE_PERMISSIONS:
        return jsonify({"error": "permission must be 'view' or 'edit'"}), 400
    with _LOCK:
        doc = _get_pad(pad_id)
        if not doc:
            return jsonify({"error": "no such scratchpad"}), 404
        token = secrets.token_urlsafe(12)
        grant = {"token": token, "permission": permission, "created_at": now_iso()}
        doc.setdefault("shares", []).append(grant)
        store.put(doc)
        _publish_meta(doc)
    return jsonify({"token": token, "permission": permission,
                    "created_at": grant["created_at"],
                    "url": _share_url(token)}), 201


@app.route("/api/gss/notes/<pad_id>/shares", methods=["GET"])
@app.route("/api/pads/<pad_id>/shares", methods=["GET"])
def list_shares(pad_id):
    with _LOCK:
        doc = _get_pad(pad_id)
        if not doc:
            return jsonify({"error": "no such scratchpad"}), 404
        return jsonify(doc.get("shares") or [])


@app.route("/api/gss/notes/<pad_id>/share/<token>", methods=["DELETE"])
@app.route("/api/pads/<pad_id>/share/<token>", methods=["DELETE"])
def revoke_share(pad_id, token):
    with _LOCK:
        doc = _get_pad(pad_id)
        if not doc:
            return jsonify({"error": "no such scratchpad"}), 404
        before = len(doc.get("shares") or [])
        doc["shares"] = [s for s in (doc.get("shares") or [])
                         if s.get("token") != token]
        if len(doc["shares"]) != before:
            store.put(doc)
            _publish_meta(doc)
            broker.publish(f"share:{token}", "revoked", {})
            return jsonify({"revoked": token})
        return jsonify({"revoked": None}), 404


# ── Manual named checkpoints ──────────────────────────────────────────────
# Only explicit user actions create, restore, or delete checkpoints. A
# checkpoint is a plain persisted snapshot (title + Markdown body) in the
# gss DB, independent of the CRDT room and op log; saving or editing the
# pad never creates one.
@app.route("/api/gss/notes/<pad_id>/checkpoints", methods=["GET"])
def list_checkpoints(pad_id):
    with _LOCK:
        if not _get_pad(pad_id):
            return jsonify({"error": "no such scratchpad"}), 404
        checkpoints = [_checkpoint_summary(cp)
                       for cp in reversed(_checkpoints(pad_id))]
        return jsonify({"checkpoints": checkpoints})


@app.route("/api/gss/notes/<pad_id>/checkpoints", methods=["POST"])
def create_checkpoint(pad_id):
    data = request.get_json(silent=True) or {}
    try:
        name = _clean_checkpoint_name(data.get("name"))
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    with _LOCK:
        doc = _get_pad(pad_id)
        if not doc:
            return jsonify({"error": "no such scratchpad"}), 404
        seq = _next_checkpoint_seq(pad_id)
        body = doc.get("body") or ""
        cp = {
            "id": _checkpoint_id(pad_id, seq),
            "pad_id": pad_id,
            "seq": seq,
            "name": name,
            "title": doc.get("title") or "Untitled",
            "body": body,
            "words": len(body.split()),
            "created_at": now_iso(),
        }
        store.put(cp)
        return jsonify(cp), 201


@app.route("/api/gss/notes/<pad_id>/checkpoints/<int:seq>", methods=["GET"])
def get_checkpoint(pad_id, seq):
    with _LOCK:
        if not _get_pad(pad_id):
            return jsonify({"error": "no such scratchpad"}), 404
        cp = _checkpoint_or_none(pad_id, seq)
        if not cp:
            return jsonify({"error": "no such checkpoint"}), 404
        return jsonify(cp)


@app.route("/api/gss/notes/<pad_id>/checkpoints/<int:seq>", methods=["DELETE"])
def delete_checkpoint(pad_id, seq):
    with _LOCK:
        if not _get_pad(pad_id):
            return jsonify({"error": "no such scratchpad"}), 404
        cp = _checkpoint_or_none(pad_id, seq)
        if not cp:
            return jsonify({"error": "no such checkpoint"}), 404
        store.delete(cp["id"])
        return jsonify({"deleted": cp["id"]})


@app.route("/api/gss/notes/<pad_id>/checkpoints/<int:seq>/restore",
           methods=["POST"])
def restore_checkpoint(pad_id, seq):
    """Replace the current note with a checkpoint; checkpoints are immutable."""
    with _LOCK:
        doc = _get_pad(pad_id)
        if not doc:
            return jsonify({"error": "no such scratchpad"}), 404
        cp = _checkpoint_or_none(pad_id, seq)
        if not cp:
            return jsonify({"error": "no such checkpoint"}), 404
        title = cp.get("title") or "Untitled"
        body = cp.get("body") or ""
        room = _room_locked(pad_id, doc)
        update = room.replace_text(body)
        if update:
            event = _apply_update_locked(doc, room, update, title=title)
            _publish_update(doc, event)
        elif (doc.get("title") or "Untitled") != title:
            doc["title"] = title
            doc["updated_at"] = now_iso()
            store.put(doc)
            _publish_meta(doc)
        return jsonify(_public_doc(doc))


# ── Public share surface ───────────────────────────────────────────────────
@app.route("/api/gss/shared/<token>", methods=["GET"])
@app.route("/api/shared/<token>", methods=["GET"])
def shared_read(token):
    with _LOCK:
        doc, grant = _find_by_token(token)
        if not grant:
            return jsonify({"error": "invalid or revoked share token"}), 404
        return jsonify({"id": doc["id"], "title": doc.get("title") or "Untitled",
                        "body": doc.get("body", ""),
                        "permission": grant.get("permission"),
                        "updated_at": doc.get("updated_at")})


@app.route("/api/gss/shared/<token>", methods=["PUT"])
@app.route("/api/shared/<token>", methods=["PUT"])
def shared_write(token):
    data = request.get_json(silent=True) or {}
    with _LOCK:
        doc, grant = _find_by_token(token)
        if not grant:
            return jsonify({"error": "invalid or revoked share token"}), 404
        if grant.get("permission") != "edit":
            return jsonify({"error": "this share link is view-only"}), 403
        room = _room_locked(doc["id"], doc)
        update = room.replace_text(data.get("body") or "") if "body" in data else b""
        if update:
            event = _apply_update_locked(doc, room, update, title=_MISSING)
            _publish_update(doc, event)
        else:
            doc["updated_at"] = now_iso()
            store.put(doc)
            _publish_meta(doc)
        return jsonify({"body": doc.get("body", ""), "permission": "edit",
                        "updated_at": doc.get("updated_at")})


@app.route("/api/gss/shared/<token>/events")
def shared_events(token):
    with _LOCK:
        doc, grant = _find_by_token(token)
        if not grant:
            return jsonify({"error": "invalid or revoked share token"}), 404
        pad_id = doc["id"]
    session = (request.args.get("session") or "").strip()[:128]
    stream = (request.args.get("stream") or "").strip()[:128]
    on_close = (lambda: _presence_leave(pad_id, session, stream)) if session else None
    return _sse_response(f"share:{token}", lambda: _share_snapshot_events(token),
                         on_close=on_close)


@app.route("/api/gss/shared/<token>/state")
@app.route("/api/shared/<token>/state")
def shared_state(token):
    """One-shot snapshot fallback for proxies that buffer SSE streams."""
    events = _share_snapshot_events(token)
    for event, data in events:
        if event == "sync":
            return jsonify(data)
    return jsonify({"error": "invalid or revoked share token"}), 404


@app.route("/api/gss/shared/<token>/ops", methods=["POST"])
def shared_ops(token):
    data = request.get_json(silent=True) or {}
    try:
        update = _decode_update(data)
    except Exception:
        return jsonify({"error": "update must be a base64 Yjs update"}), 400
    with _LOCK:
        doc, grant = _find_by_token(token)
        if not grant:
            return jsonify({"error": "invalid or revoked share token"}), 404
        if grant.get("permission") != "edit":
            return jsonify({"error": "this share link is view-only"}), 403
        room = _room_locked(doc["id"], doc)
        try:
            event = _apply_update_locked(doc, room, update, title=_MISSING)
        except Exception:
            return jsonify({"error": "invalid Yjs update"}), 400
        _publish_update(doc, event)
        return jsonify({"seq": event["seq"], "title": event["title"],
                        "updated_at": event["updated_at"], "words": event["words"]})


@app.route("/api/gss/shared/<token>/presence", methods=["POST"])
@app.route("/api/shared/<token>/presence", methods=["POST"])
def shared_presence(token):
    data = request.get_json(silent=True) or {}
    with _LOCK:
        doc, grant = _find_by_token(token)
        if not grant:
            return jsonify({"error": "invalid or revoked share token"}), 404
        if grant.get("permission") != "edit":
            return jsonify({"error": "this share link is view-only"}), 403
        try:
            session_id, record = _decode_presence(data)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        _presence_apply_locked(doc, session_id, record)
    return jsonify({"ok": True, "session_id": session_id, "left": record is None})


@app.route("/share/<token>")
def share_page(token):
    return send_from_directory(app.static_folder, "share.html")


# ── Legacy singleton aliases (old client caches and share links) ───────────
@app.route("/api/scratch", methods=["GET"])
def legacy_get():
    with _LOCK:
        return jsonify(_public_doc(_default_pad()))


@app.route("/api/scratch", methods=["PUT"])
def legacy_put():
    data = request.get_json(silent=True) or {}
    with _LOCK:
        doc = _default_pad()
        room = _room_locked(doc["id"], doc)
        update = room.replace_text(data.get("body") or "") if "body" in data else b""
        if update:
            event = _apply_update_locked(doc, room, update, title=_MISSING)
            _publish_update(doc, event)
        else:
            doc["updated_at"] = now_iso()
            store.put(doc)
            _publish_meta(doc)
        return jsonify(_public_doc(doc))


@app.route("/api/scratch/shared/<token>", methods=["GET"])
def legacy_shared_read(token):
    return shared_read(token)


@app.route("/api/scratch/shared/<token>", methods=["PUT"])
def legacy_shared_write(token):
    return shared_write(token)


# ── Static ─────────────────────────────────────────────────────────────────
@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.route("/<path:path>")
def static_files(path):
    return send_from_directory(app.static_folder, path)


if __name__ == "__main__":
    port = int(os.environ.get("GSS_PORT", "5031"))
    print("GSS — General Scratchpad System")
    print(f"   Open: http://localhost:{port}")
    app.run(debug=True, port=port, host="0.0.0.0")
