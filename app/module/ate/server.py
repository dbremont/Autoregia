"""
Agent Toolbox Ecosystem (ATE) — the tools an agent uses to get work done.

Each tool provides a specific capability, extending what the agent can
accomplish. ATE is not an organ of the control loop itself: it is the
toolbox the agent opens when work must actually be done. Each tool is a
complete Flask sub-app that lives in ``tool/<id>/`` and is mounted here under
``/tool/<id>/``; the unified server (``app/app.py``) mounts ATE at
``/ate/``, so a tool's final URLs are ``/ate/tool/<id>/...``.

    /ate/               toolbox index (plate listing the tools)
    /ate/api/tools      machine-readable tool registry
    /ate/tool/gss/...   General Scratchpad System
    /ate/tool/market-research/...   projects/fin-research/public static site

Adding a tool: create ``tool/<id>/`` with a ``server.py`` exposing a Flask
``app``, then add one entry to ``TOOLS`` (the mount is derived from it).
External projects live as git submodules under ``projects/<id>/public/`` and
are served read-only from there by the generic static-project adapter.

Run (standalone):  python3 ate/server.py
Mounted (unified): served under /ate/ by ../../app.py
"""
import importlib.util
import os
import sys
from urllib.parse import urlsplit, urlunsplit

from flask import Flask, abort, jsonify, redirect, request, send_from_directory

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
PROJECTS_ROOT = os.path.join(REPO_ROOT, "projects")


def _load_tool(module_name, rel_path):
    """Import a tool's server.py and return its Flask ``app``.

    Mirrors app/app.py's loader: the module is registered in ``sys.modules``
    before execution so Flask's ``root_path`` detection resolves the tool's
    own directory (otherwise ``static_folder`` would point at module/).
    """
    spec = importlib.util.spec_from_file_location(
        module_name, os.path.join(HERE, rel_path))
    mod = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = mod
    spec.loader.exec_module(mod)
    return mod.app


def _static_project_dir(tool_id):
    """Return ``projects/<id>/public`` when it is a servable static site."""
    root = os.path.join(PROJECTS_ROOT, tool_id, "public")
    return root if os.path.isfile(os.path.join(root, "index.html")) else None


def _load_static_project(module_name, site_root):
    """Serve a converted external project's ``public/`` tree read-only.

    Directories resolve to their ``index.html`` with a trailing-slash
    redirect so relative assets inside the page keep resolving correctly.
    ``send_from_directory``/realpath checks prevent path traversal.
    """
    site = Flask(module_name, static_folder=None)
    root_real = os.path.realpath(site_root)

    @site.route("/")
    def project_index():
        return send_from_directory(site_root, "index.html")

    @site.route("/<path:path>")
    def project_path(path):
        full = os.path.realpath(os.path.join(site_root, path))
        if full != root_real and not full.startswith(root_real + os.sep):
            abort(404)
        if os.path.isdir(full):
            if not request.path.endswith("/"):
                parts = urlsplit(request.url)
                return redirect(urlunsplit(
                    (parts.scheme, parts.netloc, parts.path + "/", parts.query, "")))
            return send_from_directory(full, "index.html")
        if not os.path.isfile(full):
            abort(404)
        return send_from_directory(site_root, path)

    return site


