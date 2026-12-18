"""
Autoregia — unified application server.

A single entry point that composes every sub-system (MAD, PKTS, PTOCS, AGS,
AOOS) under path prefixes on one port. Each sub-system keeps its own Flask
app and static assets; this module loads them and mounts them via a small
WSGI dispatcher, and serves the Autoregia landing page plus a unified API
index at the root.

    /            landing page (Autoregia index)
    /api/        unified index of sub-systems
    /mad/...     Memory Aid System (MAD)           (VSM System 1 — Perception)
    /pkts/...    Personal Keyword Tracking System  (Perception / audit)
    /pwts/...   Personal Workstation Tracking System  (Accounting / audit)
    /wos/...   World Observation System  (Perception — external world)
    /gis/...     General Index (Situation Model)
    /aoos/...    Agent Operation Organization System (System 1 — Operations)
    /ate/...     Agent Toolbox Ecosystem — the tools an agent uses to get work done (/ate/tool/ctes …)
    /acsms/...   Agent Capability Self Management System  (substrate — capability growth)
    /ags/...     Agency Grounding System — AGS index + read-only chapter reader
    /gwob/...    General World and Self Observation System gateway (over WOS, PKTS, PWTS)
    /pks/...     Personal Knowledge System — Naturgnosis Index (Agent Knowledge substrate)

Sub-systems are not independent apps: they are functional organs of one
system, surfaced here through one router.

Run:   python3 app.py
Open:  http://localhost:8080
"""
import hashlib
import importlib.util
import os
import sys

from dotenv import load_dotenv
from flask import Flask, Response, jsonify, redirect, render_template_string, request, send_from_directory

ROOT = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(ROOT)  # repository root: docs, spec, img/ live here

# Load repo-local defaults (.env is git-ignored). Loaded before any sub-system
# import: storage/couchdb_store.py reads its config from the environment at
# import time. Existing environment variables are not overridden, so real env
# vars still win. In the container the Makefile deploy targets mount this
# file at /srv/.env, which this path resolves to as well.
load_dotenv(os.path.join(REPO, ".env"))

DEFAULT_PORT = int(os.environ.get("AUTOREGIA_PORT", "8080"))

app = Flask(__name__, static_folder=None)


# ── load each sub-system's Flask app from its server.py ─────────────────────
def _load_app(module_name, server_rel_path):
    """Import a sub-system's server.py and return its Flask ``app`` object.

    The module is registered in ``sys.modules`` before execution so that
    Flask's ``root_path`` detection resolves each tool's directory correctly
    (otherwise ``app.static_folder`` would point at the repo root).
    """
    spec = importlib.util.spec_from_file_location(
        module_name, os.path.join(ROOT, server_rel_path))
    mod = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = mod
    spec.loader.exec_module(mod)
    _install_error_handlers(mod.app)
    return mod.app


# ── branded error surfaces (404 / 500) ──────────────────────────────────────
_ERROR_PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{ title }} — Autoregia</title>
<link rel="stylesheet" href="/ui/css/tokens.css">
<link rel="stylesheet" href="/ui/css/fonts.css">
<link rel="stylesheet" href="/ui/css/standalone.css">
<link rel="stylesheet" href="/ui/css/base.css">
<style>
  body { min-height: 100vh; display: grid; place-items: center; padding: var(--space-8); background: var(--paper); }
  .wrap { max-width: 34rem; }
  .code { font-family: var(--font-mono); font-size: var(--text-2xs); letter-spacing: var(--tracking-widest);
          text-transform: uppercase; color: var(--gold-ink); }
  h1 { font-family: var(--font-display); font-size: var(--text-2xl); line-height: var(--leading-tight);
       letter-spacing: var(--tracking-tight); color: var(--ink-0); margin: var(--space-3) 0 var(--space-2); }
  p { color: var(--color-text-secondary); line-height: var(--leading-normal); max-width: 40ch; }
  .rule { width: 48px; height: 2px; background: var(--gold); margin: var(--space-5) 0; }
  a.home { display: inline-flex; align-items: center; min-height: var(--target-min); color: var(--oxford);
           font-size: var(--text-sm); text-underline-offset: 3px; }
