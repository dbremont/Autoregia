"""
Agency Grounding System (AGS) — the grounding substrate.

Mounted at ``/ags/`` by the unified server. The written corpus is a small
library: a paginated index of note cards, then one page per policy. The
grounding engine itself is still a model; the policy corpus it declares is here.

    GET /ags/                         the AGS index (note cards; viewport-fit)
    GET /ags/?q=…                     search titles, summaries, tags, and text
    GET /ags/policy/<slug>            a policy chapter (standalone document)
    GET /ags/policy/<slug>/source     the chapter's markdown source
    GET /ags/api/index                the corpus index (metadata + plain text)
    GET /ags/assets/<path>            images referenced by a chapter
    GET /ags/policies/<name>.html     301 → /ags/policy/<name>
    GET /ags/notes/…                  301 → the canonical chapter or index

The notes are files on disk (``notes/``) and are never written by this server:
the reader displays them, the repository owns their history.
"""
import os
import re
import sys

from flask import (
    Flask, abort, jsonify, redirect, render_template, request, send_file,
)
from markupsafe import Markup, escape as markup_escape

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import notes_index  # noqa: E402  (module-local helper)

app = Flask(
    __name__,
    static_folder=os.path.join(HERE, "static"),
    static_url_path="/static",
    template_folder=HERE,
)

# Every policy page that existed before the markdown corpus; old links and
# bookmarks keep working.
POLICY_SLUGS = (
    "charter", "principles", "values", "commitments",
    "health", "learning", "conduct",
)


def _policies():
    return notes_index.policy_files()


def _index_documents():
    """The index lists documents lexicographically, independent of the
    chapter reading order kept for the previous/next pager."""
    return sorted(_policies(), key=lambda n: (n["title"].lower(), n["slug"]))


def _autocomplete_documents():
    """Metadata for the search autocomplete (the same set as the cards)."""
    return [{
        "slug": n["slug"],
        "title": n["title"],
        "summary": n["summary"],
        "meta": [tag.replace("-", " ").title() for tag in n["tags"][1:]],
        "keywords": n.get("keywords", []),
    } for n in _index_documents()]


@app.template_filter("mark_terms")
def mark_terms(value, terms):
    """Escape text and mark search terms in gold (search results only)."""
    escaped = str(markup_escape(str(value or "")))
    terms = [term for term in (terms or []) if term]
    if not terms:
        return Markup(escaped)
    pattern = re.compile(
        "(" + "|".join(re.escape(term) for term in terms) + ")",
        re.IGNORECASE,
    )
    return Markup(pattern.sub(r"<mark>\1</mark>", escaped))


@app.route("/")
def ags_index():
    query = (request.args.get("q") or "").strip()[:80]
    if query:
        notes = [
            dict(note, match=match)
            for note, match in notes_index.search_policies(query)
        ]
    else:
        notes = _index_documents()
    return render_template(
        "index.html",
        notes=notes,
        query=query,
        search_terms=notes_index.search_terms(query),
        autocomplete_documents=_autocomplete_documents(),
    )


@app.route("/policy/")
def policy_root():
    return redirect("/ags/", code=301)


@app.route("/policy/<slug>")
def policy_chapter(slug):
    policies = _policies()
    note = next((n for n in policies if n["slug"] == slug), None)
    if note is None:
        abort(404)

    source = notes_index.read_note(note["path"])
    if source is None:
        abort(404)
    _meta, body = notes_index.parse_front_matter(source)
    body = notes_index.body_without_title(body)

    position = policies.index(note)
    prev_note = policies[position - 1] if position > 0 else None
    next_note = policies[position + 1] if position + 1 < len(policies) else None
    display_tags = [tag for tag in note["tags"] if tag != "policy"]

    return render_template(
        "chapter.html",
        note=note,
        note_data={"body": body},
        group_label=notes_index.group_label(notes_index.group_of(note)),
        display_tags=display_tags,
        prev=prev_note,
        next=next_note,
    )


@app.route("/policy/<slug>/source")
def policy_source(slug):
    note = notes_index.find_policy(slug)
    if note is None:
        abort(404)
    path = notes_index.resolve_note(note["path"])
    if path is None:
        abort(404)
    return send_file(
        path,
        mimetype="text/markdown",
        conditional=True,
        max_age=0,
    )


@app.route("/api/index")
def corpus_index():
    response = jsonify(notes_index.build_index())
    response.headers["Cache-Control"] = "no-cache"
    return response


@app.route("/assets/<path:rel>")
def corpus_asset(rel):
    path = notes_index.resolve_asset(rel)
    if path is None:
        abort(404)
    return send_file(path, conditional=True, max_age=300)


@app.errorhandler(404)
def not_found(_error):
    return render_template("404.html"), 404


# ── legacy URLs ───────────────────────────────────────────────
@app.route("/notes")
@app.route("/notes/")
def notes_legacy():
    path = request.args.get("p", "")
    if path == "index.md":
        return redirect("/ags/", code=301)
    if path.startswith("policy/") and path.endswith(".md"):
        slug = path[len("policy/"):-3]
        if slug in POLICY_SLUGS:
            return redirect(f"/ags/policy/{slug}", code=301)
    return redirect("/ags/", code=301)


@app.route("/notes/api/index")
def notes_index_legacy():
    return redirect("/ags/api/index", code=301)


@app.route("/notes/raw/<path:rel>")
def notes_raw_legacy(rel):
    if rel.startswith("policy/") and rel.endswith(".md"):
        slug = rel[len("policy/"):-3]
        if slug in POLICY_SLUGS:
            return redirect(f"/ags/policy/{slug}/source", code=301)
    abort(404)


@app.route("/notes/assets/<path:rel>")
def notes_asset_legacy(rel):
    return redirect(f"/ags/assets/{rel}", code=301)


@app.route("/policies")
@app.route("/policies/")
def policies_root():
    return redirect("/ags/", code=301)


@app.route("/policies/<path:name>")
def policies_legacy(name):
    slug = name[:-5] if name.endswith(".html") else None
    if slug in POLICY_SLUGS:
        return redirect(f"/ags/policy/{slug}", code=301)
    abort(404)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5095, debug=True)
