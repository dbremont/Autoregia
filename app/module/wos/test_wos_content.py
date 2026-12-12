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
DASHBOARD_JS = Path(__file__).with_name("static") / "js" / "dashboard.js"
SEMANTIC_JS = Path(__file__).with_name("static") / "js" / "semantic.js"
ANALYSIS_JS = Path(__file__).with_name("static") / "js" / "analysis.js"
CLUSTERS_JS = Path(__file__).with_name("static") / "js" / "clusters.js"
COMPOSITION_JS = Path(__file__).with_name("static") / "js" / "composition.js"
ANALYTICS_PY = Path(__file__).with_name("analytics.py")
INDEX_HTML = Path(__file__).with_name("static") / "index.html"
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
    assert "obs-brief-body" in src                # …where it is rendered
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
    assert "classList.toggle('wos-sheet-view', base === 'observation')" in app
    css = _js(WOS_CSS)
    assert "body.wos-sheet-view .app-shell" in css
    assert "body.wos-sheet-view .app-main" in css


def test_search_facets_are_computed_without_the_source_filter():
    src = _js(SERVER_PY)
    assert 'facets = {"source": counts}' in src
    assert "_query_docs(q, None, since, sort, cluster, min_ivs=min_ivs, ivs_band=ivs_band)" in src


def test_dashboard_leads_with_now_then_newest_then_highlights():
    src = _js(DASHBOARD_JS)
    assert "Top Topics" not in src               # covered by the word cloud card
    assert "ov-c-topicflow" in src and "drawTopicFlow" in src
    assert "ovHighlight" in src and "Highlighted observations" in src
    order = ["What's happening now?", "Newest arrivals", "Highlighted observations",
             "Topic Flow", "Semantic Space", "Key Insights",
             "Source Composition", "Observation Flow", "Needs attention"]
    positions = [src.index(label) for label in order]
    assert positions == sorted(positions), order
    assert "ov-rail" not in src                  # every card is a direct grid child
    assert ".ov-rail" not in _js(WOS_CSS)
    assert "Geographic Lens" not in src          # moved out of the dashboard
    assert "Top Entity Connections" not in src   # removed from the dashboard


def test_dashboard_is_a_live_instrument_with_a_reason_and_a_queue():
    src = _js(DASHBOARD_JS)
    css = _js(WOS_CSS)
    assert "v.stat(" in src and "ov-stat-v" in css   # stat cards, not the 4-col ledger
    assert "Why this?" in src and "ov-why" in src
    assert "ov-c-attention" in src and "drawAttention" in src
    assert "ov-comp-note" in src
    assert "setInterval" in src and "60000" in src
    assert "prefers-reduced-motion" in css
    assert "drawDonut" not in src


def test_semantic_embedding_view_is_wired():
    js = _js(SEMANTIC_JS)
    assert "./api/semantic" in js and "/api/semantic/recompute" in js
    assert "semMap" in js and "semRegions" in js
    assert "id:'semantic'" in _js(ANALYSIS_JS) and "mod:'Semantic'" in _js(ANALYSIS_JS)
    assert "WOS._ALIASES[t] = 'representation/'+t" in _js(APP_JS)
    assert "'clusters','semantic'" in _js(APP_JS)
    assert "js/semantic.js" in _js(INDEX_HTML)


def test_representation_is_one_tabbed_surface_without_overview_or_modals():
    tabs = _js(ANALYSIS_JS)
    for gone in ("id:'overview'", "id:'anomalies'", "id:'spatiotemporal'",
                 "id:'recent'", "id:'treemap'", "id:'geo'",
                 "RepModal", "RepClustering", "RepPreview"):
        assert gone not in tabs
    assert "id:'clusters'" in tabs and "id:'composition'" in tabs
    assert "id:'semantic'" in tabs and "id:'trends'" in tabs
    html = _js(INDEX_HTML)
    for gone in ("rep-modal.js", "rep-preview.js", "rep-overview.js",
                 "rep-clustering.js", "anomalies.js"):
        assert gone not in html
    app = _js(APP_JS)
    assert "'treemap'] = 'representation/composition'" in app
    assert "'representation/trends'" in app
    assert "WOS.RepPreview" not in app and "WOS.RepModal" not in app