</style>
</head>
<body>
  <main id="main" tabindex="-1" class="wrap">
    <div class="code">{{ code }}</div>
    <h1>{{ title }}</h1>
    <div class="rule"></div>
    <p>{{ message }}</p>
    <p><a class="home" href="/index.html">Return to Autoregia</a></p>
  </main>
</body>
</html>"""


def _wants_json():
    accept = request.accept_mimetypes.best or ""
    return request.path.startswith("/api/") or "/api/" in request.path or accept == "application/json"


def _handle_http_error(err):
    status = getattr(err, "code", 500) or 500
    if _wants_json():
        return jsonify(error=err.description if hasattr(err, "description") else "server error", status=status), status
    if status == 404:
        code, title, message = ("404 · not found", "Nothing here",
            "The address does not match a page or resource. Check the link, or return to the index.")
    elif status == 403:
        code, title, message = ("403 · forbidden", "That door is locked",
            "This resource is not available from this address.")
    elif status == 405:
        code, title, message = ("405 · method", "Not available that way",
            "The address exists but does not accept this request method.")
    else:
        code, title, message = (f"{status} · error", "Something went wrong",
            "The request could not be completed. Try again; if it persists, the page owner can check the server log.")
    html = render_template_string(_ERROR_PAGE, code=code, title=title, message=message)
    return Response(html, status=status, mimetype="text/html")


def _install_error_handlers(flask_app):
    for code in (403, 404, 405, 500):
        flask_app.register_error_handler(code, _handle_http_error)


_install_error_handlers(app)


# (url-prefix, human name, server.py path). Prefixes are also baked into each
# tool's static assets, so renaming one here requires re-running the asset
# prefixing pass (see support/tools/prefix_assets.py).
SUBSYSTEMS = [
    ("mad", "Memory Aid System", "module/mad/server.py"),
    ("pkts", "Personal Keyword Tracking System", "module/pkts/server.py"),
    ("pwts", "Personal Workstation Tracking System", "module/pwts/server.py"),
    ("wos", "World Observation System", "module/wos/server.py"),
    ("gis", "General Index System", "module/gis/server.py"),
    ("ags", "Agency Grounding System", "module/ags/server.py"),
    ("aoos", "Agent Operation Organization System", "module/aoos/server.py"),
    ("ate", "Agent Toolbox Ecosystem", "module/ate/server.py"),
    ("acsms", "Agent Capability Self Management System", "module/acsms/server.py"),
    ("loop", "The Loop — Control-Loop Dashboard", "module/loop/server.py"),
    ("pks", "Personal Knowledge System", "module/pks/server.py"),
]

MOUNTS = {prefix: _load_app(f"{prefix}_server", rel)
          for prefix, _, rel in SUBSYSTEMS}

if ROOT not in sys.path:
    sys.path.insert(0, ROOT)  # for ``from support...``
from support.situation import compose as compose_situation  # noqa: E402
from support.situation import compose_from_mounts, render_text  # noqa: E402


# ── root routes ─────────────────────────────────────────────────────────────
@app.route("/api/")
@app.route("/api")
def api_index():
    """Unified entry point: the catalogue of Autoregia's sub-systems."""
    return jsonify({
        "system": "Autoregia",
        "subsystems": [
            {"id": prefix, "name": name, "href": f"/{prefix}/"}
            for prefix, name, _ in SUBSYSTEMS
        ],
    })


@app.route("/api/situation")
def api_situation():
    """The Situation — a read-only brief about the agent, composed in-process
    from the sub-systems that hold information about it. ``?format=text``
    returns the same brief as plain text for an agent to read directly."""
    brief = compose_situation(compose_from_mounts(MOUNTS))
    if request.args.get("format") == "text":
        return Response(render_text(brief),
                        mimetype="text/plain; charset=utf-8")
    return jsonify(brief)


