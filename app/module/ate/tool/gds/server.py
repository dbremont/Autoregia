"""
General Document System (GDS) — server.

A small document editor for work-item documents: persistent Markdown + LaTeX
documents, listed one at a time and identified by ``DOC-*``. Documents are
owned by GDS; AOOS actions reference them by id through ``document_ids``.

    /ate/tool/gds/                              app
    /ate/tool/gds/api/gds/documents             GET list | POST create
    /ate/tool/gds/api/gds/documents/<id>        GET | PUT | DELETE

Store DB: ``gds``, documents ``DOC-*``. No seed: an empty tool starts with its
empty state and the first document is created on demand.

Run (standalone): python3 gds/server.py
Mounted (unified): /ate/tool/gds/ (via ../../server.py TOOLS)
"""
import os
import sys
import threading
import uuid
from datetime import datetime, timezone

from flask import Flask, jsonify, request, send_from_directory

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(  # app/ — for support.storage
    os.path.dirname(os.path.dirname(os.path.dirname(_HERE)))))

from support.storage import Store  # noqa: E402

app = Flask(__name__, static_folder=os.path.join(_HERE, "static"))

DOC_PREFIX = "DOC-"

store = Store("gds")

# Serialise read/modify/write for this small personal corpus.
_LOCK = threading.RLock()


def now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _clean_title(title):
    return (title or "").strip()[:120] or "Untitled"


def _title_from_body(body):
    """First Markdown H1, used when a document has no explicit title."""
    for line in (body or "").splitlines():
        if line.startswith("# "):
            return line[2:].strip()[:120] or "Untitled"
    return "Untitled"


def _new_doc(title="Untitled", body="", doc_id=None):
    now = now_iso()
    return {
        "id": doc_id or (DOC_PREFIX + uuid.uuid4().hex[:8].upper()),
        "title": _clean_title(title),
        "body": body or "",
        "created_at": now,
        "updated_at": now,
    }


def _docs():
    return [d for d in store.docs_range(DOC_PREFIX, DOC_PREFIX + "~")
            if str(d.get("id", "")).startswith(DOC_PREFIX)]


def _get_doc(doc_id):
    if not doc_id or not doc_id.startswith(DOC_PREFIX):
        return None
    doc = store.get(doc_id)
    if doc and str(doc.get("id", "")).startswith(DOC_PREFIX):
        return doc
    return None


def _summary(doc):
    body = doc.get("body") or ""
    return {
        "id": doc["id"],
        "title": doc.get("title") or "Untitled",
        "created_at": doc.get("created_at"),
        "updated_at": doc.get("updated_at"),
        "words": len(body.split()),
    }


# ── Document API ───────────────────────────────────────────────────────────
@app.route("/api/gds/documents", methods=["GET"])
def list_documents():
    with _LOCK:
        docs = sorted(_docs(), key=lambda d: (d.get("updated_at") or "", d.get("id") or ""),
                      reverse=True)
        return jsonify({"documents": [_summary(d) for d in docs]})


@app.route("/api/gds/documents", methods=["POST"])
def create_document():
    data = request.get_json(silent=True) or {}
    body = data.get("body") or ""
    if not isinstance(body, str):
        return jsonify({"error": "body must be a string"}), 400
    title = data.get("title")
    if title is not None and not isinstance(title, str):
        return jsonify({"error": "title must be a string"}), 400
    if title is None or not title.strip():
        title = _title_from_body(body)
    doc = _new_doc(title=title, body=body)
    with _LOCK:
        store.put(doc)
    return jsonify(doc), 201


@app.route("/api/gds/documents/<doc_id>", methods=["GET"])
def get_document(doc_id):
    with _LOCK:
        doc = _get_doc(doc_id)
        if not doc:
            return jsonify({"error": "no such document"}), 404
        return jsonify(doc)


@app.route("/api/gds/documents/<doc_id>", methods=["PUT"])
def update_document(doc_id):
    data = request.get_json(silent=True) or {}
    if "title" in data and not isinstance(data.get("title"), str):
        return jsonify({"error": "title must be a string"}), 400
    if "body" in data and not isinstance(data.get("body"), str):
        return jsonify({"error": "body must be a string"}), 400
    with _LOCK:
        doc = _get_doc(doc_id)
        if not doc:
            return jsonify({"error": "no such document"}), 404
        if "title" in data:
            doc["title"] = _clean_title(data.get("title"))
        if "body" in data:
            doc["body"] = data.get("body") or ""
            if "title" not in data and (doc.get("title") or "") in ("", "Untitled"):
                doc["title"] = _title_from_body(doc["body"])
        doc["updated_at"] = now_iso()
        store.put(doc)
        return jsonify(doc)


@app.route("/api/gds/documents/<doc_id>", methods=["DELETE"])
def delete_document(doc_id):
    with _LOCK:
        doc = _get_doc(doc_id)
        if not doc:
            return jsonify({"error": "no such document"}), 404
        store.delete(doc_id)
    return jsonify({"deleted": doc_id})


# ── Static ─────────────────────────────────────────────────────────────────
@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.route("/<path:path>")
def static_files(path):
    return send_from_directory(app.static_folder, path)


if __name__ == "__main__":
    port = int(os.environ.get("GDS_PORT", "5032"))
    print("GDS — General Document System")
    print(f"   Open: http://localhost:{port}")
    app.run(debug=True, port=port, host="0.0.0.0")
