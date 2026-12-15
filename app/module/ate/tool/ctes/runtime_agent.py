"""CTES warm runtime agent — the heavy profile's task endpoint.

One long-lived container per heavy runtime profile. The image carries the
dependencies (for example ``requirements-semantic.txt``); the agent accepts
many task payloads and executes them in the same process, so a model or an
import graph is loaded once instead of once per task.

CTES does not give this container a Docker socket. It only receives work:

    POST /execute  {handle_id, entry_point, payload, timeout_s, network}
    GET  /health

The package directory is resolved under ``CTES_PACKAGES_DIR`` (default:
``packages/`` beside this file) and can never escape it. Execution uses the
same ``runner.py`` envelope contract as the light subprocess backend.
"""
from __future__ import annotations

import os
import re
import sys

from flask import Flask, jsonify, request

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import backends  # noqa: E402

PACKAGES_DIR = os.path.abspath(
    os.environ.get("CTES_PACKAGES_DIR") or os.path.join(_HERE, "packages"))
TOKEN = os.environ.get("CTES_RUNTIME_TOKEN", "")
PORT = int(os.environ.get("CTES_RUNTIME_PORT", "8099"))
_ID_RE = re.compile(r"^[a-z][a-z0-9-]{1,31}$")
_ENTRY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]*:[A-Za-z_][A-Za-z0-9_]*$")

app = Flask(__name__, static_folder=None)


def _authorized():
    if not TOKEN:
        return True
    return request.headers.get("X-CTES-Runtime-Token", "") == TOKEN


@app.get("/health")
def health():
    return jsonify({
        "ok": True,
        "service": "ctes-runtime",
        "packages_dir": PACKAGES_DIR,
        "token_required": bool(TOKEN),
    })


@app.get("/api/self")
def self_view():
    return jsonify({
        "runtime": os.environ.get("CTES_RUNTIME_NAME", "heavy"),
        "packages_dir": PACKAGES_DIR,
        "backends": backends.backend_info(),
    })


@app.post("/execute")
def execute_task():
    if not _authorized():
        return jsonify({"error": "unauthorized"}), 401
    body = request.get_json(force=True, silent=True) or {}
    handle_id = str(body.get("handle_id") or "").strip()
    entry_point = str(body.get("entry_point") or "").strip()
    if not _ID_RE.match(handle_id):
        return jsonify({"error": "invalid handle_id"}), 400
    if not _ENTRY_RE.match(entry_point):
        return jsonify({"error": "invalid entry_point"}), 400
    try:
        timeout_s = max(1, min(int(body.get("timeout_s") or 60), 600))
    except (TypeError, ValueError):
        return jsonify({"error": "timeout_s must be an integer"}), 400

    pkg_dir = os.path.realpath(os.path.join(PACKAGES_DIR, handle_id))
    root = os.path.realpath(PACKAGES_DIR)
    if pkg_dir != root and not pkg_dir.startswith(root + os.sep):
        return jsonify({"error": "handle path escapes the package root"}), 400
    if not os.path.isdir(pkg_dir):
        return jsonify({"error": f"handle code missing on disk ({handle_id})"}), 404

    outcome = backends.execute(
        pkg_dir, entry_point, body.get("payload") or {}, timeout_s,
        backend="subprocess", runtime=None, run_id=handle_id)
    return jsonify(outcome)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=PORT, threaded=True)
