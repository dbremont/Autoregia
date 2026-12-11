"""Guard: the user-facing reference pages must not expose internals.

Documentation and About are built as JS string templates in ``app.js``.
This test reads that source directly (no server, no CouchDB) and fails if
repository paths, storage-engine names, internal subsystem acronyms or
executor job codes leak back into the copy. It also pins the shape of the
pages: real second-level headings, and the purpose-built ``.doc-*``
components instead of the shared ``.kbd-grid`` table.
"""
from pathlib import Path

import pytest

APP_JS = Path(__file__).with_name("static") / "js" / "app.js"

FORBIDDEN = [
    # repository / filesystem
    "config/seed.json",
    "app/module",
    "spec/wos",
    ".md",
    # storage engine
    "CouchDB",
    "couchdb",
    "ddoc",
    "Mango",
    # implementation vocabulary
    "observational event",
    "poll spec",
    "adapter",
    # internal subsystems and gateways
    "VSM",
    "PBS",
    "GWOB",
    "PKTS",
    "PWTS",
    "CES",
    "CTES",
    # executor job codes
    "poll+persist",
    "zscore",
    "cooccur",
    "tokenize+count",
    "vader-score",
    "kmeans+label",
    "normalize+put",
    "format+post",
]


def _page_source() -> str:
    src = APP_JS.read_text(encoding="utf-8")
    start = src.index("WOS.docPage = function")
    end = src.index("WOS.bindMeta = function")
    return src[start:end]


@pytest.mark.parametrize("token", FORBIDDEN)
def test_reference_pages_do_not_leak(token):
    assert token not in _page_source(), (
        f"{token!r} is exposed on Documentation/About; move it to spec/ or a README")


def test_reference_pages_use_real_headings():
    body = _page_source()
    assert "<h4" not in body and "<h3" not in body
    assert 'class="doc-section"' in body


def test_reference_pages_drop_the_kbd_table():
    assert 'class="kbd-grid"' not in _page_source()


# ── the Observations sheet (static guards) ──────────────────────────────────
# The stream is a measured sheet, not a scrolling list: the page size comes
# from the viewport, the body text lives in a dialog, and the dead controls
# (a second sort, a second source select, a density toggle) stay dead.

SEARCH_JS = Path(__file__).with_name("static") / "js" / "search.js"
STORE_JS = Path(__file__).with_name("static") / "js" / "store.js"
WOS_CSS = Path(__file__).with_name("static") / "css" / "wos.css"
SERVER_PY = Path(__file__).with_name("server.py")
UI_JS = Path(__file__).resolve().parents[2] / "support" / "ui" / "js" / "ui.js"


def _js(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_stream_page_size_is_measured():
    src = _js(SEARCH_JS)
    assert "function fit()" in src and "WOS.Store.setPageSize(rows)" in src
    assert "ROW_MIN" in src and "ROW_MAX" in src
    assert "--obs-row-h" in _js(WOS_CSS)


def test_stream_rows_carry_no_body_text():
    src = _js(SEARCH_JS)
    assert 'class="obs-body"' not in src          # body belongs to the dialog
    assert "obs-modal-body" in src                # …where it is rendered
    assert 'class="obs-title"' in src             # the row is a triage line


def test_stream_drops_the_duplicate_controls():
    src = _js(SEARCH_JS)
    for gone in ("sortSel", "srcSel", "obs-bar", "obs-search input"):
        assert gone not in src


def test_store_page_size_is_not_a_constant():
    src = _js(STORE_JS)
    assert "setPageSize" in src and "getPageSize" in src
    assert "const PAGE_SIZE" not in src
    assert "facets: 1" in src                     # chips need the counts


def test_sheet_pins_the_shell_only_while_mounted():
    app = _js(APP_JS)
    assert "classList.toggle('wos-sheet-view', base === 'search')" in app
    css = _js(WOS_CSS)
    assert "body.wos-sheet-view .app-shell" in css
    assert "body.wos-sheet-view .app-main" in css


def test_search_facets_are_computed_without_the_source_filter():
    src = _js(SERVER_PY)
    assert 'facets = {"source": counts}' in src
    assert "_query_docs(q, None, since, sort, cluster)" in src


def test_dialog_escape_closes_itself_not_the_window():
    """A bare close() resolves to window.close and silently does nothing."""
    src = _js(UI_JS)
    assert "api.close()" in src
    assert "e.preventDefault(); close(); return;" not in src


# ── the seed file (poll specs) ──────────────────────────────────────────────
# The seed is configuration other people edit by hand, so its shape is pinned
# here: a Nitter spec carries a handle, never a URL — the instance list lives in
# settings, and `https://nitter.click/<handle>` as a query silently yields zero
# items because the adapter would build `<instance>/https://…/rss`.

SEED_JSON = Path(__file__).with_name("config") / "seed.json"


def _seed_specs() -> list[dict]:
    import json
    return json.loads(SEED_JSON.read_text(encoding="utf-8"))["sources"]


def test_seed_ids_are_unique_and_specs_have_a_source():
    specs = _seed_specs()
    ids = [s["id"] for s in specs]
    assert len(ids) == len(set(ids))
    assert all(s.get("source") and isinstance(s.get("query"), str) for s in specs)


def test_seed_nitter_queries_are_bare_handles():
    for spec in _seed_specs():
        if spec["source"] != "nitter":
            continue
        q = spec["query"]
        assert "://" not in q and "/" not in q and not q.startswith("@"), (spec["id"], q)
        assert q == q.strip() and q, spec["id"]


def test_seed_rss_queries_are_feed_urls():
    for spec in _seed_specs():
        if spec["source"] == "rss":
            assert spec["query"].startswith(("http://", "https://")), spec["id"]


def test_seed_intervals_are_non_negative_ints():
    for spec in _seed_specs():
        assert isinstance(spec.get("interval_s", 0), int) and spec.get("interval_s", 0) >= 0, spec["id"]
