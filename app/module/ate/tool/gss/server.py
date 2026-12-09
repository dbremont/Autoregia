"""
General Scratchpad System (GSS) — server.

The agent's working surface: a small set of persistent Markdown + LaTeX
pages — scratchpads — authored with an edit/split/preview editor and shared
per page by link (view or edit). It is deliberately *not* a knowledge base:
anything that must be tracked, scheduled, or kept as a record belongs
elsewhere (MAD holds records, PKS holds knowledge, AOOS holds action).

    /ate/tool/gss/                  app
    /ate/tool/gss/api/pads          GET list | POST create
    /ate/tool/gss/api/pads/<id>     GET | PUT | DELETE
    /ate/tool/gss/api/pads/<id>/share[s]
    /ate/tool/gss/api/shared/<token>   public read/edit by share token
    /ate/tool/gss/share/<token>     public share page

Store DB: ``gss``, documents ``PAD-*``, seeded from data/pads.json.
The legacy singleton ``GSS-SCRATCHPAD`` is migrated to ``PAD-SCRATCHPAD``
on first touch, so existing bodies and share tokens survive.

Run (standalone):  python3 gss/server.py
Mounted (unified): /ate/tool/gss/  (via ../../server.py TOOLS)
"""
import os
import secrets
import sys
import uuid
from datetime import datetime, timezone

from flask import Flask, jsonify, request, send_from_directory

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(  # app/ — for support.storage
    os.path.dirname(os.path.dirname(os.path.dirname(_HERE)))))

from support.storage import Store  # noqa: E402

app = Flask(__name__, static_folder=os.path.join(_HERE, "static"))

SEED_PATH = os.path.join(_HERE, "data", "pads.json")
PAD_PREFIX = "PAD-"
FIRST_ID = "PAD-SCRATCHPAD"
LEGACY_ID = "GSS-SCRATCHPAD"
SHARE_PERMISSIONS = ("view", "edit")

store = Store("gss", seed_paths=[SEED_PATH])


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
    return [d for d in store.all() if str(d.get("id", "")).startswith(PAD_PREFIX)]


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


_bootstrap()


# ── Document API ───────────────────────────────────────────────────────────
@app.route("/api/pads", methods=["GET"])
def list_pads():
    return jsonify({"pads": [_summary(d) for d in _pads()]})


@app.route("/api/pads", methods=["POST"])
def create_pad():
    data = request.get_json(silent=True) or {}
    pads = _pads()
    top = min((p.get("order", 0) for p in pads), default=1) - 1
    doc = _new_doc(title=data.get("title") or "Untitled",
                   body=data.get("body") or "", order=top)
    store.put(doc)
    return jsonify(doc), 201


@app.route("/api/pads/order", methods=["PUT"])
def reorder_pads():
    """Persist the drag-and-drop order: {ids: [...]} in visual order."""
    data = request.get_json(silent=True) or {}
    ids = data.get("ids")
    pads = {d["id"]: d for d in _raw_pads()}
    if (not isinstance(ids, list) or not all(isinstance(i, str) for i in ids)
            or set(ids) != set(pads.keys()) or len(ids) != len(pads)):
        return jsonify({"error": "ids must list every scratchpad exactly once"}), 400
    for i, pad_id in enumerate(ids):
        doc = pads[pad_id]
        doc["order"] = i
        store.put(doc)
    return jsonify({"pads": [_summary(d) for d in _pads()]})


@app.route("/api/pads/<pad_id>", methods=["GET"])
def get_pad(pad_id):
    doc = _get_pad(pad_id)
    if not doc:
        return jsonify({"error": "no such scratchpad"}), 404
    return jsonify(doc)


@app.route("/api/pads/<pad_id>", methods=["PUT"])
def update_pad(pad_id):
    doc = _get_pad(pad_id)
    if not doc:
        return jsonify({"error": "no such scratchpad"}), 404
    data = request.get_json(silent=True) or {}
    if "body" in data:
        doc["body"] = data["body"] or ""
    if "title" in data:
        doc["title"] = _clean_title(data["title"])
    elif doc.get("title") in ("", "Untitled"):
        doc["title"] = _title_from_body(doc.get("body"))
    doc["updated_at"] = now_iso()
    store.put(doc)
    return jsonify(doc)


