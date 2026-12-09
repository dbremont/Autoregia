"""
General Scratchpad System (GSS) — server.

The agent's general working surface: one persistent Markdown + LaTeX
document — the page on the desk — authored with an edit/preview toggle and
shared by link (view or edit). It is deliberately a singleton, not a
collection: anything that must be tracked, scheduled, or kept as a record
belongs elsewhere (MAD holds records, AOOS holds action).

Extracted from AOOS Component [S] so that the toolbox owns the scratch
surface and the operations system owns operations.

    /ate/tool/gss/                  app
    /ate/tool/gss/api/scratch       GET | PUT  the singleton document
    /ate/tool/gss/api/scratch/share POST, /shares GET, /share/<token> DELETE
    /ate/tool/gss/share/<token>     public share page (view or edit)

Store DB: ``gss`` (singleton ``GSS-SCRATCHPAD``), seeded from data/scratch.json.

Run (standalone):  python3 gss/server.py
Mounted (unified): /ate/tool/gss/  (via ../../server.py TOOLS)
"""
import os
import secrets
import sys
from datetime import datetime, timezone

from flask import Flask, jsonify, request, send_from_directory

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(  # app/ — for support.storage
    os.path.dirname(os.path.dirname(os.path.dirname(_HERE)))))

from support.storage import Store  # noqa: E402

app = Flask(__name__, static_folder=os.path.join(_HERE, "static"))

SEED_PATH = os.path.join(_HERE, "data", "scratch.json")
DOC_ID = "GSS-SCRATCHPAD"
SHARE_PERMISSIONS = ("view", "edit")

store = Store("gss", seed_paths=[SEED_PATH])


def now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


# ── The singleton document ─────────────────────────────────────────────────
def _get_doc():
    """Return the singleton, creating an empty one on first touch."""
    doc = store.get(DOC_ID)
    if not doc:
        now = now_iso()
        doc = {"id": DOC_ID, "body": "", "shares": [],
               "created_at": now, "updated_at": now}
        store.put(doc)
    doc.setdefault("shares", [])
    return doc


def _share_url(token):
    """Absolute share URL under the tool's mount.

    ``request.url_root`` already carries SCRIPT_NAME (the WSGI mounts set
    it), so the tail is relative to the tool root.
    """
    return request.url_root.rstrip("/") + "/share/" + token


def _find_share(doc, token):
    return next((s for s in (doc.get("shares") or [])
                 if s.get("token") == token), None)


@app.route("/api/scratch", methods=["GET"])
def get_scratch():
    return jsonify(_get_doc())


@app.route("/api/scratch", methods=["PUT"])
def put_scratch():
    data = request.get_json() or {}
    doc = _get_doc()
    if "body" in data:
        doc["body"] = data["body"]
    doc["updated_at"] = now_iso()
    store.put(doc)
    return jsonify(doc)


# ── Share links (view / edit) ──────────────────────────────────────────────
# A share is a token-scoped, permissioned view onto the singleton document.
# `view` links render read-only; `edit` links may update its body. Tokens are
# unguessable URL-safe secrets; the public surface is /api/scratch/shared/<token>,
# served to humans at GET /share/<token>.
@app.route("/api/scratch/share", methods=["POST"])
def scratch_share_create():
    data = request.get_json() or {}
    permission = data.get("permission", "view")
    if permission not in SHARE_PERMISSIONS:
        return jsonify({"error": "permission must be 'view' or 'edit'"}), 400
    doc = _get_doc()
    token = secrets.token_urlsafe(12)
    grant = {"token": token, "permission": permission, "created_at": now_iso()}
    doc["shares"].append(grant)
    store.put(doc)
    return jsonify({"token": token, "permission": permission,
                    "created_at": grant["created_at"],
                    "url": _share_url(token)}), 201


@app.route("/api/scratch/shares", methods=["GET"])
def scratch_share_list():
    return jsonify(_get_doc().get("shares") or [])


@app.route("/api/scratch/share/<token>", methods=["DELETE"])
def scratch_share_revoke(token):
    doc = _get_doc()
    before = len(doc.get("shares") or [])
    doc["shares"] = [s for s in (doc.get("shares") or [])
                     if s.get("token") != token]
    if len(doc["shares"]) != before:
        store.put(doc)
        return jsonify({"revoked": token})
    return jsonify({"revoked": None}), 404


@app.route("/api/scratch/shared/<token>", methods=["GET"])
def scratch_shared_read(token):
    doc = _get_doc()
    grant = _find_share(doc, token)
    if not grant:
        return jsonify({"error": "invalid or revoked share token"}), 404
    return jsonify({"body": doc.get("body", ""),
                    "permission": grant.get("permission"),
                    "updated_at": doc.get("updated_at")})


@app.route("/api/scratch/shared/<token>", methods=["PUT"])
def scratch_shared_write(token):
    doc = _get_doc()
    grant = _find_share(doc, token)
    if not grant:
        return jsonify({"error": "invalid or revoked share token"}), 404
    if grant.get("permission") != "edit":
        return jsonify({"error": "this share link is view-only"}), 403
    data = request.get_json() or {}
    if "body" in data:
        doc["body"] = data["body"]
    doc["updated_at"] = now_iso()
    store.put(doc)
    return jsonify({"body": doc.get("body", ""), "permission": "edit",
                    "updated_at": doc.get("updated_at")})


@app.route("/share/<token>")
def scratch_share_page(token):
    return send_from_directory(app.static_folder, "share.html")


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
