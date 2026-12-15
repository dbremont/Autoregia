"""ATE external static-project mount smoke test.

Projects are git submodules under ``projects/<id>/public``; the ATE adapter
serves them read-only at ``/ate/tool/<id>/``. These tests need the
``market-research`` submodule checked out, so they skip in a bare clone.
"""
import importlib.util
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
SITE = ROOT / "projects/market-research/public"
pytestmark = pytest.mark.skipif(
    not (SITE / "index.html").is_file(),
    reason="projects/market-research submodule is not checked out",
)


def _server():
    path = Path(__file__).with_name("server.py")
    spec = importlib.util.spec_from_file_location("ate_static_test_server", path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def test_registry_mounts_market_research():
    server = _server()
    tool = next(t for t in server.TOOLS if t["id"] == "market-research")
    assert tool["href"] == "/ate/tool/market-research/"
    assert "market-research" in server._mounted_tools()

    payload = json.loads(server.app.test_client().get("/api/tools").data)
    entry = next(t for t in payload["tools"] if t["id"] == "market-research")
    assert entry["href"] == "/ate/tool/market-research/"


def test_static_index_and_assets_are_served():
    client = _server().app.test_client()
    index = client.get("/tool/market-research/")
    assert index.status_code == 200
    assert b"Market Research" in index.data
    assert b"/ui/css/tokens.css" in index.data

    css = client.get("/tool/market-research/main/styles.css")
    assert css.status_code == 200
    assert css.mimetype == "text/css"

    data = client.get("/tool/market-research/main/places.json")
    assert data.status_code == 200
    assert data.mimetype == "application/json"


def test_directory_redirects_and_missing_files_404():
    client = _server().app.test_client()
    bare = client.get("/tool/market-research")
    assert bare.status_code == 302
    assert bare.headers["Location"] == "/tool/market-research/"

    redirect = client.get("/tool/market-research/tool")
    assert redirect.status_code == 302
    assert redirect.headers["Location"].endswith("/tool/market-research/tool/")

    assert client.get("/tool/market-research/tool/").status_code == 200
    assert client.get("/tool/market-research/no-such-asset.js").status_code == 404