@app.route("/api/pads/<pad_id>", methods=["DELETE"])
def delete_pad(pad_id):
    doc = _get_pad(pad_id)
    if not doc:
        return jsonify({"error": "no such scratchpad"}), 404
    store.delete(pad_id)
    remaining = _pads()
    if not remaining:
        _default_pad()
    return jsonify({"deleted": pad_id})


# ── Share links (view / edit), scoped to one document ──────────────────────
# Tokens are unguessable URL-safe secrets; the public surface is
# /api/shared/<token>, served to humans at GET /share/<token>.
def _share_url(token):
    """Absolute share URL under the tool's mount (request.url_root carries
    SCRIPT_NAME, so the tail is relative to the tool root)."""
    return request.url_root.rstrip("/") + "/share/" + token


@app.route("/api/pads/<pad_id>/share", methods=["POST"])
def create_share(pad_id):
    doc = _get_pad(pad_id)
    if not doc:
        return jsonify({"error": "no such scratchpad"}), 404
    data = request.get_json(silent=True) or {}
    permission = data.get("permission", "view")
    if permission not in SHARE_PERMISSIONS:
        return jsonify({"error": "permission must be 'view' or 'edit'"}), 400
    token = secrets.token_urlsafe(12)
    grant = {"token": token, "permission": permission, "created_at": now_iso()}
    doc.setdefault("shares", []).append(grant)
    store.put(doc)
    return jsonify({"token": token, "permission": permission,
                    "created_at": grant["created_at"],
                    "url": _share_url(token)}), 201


@app.route("/api/pads/<pad_id>/shares", methods=["GET"])
def list_shares(pad_id):
    doc = _get_pad(pad_id)
    if not doc:
        return jsonify({"error": "no such scratchpad"}), 404
    return jsonify(doc.get("shares") or [])


@app.route("/api/pads/<pad_id>/share/<token>", methods=["DELETE"])
def revoke_share(pad_id, token):
    doc = _get_pad(pad_id)
    if not doc:
        return jsonify({"error": "no such scratchpad"}), 404
    before = len(doc.get("shares") or [])
    doc["shares"] = [s for s in (doc.get("shares") or [])
                     if s.get("token") != token]
    if len(doc["shares"]) != before:
        store.put(doc)
        return jsonify({"revoked": token})
    return jsonify({"revoked": None}), 404


# ── Public share surface ───────────────────────────────────────────────────
@app.route("/api/shared/<token>", methods=["GET"])
def shared_read(token):
    doc, grant = _find_by_token(token)
    if not grant:
        return jsonify({"error": "invalid or revoked share token"}), 404
    return jsonify({"id": doc["id"], "title": doc.get("title") or "Untitled",
                    "body": doc.get("body", ""),
                    "permission": grant.get("permission"),
                    "updated_at": doc.get("updated_at")})


@app.route("/api/shared/<token>", methods=["PUT"])
def shared_write(token):
    doc, grant = _find_by_token(token)
    if not grant:
        return jsonify({"error": "invalid or revoked share token"}), 404
    if grant.get("permission") != "edit":
        return jsonify({"error": "this share link is view-only"}), 403
    data = request.get_json(silent=True) or {}
    if "body" in data:
        doc["body"] = data["body"] or ""
    doc["updated_at"] = now_iso()
    store.put(doc)
    return jsonify({"body": doc.get("body", ""), "permission": "edit",
                    "updated_at": doc.get("updated_at")})


@app.route("/share/<token>")
def share_page(token):
    return send_from_directory(app.static_folder, "share.html")


# ── Legacy singleton aliases (old client caches and share links) ───────────
@app.route("/api/scratch", methods=["GET"])
def legacy_get():
    return jsonify(_default_pad())


@app.route("/api/scratch", methods=["PUT"])
def legacy_put():
    doc = _default_pad()
    data = request.get_json(silent=True) or {}
    if "body" in data:
        doc["body"] = data["body"] or ""
    doc["updated_at"] = now_iso()
    store.put(doc)
    return jsonify(doc)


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
