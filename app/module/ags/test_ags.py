"""Tests for AGS — the policy note index and the read-only chapter corpus.

No CouchDB and no writes: the corpus is files on disk. These tests pin the
simple index contract — a viewport-fit note-card index, clean chapter URLs,
an ordered chapter pager, markdown source limited to the corpus root, and
legacy URLs redirected.
"""
import importlib.util
import os
import re
import sys
from html import escape
from urllib.parse import urlparse

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location(
    "ags_server", os.path.join(HERE, "server.py"))
srv = importlib.util.module_from_spec(_spec)
sys.modules["ags_server"] = srv
_spec.loader.exec_module(srv)

notes_index = srv.notes_index


@pytest.fixture()
def client():
    srv.app.config.update(TESTING=True)
    with srv.app.test_client() as c:
        yield c


@pytest.fixture(scope="module")
def index():
    return notes_index.build_index()


@pytest.fixture(scope="module")
def policies(index):
    return notes_index.policy_files(index)


def test_contents_is_a_notes_index(client, policies):
    r = client.get("/")
    assert r.status_code == 200
    body = r.get_data(as_text=True)
    assert "The grounding substrate" in body
    assert "<h1>Agency <em>Grounding</em> System</h1>" in body
    assert 'class="ags-masthead"' in body
    assert "policy-masthead" not in body
    assert "ags-topnav" in body
    assert 'class="ags-mark"' in body
    assert 'class="ags-context"' in body
    assert '>AGS</a>' in body
    assert 'class="links"' not in body
    assert body.count('<a class="note-card') == len(policies) == 7
    assert body.count('<a class="note-card is-apex"') == 1
    assert body.count('class="note-card-icon"') == len(policies)
    for note in policies:
        assert f'/ags/policy/{note["slug"]}' in body
    assert 'class="ags-footer"' in body
    assert 'class="ags-footer-brand" href="/index.html"' in body
    assert 'class="ags-footer-links"' in body
    assert 'href="/about.html">About</a>' in body
    assert 'href="/docs.html">Docs</a>' in body
    assert "plate-footer" not in body
    assert body.index('class="ags-masthead"') < body.index('class="ags-search"') < body.index('class="note-grid"')
    titles = [note["title"] for note in sorted(
        policies, key=lambda n: (n["title"].lower(), n["slug"]))]
    positions = [body.index(escape(title)) for title in titles]
    assert positions == sorted(positions)
    assert 'name="q"' in body
    assert '/ags/static/js/search.js' in body
    assert 'id="agsDocsData"' in body
    assert 'role="combobox"' in body
    assert 'id="agsSearchList"' in body
    assert "The Constitution" not in body
    assert "Domain Policy" not in body
    assert "Start here" not in body
    assert "policy-row" not in body
    assert "policy-lead" not in body
    assert "/ags/notes/" not in body
    assert "notes live" not in body
    assert "Open →" not in body


def test_index_paginates_in_the_browser_not_on_the_server(client):
    body = client.get("/").get_data(as_text=True)
    assert 'data-note-grid' in body
    assert 'data-note-pager' in body
    assert 'data-page-prev' in body
    assert 'data-page-next' in body
    assert 'data-page-status' in body
    assert '/ags/static/js/index.js' in body
    assert "Page 1 of" not in body
    assert "?page=" not in body

    same = client.get("/?page=2")
    assert same.status_code == 200
    assert same.get_data(as_text=True).count('<a class="note-card') == 7


def test_search_matches_body_text(client):
    body = client.get("/?q=sleep").get_data(as_text=True)
    assert body.count('class="note-card"') == 1
    assert "document for" in body
    assert "Health Policy" in body
    assert "<mark>sleep</mark>" in body


def test_search_matches_tags(client):
    body = client.get("/?q=@health").get_data(as_text=True)
    assert body.count('class="note-card"') == 1
    assert "Health Policy" in body
    assert 'value="@health"' in body


def test_search_highlights_titles(client):
    body = client.get("/?q=health").get_data(as_text=True)
    assert "<mark>Health</mark> Policy" in body
    assert "documents for" in body


def test_search_empty_state(client):
    body = client.get("/?q=zzzz").get_data(as_text=True)
    assert 'class="note-card"' not in body
    assert "No documents match" in body
    assert "documents for" in body
    assert 'href="/ags/">Clear search</a>' in body


def test_contents_uses_front_matter_summaries(client, policies):
    body = client.get("/").get_data(as_text=True)
    for note in policies:
        assert escape(note["summary"]) in body


def test_policy_index_is_clean_and_grouped(index, policies):
    assert index["count"] == len(policies) == 7
    assert index["tags"]["policy"] == 7
    assert "index.md" not in [f["path"] for f in index["files"]]
    groups = {f["group"] for f in policies}
    assert groups == {"constitution", "domain"}
    for note in policies:
        assert note["slug"]
        assert note["path"].startswith("policy/")
        assert note["tags"][0] == "policy"
    assert [f["slug"] for f in policies] == [
        "charter", "principles", "values", "commitments",
        "health", "learning", "conduct",
    ]