# The tool registry — one entry per tool under tool/. ``href`` is the final
# URL under the unified server; ``vsm`` names the VSM role the tool serves.
TOOLS = [
    {
        "id": "ctes",
        "name": "Computation Task Execution System",
        "summary": ("The task register and its management: handles — "
                    "self-contained Python packages with a full lifecycle — "
                    "task specs that bind to them, a synchronous run journal "
                    "with per-run code provenance, audit, and settings. "
                    "Queues and scheduling pending."),
        "vsm": "Toolbox — Task Execution",
        "icon": "workflow",
        "category": "Tasks",
        "href": "/ate/tool/ctes/",
    },
    {
        "id": "css",
        "name": "Computation Scheduling System",
        "summary": ("The scheduler and run ledger: recurring and manual "
                    "schedules, leases and backoff, durable run history, and an "
                    "audit trail. WOS source sweeps and IVS reconciliation run here."),
        "vsm": "Toolbox — Scheduling",
        "icon": "calendar",
        "category": "Scheduling",
        "href": "/ate/tool/css/",
    },
    {
        "id": "acms",
        "name": "Cluster Monitoring System",
        "summary": ("The observability surface of the cluster: Autoregia, "
                    "CouchDB, Redis, Nitter and Redlib read through a read-only "
                    "Docker socket and their own service APIs. One root-cause "
                    "incident per node, symptoms collapsed underneath."),
        "vsm": "Toolbox — Observability",
        "icon": "network",
        "category": "Observability",
        "href": "/ate/tool/acms/",
    },
    {
        "id": "sopcs",
        "name": "Standard Operating Procedure Catalog System",
        "summary": ("The catalog of written procedure: markdown SOPs with a "
                    "lifecycle (draft → active → deprecated), full-text and "
                    "semantic search, reading time and heading outlines, and "
                    "figures stored as CouchDB attachments. Every mutation "
                    "audited."),
        "vsm": "Toolbox — Procedure Knowledge",
        "icon": "book-open",
        "category": "Procedure",
        "href": "/ate/tool/sopcs/",
    },
    {
        "id": "gss",
        "name": "General Scratchpad System",
        "summary": ("The general working surface: a list of persistent "
                    "markdown + LaTeX scratchpads with write/split/preview, "
                    "drag-to-reorder, metrics, and per-page share links (view or edit). "
                    "Not a record store: records live in MAD, knowledge in PKS, "
                    "action in AOOS."),
        "vsm": "Toolbox — Working Surface",
        "icon": "pencil-line",
        "category": "Surface",
        "href": "/ate/tool/gss/",
    },
    {
        "id": "gds",
        "name": "General Document System",
        "summary": ("A small Markdown + LaTeX document editor for work-item "
                    "documents: a flat document list, Write/Split/Preview, "
                    "autosave, and AOOS action links. No rail, shares, or "
                    "checkpoints — working documents, not scratchpads."),
        "vsm": "Toolbox — Working Documents",
        "icon": "file-text",
        "category": "Surface",
        "href": "/ate/tool/gds/",
    },
    {
        "id": "gcal",
        "name": "General Connector Abstraction Layer",
        "summary": ("The connector manager: a registry of connector "
                    "definitions, the use-driven connection lifecycle "
                    "(connect, test, disconnect, reconnect), and the "
                    "execution gateway with per-run evidence. Six live "
                    "connectors (http, rss, github, couchdb, files, smtp); "
                    "OAuth2 and notion pending."),
        "vsm": "Toolbox — Connectors",
        "icon": "plug",
        "category": "Connectors",
        "href": "/ate/tool/gcal/",
    },
    {
        "id": "sarl",
        "name": "Sistema Asistencia de Revisión Lingüística",
        "summary": ("A design plate, not yet implemented: the intended "
                    "workflow is a markdown document under declared criteria, "
                    "an explicit review step raising evidence-cited findings "
                    "from deterministic packs, dispositions, and an Apply that "
                    "composes the corrected text beside a change log. The "
                    "LanguageTool engine stays dormant until configured."),
        "vsm": "Toolbox — Language Review",
        "icon": "message-square",
        "category": "Language",
        "href": "/ate/tool/sarl/",
    },
    {
        # External project: git submodule at projects/fin-research,
        # converted to the shared /ui/ layer and mounted from public/.
        # ``project`` keeps the public URL id stable across directory renames.
        "id": "market-research",
        "project": "fin-research",
        "name": "Market Research",
        "summary": ("Toolbox, Research, Systems and Datasets — the external "
                    "market research site: a price series goes in, "
                    "understanding comes out."),
        "vsm": "Toolbox — Market Study",
        "icon": "trending-up",
        "category": "Research",
        "href": "/ate/tool/market-research/",
    },
]

