"""Tests for AGS — the plate and the read-only notes corpus.

No CouchDB and no writes: the corpus is files on disk, and these tests pin the
navigator's contract — the index describes every note, raw serving is limited
to markdown inside the root, the old policy URLs still redirect, and every
relative link in a note resolves.

Run:  env/bin/python -m pytest app/module/ags/test_ags.py
"""
import importlib.util
import os
import re
import sys
from urllib.parse import parse_qs, urlparse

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


def test_plate_links_to_notes(client):
    r = client.get("/")
    assert r.status_code == 200
    body = r.get_data(as_text=True)
    assert "/ags/notes/" in body
    assert "/ags/policies/charter.html" not in body


def test_navigator_and_index(client, index):
    assert client.get("/notes/").status_code == 200
    r = client.get("/notes/api/index")
    assert r.status_code == 200
    payload = r.get_json()
    assert payload["count"] == index["count"] >= 8
    assert payload["tags"]["policy"] == 7
    assert payload["dirs"][""]["dirs"] == ["policy"]
    assert payload["dirs"]["policy"]["count"] == 7
    assert "no-cache" in r.headers.get("Cache-Control", "")


def test_notes_carry_tags_title_and_order(index):
    paths = [f["path"] for f in index["files"]]
    assert "index.md" in paths
    for f in index["files"]:
        assert f["path"].endswith(".md")
        assert f["title"]
        assert f["tags"], f["path"]
        assert f["words"] > 0
        assert isinstance(f["order"], int)
    policy = [f for f in index["files"] if "policy" in f["tags"]]
    assert len(policy) == 7
    for f in policy:
        assert f["tags"][0] == "policy"
        assert f["path"].startswith("policy/")


def test_raw_serves_markdown_only(client):
    r = client.get("/notes/raw/policy/charter.md")
    assert r.status_code == 200
    assert r.headers["Content-Type"].startswith("text/markdown")
    assert b"# Personal Charter" in r.data

    for bad in (
        "/notes/raw/policy/charter.html",
        "/notes/raw/policy",
        "/notes/raw/nope.md",
        "/notes/raw/../server.py",
        "/notes/raw/%2e%2e/server.py",
        "/notes/raw/..%2f..%2fserver.py",
    ):
        assert client.get(bad).status_code in (400, 404), bad


def test_assets_are_images_only(client):
    assert client.get("/notes/assets/nope.png").status_code == 404
    assert client.get("/notes/assets/notes.css").status_code == 404


def test_legacy_policy_urls_redirect(client):
    for slug in srv.POLICY_SLUGS:
        r = client.get(f"/policies/{slug}.html")
        assert r.status_code == 301
        loc = r.headers["Location"]
        assert loc.endswith(f"/ags/notes/?p=policy/{slug}.md")
    assert client.get("/policies/").headers["Location"].endswith(
        "/ags/notes/?dir=policy")
    assert client.get("/policies/nope.html").status_code == 404
    assert client.get("/policies/thresholds.json").status_code == 404


def test_every_note_is_reachable(client, index):
    for f in index["files"]:
        r = client.get(f"/notes/raw/{f['path']}")
        assert r.status_code == 200, f["path"]


def test_note_links_resolve(index):
    paths = {f["path"] for f in index["files"]}
    link_re = re.compile(r"(?<!!)\[[^\]]*\]\(([^)\s]+)\)")
    for f in index["files"]:
        raw = notes_index.read_note(f["path"])
        assert raw is not None
        base = f["dir"]
        for href in link_re.findall(raw):
            if href.startswith(("http://", "https://", "mailto:", "#")):
                continue
            parsed = urlparse(href)
            if parsed.path == "/ags/notes/" and "p" in parse_qs(parsed.query):
                target = parse_qs(parsed.query)["p"][0]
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
            else:
                continue
            assert target in paths, f"{f['path']} -> {href}"


def test_navigator_assets_exist():
    for rel in (
        os.path.join("static", "css", "notes.css"),
        os.path.join("static", "js", "notes.js"),
        "notes.html",
    ):
        assert os.path.isfile(os.path.join(HERE, rel)), rel