@app.route("/")
def index():
    return send_from_directory(ROOT, "index.html")


@app.route("/index.html")
def index_html():
    # Canonical alias for "/" — the context-chrome brand lockups link here
    # (a bare href="/" would be rewritten by support/tools/prefix_assets.py).
    return redirect("/")


@app.route("/about.html")
def about():
    return send_from_directory(ROOT, "about.html")


@app.route("/gwob/")
def gwob():
    # Gateway plate over the observation sub-systems (WOS, PKTS, PWTS).
    return send_from_directory(ROOT, "module/gwob/index.html")


@app.route("/gwob")
def gwob_redirect():
    return redirect("/gwob/")


@app.route("/img/<path:filename>")
def control_loop(filename):
    return send_from_directory(REPO, f"img/{filename}")


@app.route("/favicon.ico")
def favicon():
    # Browsers request this implicitly when a page carries no <link rel="icon">.
    return send_from_directory(os.path.join(REPO, "img"), "favicon.ico")


@app.route("/ui/<path:filename>")
def ui_assets(filename):
    # Shared design-system layer (tokens, fonts, base) — the single
    # source of truth served to every surface. See spec/ui.spec §11.2.
    # NOTE: prefix_assets.py must never learn the "ui" segment — /ui/
    # is global, not per-tool.
    base = os.path.join(ROOT, "support", "ui")
    full = os.path.normpath(os.path.join(base, filename))
    if not full.startswith(base + os.sep) or not os.path.isfile(full):
        return render_template_string(_ERROR_PAGE, code="404 · asset not found",
            title="Asset not found",
            message="The design-system asset does not exist. Reload the page; if it persists, the URL is stale."), 404
    resp = send_from_directory(base, filename)
    version = request.args.get("v", "")
    with open(full, "rb") as fh:
        digest = hashlib.md5(fh.read()).hexdigest()[:8]
    if version and version == digest:
        resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    else:
        resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.route("/docs.html")
def docs():
    return send_from_directory(ROOT, "docs.html")


@app.route("/settings.html")
def settings_page():
    return send_from_directory(ROOT, "settings.html")


# ── WSGI dispatcher: mount each tool under /<prefix>/ ───────────────────────
class _SubsystemMount:
    """Mount sub-apps at path prefixes.

    A bare prefix (``/mad``) is redirected to ``/mad/`` so that the sub-app's
    page is served at a directory URL; this keeps any relative references
    inside the tool resolving against ``/<prefix>/``.
    """

    def __init__(self, root_wsgi, mounts):
        self.root = root_wsgi
        # Longest prefix first so a shorter prefix never shadows a longer one.
        self.mounts = sorted(mounts.items(), key=lambda kv: len(kv[0]), reverse=True)

    def __call__(self, environ, start_response):
        path = environ.get("PATH_INFO", "") or "/"
        for prefix, sub in self.mounts:
            mount = "/" + prefix
            if path == mount:
                start_response("302 Found", [("Location", mount + "/")])
                return [b""]
            if path.startswith(mount + "/"):
                environ["SCRIPT_NAME"] = (environ.get("SCRIPT_NAME") or "") + mount
                environ["PATH_INFO"] = path[len(mount):] or "/"
                return sub(environ, start_response)
        return self.root(environ, start_response)


app.wsgi_app = _SubsystemMount(app.wsgi_app, MOUNTS)


if __name__ == "__main__":
    print("Autoregia — unified server")
    for prefix, name, _ in SUBSYSTEMS:
        print(f"   /{prefix:<7} {name}")
    print(f"   /api/    sub-system index")
    print(f"   Open: http://localhost:{DEFAULT_PORT}")
    app.run(debug=True, port=DEFAULT_PORT, host="0.0.0.0")
