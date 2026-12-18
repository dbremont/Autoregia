"""Guard: the user-facing reference pages must not expose internals.

Documentation and About are built as JS string templates in ``app.js``.
This test reads that source directly (no server, no CouchDB) and fails if
repository paths, storage-engine names, internal subsystem acronyms or
executor job codes leak back into the copy. It also pins the shape of the
pages: real second-level headings, and the purpose-built ``.doc-*``
components instead of the shared ``.kbd-grid`` table.
"""
import ast
import json
import re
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


# ── documentation reference data must match the scorer ─────────────────────
# The weights and band edges are duplicated from Python into the page so it
# can render before /api/ivs answers. This guard fails the build the moment
# either side is retuned, instead of letting the reference page drift.

IVS_PY = Path(__file__).with_name("ivs.py")
IVS_CONST = Path(__file__).with_name("ivs_const.py")


def _python_literal(path: Path, name: str):
    tree = ast.parse(path.read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id == name:
                    return ast.literal_eval(node.value)
    raise AssertionError(f"{name} not found in {path.name}")


def _js_const(name: str):
    src = APP_JS.read_text(encoding="utf-8")
    match = re.search(rf"const {name} = (\{{.*?\}}|\[\[.*?\]\]);", src, re.S)
    assert match, f"{name} literal not found in app.js"
    return json.loads(match.group(1))


def test_ivs_weights_in_docs_match_the_scorer():
    assert _js_const("IVS_WEIGHTS") == _python_literal(IVS_PY, "WEIGHTS")


def test_ivs_bands_in_docs_match_the_projection():
    docs = [list(band) for band in _js_const("IVS_BANDS")]
    scorer = [list(band) for band in _python_literal(IVS_CONST, "BANDS")]
    assert docs == scorer


def test_documentation_is_chaptered_with_figures():
    body = APP_JS.read_text(encoding="utf-8")
    assert 'class="doc-chapter"' in body and 'class="doc-figure' in body
    assert "doc-metric" in body and "doc-scale" in body and "doc-defs" in body


def test_ivs_implementation_notes_live_with_delegated_computations():
    body = _page_source()
    ivs = body[body.index("id: 'doc-ivs'"):body.index("id: 'doc-tone'")]
    assert "IVS-current" not in ivs and "WosIvs" not in ivs
    assert "IVS-current" in body[body.index("id: 'doc-ctes'"):]



# ── the Observations sheet (static guards) ──────────────────────────────────
# The stream is a measured sheet, not a scrolling list: the page size comes
# from the viewport, the body text lives in a dialog, and the dead controls
# (a second sort, a second source select, a density toggle) stay dead.

SEARCH_JS = Path(__file__).with_name("static") / "js" / "search.js"
STORE_JS = Path(__file__).with_name("static") / "js" / "store.js"
DASHBOARD_JS = Path(__file__).with_name("static") / "js" / "dashboard.js"
TOPIC_JS = Path(__file__).with_name("static") / "js" / "topic.js"
VIEWS_JS = Path(__file__).with_name("static") / "js" / "views.js"
ANALYSIS_JS = Path(__file__).with_name("static") / "js" / "analysis.js"
SOURCE_JS = Path(__file__).with_name("static") / "js" / "source.js"
SUMMARY_JS = Path(__file__).with_name("static") / "js" / "summary.js"
LOOP_JS = Path(__file__).with_name("static") / "js" / "model-loop.js"
BRIEF_PY = Path(__file__).with_name("brief.py")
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


def test_observation_window_lives_in_the_masthead_and_summary_is_a_ledger():
    src = _js(SEARCH_JS)
    assert "side: v.windowSeg()" in src
    assert src.count("v.windowSeg()") == 1
    assert "is-ledger obs-stats-sheet" in src
    assert "obsNewestAt" in src and "obsWindow" in src
    assert ".obs-stats-sheet" in _js(WOS_CSS)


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
    assert "ovHighlight" in src and "Highlighted observation" in src
    order = ["What's happening now?", "Newest arrival", "Highlighted observation",
             "Topic flow", "Semantic space", "Key insight",
             "Source share", "Observation flow", "Needs attention"]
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
    assert "ov-hero-instruments" in src and "ov-spark-meta" not in src
    assert "Activity over the last 24 hours" in src
    assert "Term field · sized by frequency" not in src
    assert "doc-appendix" in _js(APP_JS)
    assert "ov-c-attention" in src and "drawAttention" in src
    assert "ov-comp-note" in src
    assert "setInterval" in src and "60000" in src
    assert "prefers-reduced-motion" in css
    assert "drawDonut" not in src


def test_topic_view_unifies_the_atlas_and_the_clusters():
    js = _js(TOPIC_JS)
    assert "./api/semantic" in js and "/api/semantic/recompute" in js
    assert "semMap" in js and "semRegions" in js
    assert "topicProfileBody" in js and "chartSimilarity" in js
    assert "semEvolution" not in js and "chartClusterTrends" not in js
    # one window for the whole Representation page: the masthead's
    assert "semRange" not in js and "RANGES" not in js and "windowSeg" not in js
    assert "WOS.Store.getWindow()" in js
    # the tab's root is the shared wrapper, so its toolbar moves into the reading
    assert 'class="rep-tab animate-in"' in js
    assert 'id="semRecompute"' in js
    assert "id:'topic'" in _js(ANALYSIS_JS) and "mod:'Topic'" in _js(ANALYSIS_JS)
    assert "WOS._ALIASES[t] = 'representation/'+t" in _js(APP_JS)
    assert "WOS._ALIASES['clusters'] = WOS._ALIASES['representation/clusters'] = 'representation/topic'" in _js(APP_JS)
    assert "WOS._ALIASES['semantic'] = WOS._ALIASES['representation/semantic'] = 'representation/topic'" in _js(APP_JS)
    assert "js/topic.js" in _js(INDEX_HTML)


def test_representation_is_one_tabbed_surface_without_overview_or_modals():
    tabs = _js(ANALYSIS_JS)
    for gone in ("id:'overview'", "id:'anomalies'", "id:'spatiotemporal'",
                 "id:'recent'", "id:'treemap'", "id:'geo'",
                 "RepModal", "RepClustering", "RepPreview"):
        assert gone not in tabs
    assert "id:'summary'" in tabs and "id:'topic'" in tabs
    assert "id:'source'" in tabs and "id:'trends'" in tabs
    html = _js(INDEX_HTML)
    for gone in ("rep-modal.js", "rep-preview.js", "rep-overview.js",
                 "rep-clustering.js", "anomalies.js"):
        assert gone not in html
    app = _js(APP_JS)
    assert "'treemap'] = 'representation/source'" in app
    assert "'representation/trends'" in app
    assert "WOS.RepPreview" not in app and "WOS.RepModal" not in app


def test_cluster_views_are_folded_into_tabs_not_modals():
    topic = _js(TOPIC_JS)
    assert "Similarity" in topic and "cluster-sim-grid" in topic
    assert "sem-region" in topic and "topicProfileBody" in topic
    assert "Insights" not in topic
    assert "RepModal" not in topic and "rep-card" not in topic
    source = _js(SOURCE_JS)
    assert "Topic leaders" in source
    html = _js(INDEX_HTML)
    for gone in ("cluster-trends.js", "cluster-composition.js", "cluster-similarity.js",
                 "semantic.js", "clusters.js", "composition.js", "flow.js"):
        assert gone not in html


def test_representation_card_titles_use_sentence_case():
    js = lambda name: _js(Path(__file__).with_name("static") / "js" / name)
    titles = {
        "summary.js": ["Volume by day", "Topic mix"],
        "source.js": ["Share of the stream", "Top sources",
                      "The corpus by topic", "Topic leaders"],
        "wordcloud.js": ["The cloud", "Top terms", "Top bigrams"],
        "trends.js": ["Rising terms", "Running hot", "The climb, day by day"],
        "emerging.js": ["Emerging topics", "Their membership over time"],
        "evolution.js": ["Term frequency over time"],
    }
    for name, expected in titles.items():
        src = js(name)
        for title in expected:
            assert title in src, (name, title)
    # questions are sentences, not titles
    summary = js("summary.js")
    assert "What's new?" in summary and "What's New?" not in summary


def test_representation_rows_stretch_and_long_lists_scroll():
    css = _js(WOS_CSS)
    assert ".sem-region.is-active" in css
    assert "border-left-color: var(--oxford)" in css
    assert "box-shadow: none" in css
    assert ".ov-pbody.is-scroll" in css and "overflow-y: auto" in css
    assert ".em-row" in css and "grid-template-areas" in css
    for cls in ("panel-list-324", "panel-list-444", "panel-list-584"):
        assert cls in css, cls
    assert "is-scroll" in _js(SOURCE_JS)
    assert "is-scroll" in _js(Path(__file__).with_name("static") / "js" / "wordcloud.js")


def test_emerging_rows_are_two_line_meters_and_the_chart_is_bounded():
    src = _js(Path(__file__).with_name("static") / "js" / "emerging.js")
    assert "class=\"em-row\"" in src and "em-data" in src and "em-score" in src
    assert "ov-topic-row" not in src
    assert "yName" not in src and "dataZoom" not in src
    assert "all other clusters" in src and "slice(0,8)" in src
    charts = _js(Path(__file__).with_name("static") / "js" / "charts.js")
    assert "type:'scroll'" not in charts.split("function stackedArea")[1].split("function streamGraph")[0]
    assert "dataZoom" not in charts.split("function stackedArea")[1].split("function streamGraph")[0]


def test_similarity_matrix_uses_numbered_columns_and_no_cell_numbers():
    src = _js(TOPIC_JS)
    assert "String(i + 1).padStart(2, '0')" in src
    assert "label: { show: false }" in src
    assert "visualMap: { show: false" in src
    assert "rotate: 35" not in src


def test_anomalies_is_gone_from_the_ui_and_the_api():
    assert "spike_scores" not in _js(ANALYTICS_PY)
    assert '"spikes"' not in _js(ANALYTICS_PY)
    assert "id:'anomalies'" not in _js(ANALYSIS_JS)
    assert "Anomalies" not in _js(ANALYSIS_JS)


def test_representation_opens_with_a_reading_and_ends_on_its_content():
    src = _js(ANALYSIS_JS)
    assert "function readingFor" in src and "function mountChapter" in src
    assert "repChapter" in src
    assert "repEnd" not in src            # no per-tab footer repeating the tab/window/count
    assert "window.scrollTo(0, 0)" in src
    assert "ov-toolbar" in src                 # controls move into the chapter bar


def test_inner_tabs_use_the_ruled_ledger_not_more_cards():
    for name in ("trends.js", "emerging.js", "evolution.js", "topic.js",
                 "source.js", "summary.js", "wordcloud.js"):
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
    assert "Open original" in search
    assert "Copy Link" not in search and "data-obs-copy" not in search
    assert "Mark read" in search and "Mark unread" in search
    assert "o.open_url || o.native_url" in _js(DASHBOARD_JS)
    assert "s.open_url" in _js(TOPIC_JS) and "s.source" in _js(TOPIC_JS)
    assert "open_url" in _js(SERVER_PY) and "open_url" in _js(ANALYTICS_PY)


def test_self_monitoring_projects_ctes_instead_of_fixtures():
    server = _js(SERVER_PY)
    assert "_SELF_TASK_FIXTURES" not in server
    assert 'source": "ctes"' in server
    assert "ctes_client.tasks" in server
    assert "/api/self/execution" in server
    monitoring = _js(Path(__file__).with_name("static") / "js" / "self-monitoring.js")
    assert "Open CTES queue" in monitoring
    assert "Handle projection" in monitoring and "Derived data readiness" in monitoring
    assert "Source change" in monitoring
    assert "sm-handle-table" in monitoring and "sm-ready" in monitoring
    assert "/api/self/execution" in monitoring
    assert "Recent execution events" not in monitoring
    assert "/ate/tool/ctes/#queue" in monitoring
    assert "/api/jobs/" in _js(Path(__file__).with_name("static") / "js" / "store.js")


def test_recompute_buttons_queue_instead_of_computing():
    topic = _js(TOPIC_JS)
    store = _js(Path(__file__).with_name("static") / "js" / "store.js")
    assert "watchJob" in topic and "recomputeClusters" in topic
    assert "watchJob" in store and "/api/jobs/" in store
    assert "recomputeClusters" in store and "POST" in store


def test_representation_navigator_is_one_row_with_family_icons():
    """The mock's structure: [icon] tabs │ [icon] tabs on one hairline."""
    src = _js(ANALYSIS_JS)
    assert "rep-tabstrip" in src and "rep-nav-icon" in src
    assert "rep-nav-sep" in src and "rep-nav-label" not in src
    assert "rep-nav-divider" not in src
    # One named tablist per family, generated from a single template.
    assert src.count('role="tablist"') == 1
    tabs = re.findall(
        r"\{ id:'(\w+)',\s*label:'([^']+)',\s*mod:'(\w+)',\s*family:'(\w+)' \}",
        src)
    assert len(tabs) == 7
    assert [t[3] for t in tabs].count("Content") == 4
    assert [t[3] for t in tabs].count("Dynamics") == 3
    assert all(t[1].endswith(" view") for t in tabs)
    # The window selector belongs to the masthead, not to a tab toolbar.
    assert "side: v.windowSeg()" in src
    assert "windowSeg" not in _js(SUMMARY_JS)
    assert "windowSeg" not in _js(SOURCE_JS)


def test_every_script_tag_is_closed():
    """A src-only <script> without </script> swallows the next script tag."""
    html = _js(INDEX_HTML)
    for line in html.splitlines():
        s = line.strip()
        if s.startswith("<script src="):
            assert s.endswith("></script>"), f"unclosed script tag: {s}"


def test_observation_urls_never_become_file_or_javascript_links():
    """Live data may carry any scheme; only http(s) may become an anchor."""
    views = _js(VIEWS_JS)
    assert "function webUrl(" in views and "u.protocol === 'http:'" in views
    assert "WOS.webUrl = WOS_VIEW.webUrl" in views
    # every render site that puts an observation URL into href goes through it
    search = _js(SEARCH_JS)
    assert "v.webUrl(link.url)" in search and "v.webUrl(l.url)" in search
    # a ref chip opens by id even when the sheet has not loaded that page
    assert "./api/observations/" in search and "seed = await r.json()" in search
    assert "v.webUrl(o.open_url || o.native_url" in search
    assert "WOS.webUrl(o.open_url || o.native_url" in _js(DASHBOARD_JS)
    assert "WOS.webUrl(s.open_url" in _js(TOPIC_JS)
    for name in ("search.js", "dashboard.js", "topic.js"):
        src = _js(Path(__file__).with_name("static") / "js" / name)
        assert 'href="${WOS.esc(link.url)}"' not in src, name
        # every href bound to an observation URL is a webUrl(...) result
        for line in src.splitlines():
            if "href=" in line and ("open_url" in line or "link.url" in line or "native_url" in line):
                assert "webUrl(" in line, (name, line.strip())


def test_summary_presents_a_structured_model_reading():
    """The page is the reading; the loop lives in a dialog, not on it."""
    src = _js(SUMMARY_JS)
    loop = _js(LOOP_JS)
    css = _js(WOS_CSS)
    # the contract: four fixed questions, pinned once in the validator
    # and mirrored in the loop's client-side mirror of it
    validator = _js(BRIEF_PY)
    for sid in ("new", "changed", "implications", "takeaways"):
        assert f'"{sid}"' in validator, sid
        assert f'"{sid}"' in loop, sid
    assert "brief-ref" in src and "data-obs" in src and "WOS.Search.open" in src
    assert "brief-cert" in src and "mean model certainty" in src
    assert "the model's own estimate" in src
    assert "ref_classes" in src and "missing" in src      # the store-verified classes
    # tone budget: one focal oxford card, one editorial gold card
    assert "brief-card--focal" in css and "oxford-tint" in css
    assert "brief-card--editorial" in css and "gold-tint" in css
    # the loop is a dialog: export, prompt, validated paste-back
    assert "AUTOREGIA.dialog" in loop and "modal-overlay" in loop
    assert "./api/search" in loop and "./api/briefs" in loop
    assert "wos.brief.v1" in loop and "Save brief" in loop
    assert "schema" not in src   # the page consumes; the loop + validator define
    assert "./api/briefs" in src and "./api/summaries" not in src
    # the page never renders untrusted markup: everything goes through esc()
    assert src.count("esc(") > 10
    # scripts wired, in order, loop before summary
    html = _js(INDEX_HTML)
    assert "model-loop.js" in html and "summary.js?v=" in html
    assert html.index("model-loop.js") < html.index("summary.js?v=")


def test_summary_has_one_generate_action_and_the_brief_at_the_foot():
    """One CTA, inside the reading bar; the brief closes the page."""
    src = _js(SUMMARY_JS)
    analysis = _js(ANALYSIS_JS)
    # exactly one entry point, named for the deliverable, not the process
    assert src.count('id="sumLoopBtn"') == 1
    assert "Generate brief" in src and "Model loop" not in src
    # the empty card, its second CTA and the cross-window offer are gone
    assert "sumReading" not in src and "sumOpenLoop" not in src
    assert "Open the model loop" not in src
    assert "drawEmpty" not in src and "bestOtherWindow" not in src
    # the brief renders after the measured charts, in its own section
    assert src.index('duo-grid animate-in') < src.index('id="sumBrief"')
    assert 'id="sumBrief" hidden' in src
    # no brief yet: the four cards are drawn empty and inert, not hidden
    assert "brief-card--empty" in src and "not generated" in src
    assert "brief-status" in src and "brief-ph-cap" not in src
    # the card heading is the question itself, not a roman ordinal, and the
    # question keeps its sentence case (brief-question carries no uppercase)
    assert "brief-question" in src and "FOLIO" not in src
    assert ".brief-question" in _js(WOS_CSS)
    for q in ("What's new?", "What changed?", "What are the implications?",
              "What are the key takeaways?"):
        assert q in src, q
    # a tab's controls move inside the reading, not beside it
    assert "rep-reading-side" in analysis and "repControls" not in analysis


def test_summary_reads_the_window_aggregate_not_the_paged_sheet():
    src = _js(SUMMARY_JS)
    assert "WOS.Store.analytics()" in src and "a.volume" in src
    assert "WOS.Store.observations()" not in src


def test_source_and_topic_carry_their_own_evidence():
    source = _js(SOURCE_JS)
    assert "comp-src-track" in source and "comp-leader-track" in source
    assert "sourceColor" in source
    topic = _js(TOPIC_JS)
    assert "cluster-sim-grid" in topic
    assert "clusterColor" in topic


def test_projection_is_folded_into_topic():
    app = _js(APP_JS)
    assert "'cluster-projection'" in app and "representation/topic" in app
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