# External project entries appear only when their submodule is checked out;
# CI/deploy clones omit projects/fin-research, so the registry must not
# advertise a mount that is not there.
TOOLS = [
    t for t in TOOLS
    if not t.get("project") or _static_project_dir(t["project"])
]

app = Flask(__name__, static_folder=None)


# ── tool mounting: /tool/<id>/* → tool/<id>/server.py ──────────────────────
class _ToolMount:
    """Mount tool apps under ``/tool/<id>``.

    Same contract as app/app.py's ``_SubsystemMount``: a bare prefix
    (``/tool/ctes``) 302-redirects to the trailing-slash URL so relative
    references inside the tool resolve against ``/tool/<id>/``.
    """

    def __init__(self, root_wsgi, mounts):
        self.root = root_wsgi
        # Longest prefix first so a shorter prefix never shadows a longer one.
        self.mounts = sorted(mounts.items(), key=lambda kv: len(kv[0]), reverse=True)

    def __call__(self, environ, start_response):
        path = environ.get("PATH_INFO", "") or "/"
        for tool_id, sub in self.mounts:
            mount = "/tool/" + tool_id
            if path == mount:
                prefix = (environ.get("SCRIPT_NAME") or "") + mount
                start_response("302 Found", [("Location", prefix + "/")])
                return [b""]
            if path.startswith(mount + "/"):
                environ["SCRIPT_NAME"] = (environ.get("SCRIPT_NAME") or "") + mount
                environ["PATH_INFO"] = path[len(mount):] or "/"
                return sub(environ, start_response)
        return self.root(environ, start_response)


def _mounted_tools():
    """Registry entries that have a ``tool/<id>/server.py`` or external
    ``projects/<id>/public/`` static site to mount."""
    mounts = {}
    for t in TOOLS:
        rel = f"tool/{t['id']}/server.py"
        if os.path.isfile(os.path.join(HERE, rel)):
            mounts[t["id"]] = _load_tool(f"ate_tool_{t['id']}", rel)
            continue
        site_root = _static_project_dir(t.get("project") or t["id"])
        if site_root:
            mounts[t["id"]] = _load_static_project(f"ate_tool_{t['id']}", site_root)
    return mounts


app.wsgi_app = _ToolMount(app.wsgi_app, _mounted_tools())


# ── ATE's own routes ────────────────────────────────────────────────────────
@app.route("/api/tools")
def api_tools():
    """The machine-readable toolbox registry."""
    return jsonify({"system": "ATE", "tools": TOOLS})


@app.route("/tool/jobs")
@app.route("/tool/jobs/")
@app.route("/tool/jobs/<path:path>")
def legacy_jobs(path=""):
    return redirect(request.script_root + "/tool/css/" + path, code=302)


@app.route("/tool/acims")
@app.route("/tool/acims/")
@app.route("/tool/acims/<path:path>")
def legacy_acms(path=""):
    """ACIMS was renamed to ACMS; old tool links keep working."""
    return redirect(request.script_root + "/tool/acms/" + path, code=302)


@app.route("/index.html")
def index_html():
    """Canonical alias: /ate/index.html is what people type and bookmark."""
    return redirect(request.script_root + "/", code=302)


@app.route("/")
def index():
    return send_from_directory(os.path.join(HERE, "static"), "index.html")


if __name__ == "__main__":
    port = int(os.environ.get("ATE_PORT", "5020"))
    print("ATE — Agent Toolbox Ecosystem")
    for t in TOOLS:
        print(f"   /tool/{t['id']:<7} {t['name']}")
    print(f"   Open: http://localhost:{port}")
    app.run(debug=True, port=port, host="0.0.0.0")