def test_cluster_views_are_folded_into_tabs_not_modals():
    clusters = _js(CLUSTERS_JS)
    assert "Similarity" in clusters and "cluster-sim-grid" in clusters
    assert "cluster-index-row" in clusters and "clusterDetail" in clusters
    assert "Cluster membership over time" in clusters
    assert "RepModal" not in clusters and "rep-card" not in clusters
    composition = _js(COMPOSITION_JS)
    assert "Source mix per cluster" in composition
    assert "Per-cluster leader" in composition
    html = _js(INDEX_HTML)
    for gone in ("cluster-trends.js", "cluster-composition.js", "cluster-similarity.js"):
        assert gone not in html


def test_anomalies_is_gone_from_the_ui_and_the_api():
    assert "spike_scores" not in _js(ANALYTICS_PY)
    assert '"spikes"' not in _js(ANALYTICS_PY)
    assert "id:'anomalies'" not in _js(ANALYSIS_JS)
    assert "Anomalies" not in _js(ANALYSIS_JS)


def test_representation_opens_with_a_reading_and_closes_on_a_rule():
    src = _js(ANALYSIS_JS)
    assert "function readingFor" in src and "function mountChapter" in src
    assert "repChapter" in src and "repEnd" in src
    assert "window.scrollTo(0, 0)" in src
    assert "ov-toolbar" in src                 # controls move into the chapter bar


def test_inner_tabs_use_the_ruled_ledger_not_more_cards():
    for name in ("trends.js", "emerging.js", "evolution.js", "clusters.js",
                 "composition.js", "flow.js", "wordcloud.js"):
        src = _js(Path(__file__).with_name("static") / "js" / name)
        assert "ov-stats is-ledger" in src, name
        assert "ov-stats is-compact" not in src, name
    assert "className:'is-ledger'" in _js(Path(__file__).with_name("static") / "js" / "sources.js")
    assert "is-ledger" in _js(Path(__file__).with_name("static") / "js" / "self-monitoring.js")


def test_sources_filter_band_is_structured_and_contextual():
    src = _js(Path(__file__).with_name("static") / "js" / "sources.js")
    assert "src-filterbar" in src and "src-filter-top" in src
    assert "srcResultCount" in src and "srcClearFilters" in src
    assert "Pending" in src and "rowsFor('chip')" in src and "rowsFor('type')" in src
    assert "Search sources by name, id or query" in src
    assert "src-enabled" in src and ">Enabled</th>" in src


def test_source_history_is_a_view_reached_from_the_row_menu():
    src = _js(Path(__file__).with_name("static") / "js" / "sources.js")
    assert "View source history" in src
    assert "WOS.navigate('sources/'" in src
    assert "srcDetailRoot" in src and "src-detail-page" in src
    assert "Polling history" in src and "Configuration audit" in src
    assert "srcDetailPoll" in src
    assert "AUTOREGIA.dialog" not in src       # a page, not a modal
    # Row menus must survive a re-render: delegate from document, never from
    # the replaced table host.
    assert "document.addEventListener('click'" in src
    assert "srcTableHost')?.addEventListener('click'" not in src


def test_observation_modal_shows_poll_and_publication_times():
    src = _js(Path(__file__).with_name("static") / "js" / "search.js")
    assert "Published" in src and "Collected" in src
    assert "timeParts" in src and "v.date(ms)" in src and "v.clock(ms)" in src
    assert "v.when(o)" in src
    assert "WOS.view.when" in _js(Path(__file__).with_name("static") / "js" / "views.js")


