"""
Agency Grounding System (AGS) — the grounding substrate.

Mounted at ``/ags/`` by the unified server. This module serves the AGS plate
and its written corpus: tagged markdown notes displayed by a read-only
navigator. The grounding engine itself is still a model; the policy corpus it
declares is live here.

    GET /ags/                         the AGS plate
    GET /ags/notes/                   the notes navigator (tree + reader)
                                      ?p=policy/charter.md  ?dir=policy  ?q=…
    GET /ags/notes/raw/<path>         a note's markdown source
    GET /ags/notes/api/index          the corpus index (tree + metadata + text)
    GET /ags/notes/assets/<path>      images referenced by notes
    GET /ags/policies/<name>.html     301 → /ags/notes/?p=policy/<name>.md
    GET /ags/policies/                301 → /ags/notes/?dir=policy

The notes are files on disk (``notes/``) and are never written by this server:
the navigator displays and searches them, the repository owns their history.
"""
import os
import sys

from flask import Flask, jsonify, redirect, send_file, send_from_directory

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import notes_index  # noqa: E402  (module-local helper)

app = Flask(
    __name__,
    static_folder=os.path.join(HERE, "static"),
    static_url_path="/static",
)

# Every policy page that existed before the markdown corpus; old links and
# bookmarks keep working.
POLICY_SLUGS = (
    "charter", "principles", "values", "commitments",
    "health", "learning", "conduct",
)


@app.route("/")
def plate():
    return send_from_directory(HERE, "index.html")


@app.route("/notes")
def notes_bare():
    return redirect("/ags/notes/", code=301)


@app.route("/notes/")
def notes():
    return send_from_directory(HERE, "notes.html")


@app.route("/notes/api/index")
def notes_index_json():
    response = jsonify(notes_index.build_index())
    response.headers["Cache-Control"] = "no-cache"
    return response


@app.route("/notes/raw/<path:rel>")
def notes_raw(rel):
    path = notes_index.resolve_note(rel)
    if path is None:
        return jsonify({"error": "not found"}), 404
    return send_file(
        path,
        mimetype="text/markdown",
        conditional=True,
        max_age=0,
    )


@app.route("/notes/assets/<path:rel>")
def notes_asset(rel):
    path = notes_index.resolve_asset(rel)
    if path is None:
        return jsonify({"error": "not found"}), 404
    return send_file(path, conditional=True, max_age=300)


@app.route("/policies")
@app.route("/policies/")
def policies_root():
    return redirect("/ags/notes/?dir=policy", code=301)


@app.route("/policies/<path:name>")
def policies_legacy(name):
    slug = name[:-5] if name.endswith(".html") else None
    if slug in POLICY_SLUGS:
        return redirect(f"/ags/notes/?p=policy/{slug}.md", code=301)
    return jsonify({"error": "not found"}), 404


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5095, debug=True)