def test_index_api(client, index):
    r = client.get("/api/index")
    assert r.status_code == 200
    payload = r.get_json()
    assert payload["count"] == index["count"] == 7
    assert payload["tags"]["policy"] == 7
    assert all("slug" in f and "group" in f for f in payload["files"])
    assert "no-cache" in r.headers.get("Cache-Control", "")


def test_every_chapter_is_a_page(client, policies):
    for note in policies:
        r = client.get(f'/policy/{note["slug"]}')
        assert r.status_code == 200, note["slug"]
        body = r.get_data(as_text=True)
        assert escape(note["title"]) in body
        assert escape(note["summary"]) in body
        assert 'id="agsNoteData"' in body
        assert 'href="/about.html">About</a>' in body
        assert 'href="/docs.html">Docs</a>' in body
        assert "?p=" not in body
        assert "raw .md" not in body
        assert "@policy" not in body


def test_chapter_pager_follows_order(client):
    charter = client.get("/policy/charter").get_data(as_text=True)
    assert '/ags/policy/principles' in charter
    assert "Previous" not in charter

    conduct = client.get("/policy/conduct").get_data(as_text=True)
    assert '/ags/policy/learning' in conduct
    assert "Next" not in conduct


def test_chapter_source_is_markdown_only(client):
    r = client.get("/policy/charter/source")
    assert r.status_code == 200
    assert r.headers["Content-Type"].startswith("text/markdown")
    assert b"# Personal Charter" in r.data

    for bad in (
        "/policy/nope/source",
        "/policy/charter/source/../server.py",
        "/assets/server.py",
    ):
        assert client.get(bad).status_code == 404, bad


def test_legacy_urls_redirect(client):
    assert client.get("/notes/").headers["Location"].endswith("/ags/")
    assert client.get("/notes/?p=policy/charter.md").headers["Location"].endswith(
        "/ags/policy/charter")
    assert client.get("/notes/?p=index.md").headers["Location"].endswith("/ags/")
    assert client.get("/notes/?dir=policy").headers["Location"].endswith("/ags/")
    assert client.get("/notes/api/index").headers["Location"].endswith(
        "/ags/api/index")
    assert client.get("/notes/raw/policy/charter.md").headers["Location"].endswith(
        "/ags/policy/charter/source")
    assert client.get("/notes/assets/nope.png").headers["Location"].endswith(
        "/ags/assets/nope.png")

    for slug in srv.POLICY_SLUGS:
        r = client.get(f"/policies/{slug}.html")
        assert r.status_code == 301
        assert r.headers["Location"].endswith(f"/ags/policy/{slug}")
    assert client.get("/policies/").headers["Location"].endswith("/ags/")
    assert client.get("/policies/nope.html").status_code == 404
    assert client.get("/policies/thresholds.json").status_code == 404


def test_unknown_chapter_has_a_policy_404(client):
    r = client.get("/policy/not-a-policy")
    assert r.status_code == 404
    assert "Chapter not found" in r.get_data(as_text=True)


def test_note_links_resolve(index, policies):
    slugs = {f["slug"] for f in policies}
    paths = {f["path"] for f in index["files"]}
    link_re = re.compile(r"(?<!!)\[[^\]]*\]\(([^)\s]+)\)")
    for note in policies:
        raw = notes_index.read_note(note["path"])
        assert raw is not None
        base = note["dir"]
        for href in link_re.findall(raw):
            if href.startswith(("http://", "https://", "mailto:", "#")):
                continue
            parsed = urlparse(href)
            if parsed.path.startswith("/ags/policy/"):
                assert parsed.path[len("/ags/policy/"):] in slugs, (
                    f"{note['path']} -> {href}")
            elif parsed.path.endswith(".md"):
                parts = ([p for p in base.split("/") if p] +
                         [p for p in parsed.path.split("/") if p])
                out = []
                for seg in parts:
                    if seg == ".":
                        continue
                    if seg == "..":
                        out.pop()
                    else:
                        out.append(seg)
                target = "/".join(out)
                assert target in paths, f"{note['path']} -> {href}"


def test_assets_are_images_only(client):
    assert client.get("/assets/nope.png").status_code == 404
    assert client.get("/assets/ags.css").status_code == 404


def test_ags_assets_exist():
    for rel in (
        os.path.join("static", "css", "ags.css"),
        os.path.join("static", "js", "chapter.js"),
        os.path.join("static", "js", "index.js"),
        os.path.join("static", "js", "search.js"),
        "index.html",
        "chapter.html",
        "404.html",
    ):
        assert os.path.isfile(os.path.join(HERE, rel)), rel