def test_observation_modal_injects_ivs_explanation_below_content():
    src = _js(Path(__file__).with_name("static") / "js" / "search.js")
    assert "obs-brief-meta-break" in src
    assert "obs-brief-ivs-pill" in src and "data-ivs-toggle" in src
    assert "obsIvsExplain" in src and "Why this IVS =" in src
    assert "obs-brief-explain" in src


def test_nitter_clickthroughs_never_go_to_twitter():
    search = _js(Path(__file__).with_name("static") / "js" / "search.js")
    assert "o.open_url || o.native_url" in search
    assert "Open Original" in search
    assert "Copy Link" not in search and "data-obs-copy" not in search
    assert "Mark Read" in search and "Mark Unread" in search
    assert "o.open_url || o.native_url" in _js(DASHBOARD_JS)
    assert "s.open_url" in _js(CLUSTERS_JS) and "s.source" in _js(CLUSTERS_JS)
    assert "open_url" in _js(SERVER_PY) and "open_url" in _js(ANALYTICS_PY)


def test_self_monitoring_projects_ctes_instead_of_fixtures():
    server = _js(SERVER_PY)
    assert "_SELF_TASK_FIXTURES" not in server
    assert 'source": "ctes"' in server
    assert "ctes_client.tasks" in server
    assert "/api/self/execution" in server
    monitoring = _js(Path(__file__).with_name("static") / "js" / "self-monitoring.js")
    assert "Open CTES queue" in monitoring
    assert "sm-handle-table" in monitoring and "sm-ready-table" in monitoring
    assert "/api/self/execution" in monitoring
    assert "Recent execution events" not in monitoring
    assert "/ate/tool/ctes/#queue" in monitoring
    assert "/api/jobs/" in _js(Path(__file__).with_name("static") / "js" / "store.js")


def test_recompute_buttons_queue_instead_of_computing():
    clusters = _js(CLUSTERS_JS)
    semantic = _js(Path(__file__).with_name("static") / "js" / "semantic.js")
    store = _js(Path(__file__).with_name("static") / "js" / "store.js")
    assert "watchJob" in clusters and "watchJob" in semantic
    assert "watchJob" in store and "/api/jobs/" in store
    assert "recomputeClusters" in store and "POST" in store


def test_flow_reads_the_window_aggregate_not_the_paged_sheet():
    src = _js(Path(__file__).with_name("static") / "js" / "flow.js")
    assert "WOS.Store.analytics()" in src and "a.volume" in src
    assert "WOS.Store.observations()" not in src
    assert "streamGraph" in src


def test_composition_and_clusters_carry_their_own_evidence():
    comp = _js(COMPOSITION_JS)
    assert "comp-src-track" in comp and "comp-leader-track" in comp
    assert "sourceColor" in comp
    clusters = _js(CLUSTERS_JS)
    assert "cluster-sim-grid" in clusters
    assert "clusterColor" in clusters


def test_projection_is_folded_into_semantic():
    app = _js(APP_JS)
    assert "'cluster-projection'" in app and "representation/semantic" in app
    assert "js/cluster-projection.js" not in _js(INDEX_HTML)
    assert not Path(__file__).with_name("static").joinpath("js", "cluster-projection.js").exists()


def test_observations_rows_expose_a_highlight_flag():
    src = _js(SEARCH_JS)
    assert 'class="obs-flag' in src and "data-flag=" in src
    assert "setHighlighted" in _js(STORE_JS) and "loadHighlights" in _js(STORE_JS)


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


def test_observation_surface_and_ivs_order():
    app = _js(APP_JS)
    assert "{ id:'observation'," in app
    assert "search:'observation'" in app
    assert "base === 'observation'" in app
    search = _js(APP_JS.with_name("search.js"))
    assert "id=\"obsIvs\"" in search
    assert "id=\"obsIvsBand\"" in search
    assert "ivs_band" in search or "ivs_band" in _js(SERVER_PY)
    assert "WOS.Store.ivs()" in search
    assert "Information value" in app
    assert "WosIvs" in app
