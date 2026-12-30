"""Tests for WOS.

Requires a running CouchDB on localhost:5984 (the project default). Uses an
isolated ``wos_test_`` DB prefix and drops the test DB at import for a clean
slate. Source modules are tested offline by monkeypatching the shared HTTP
helper; the API and persistence are tested via the Flask test client.
Sources are plain poll specs from the seed file; tests that need controlled
specs monkeypatch ``srv._specs``.
"""
import os

os.environ["COUCHDB_DB_PREFIX"] = "wos_test_"
os.environ.setdefault("COUCHDB_URL", "http://localhost:5984")
os.environ.setdefault("COUCHDB_USER", "admin")
os.environ.setdefault("COUCHDB_PASSWORD", "admin")
# Exercise the env-override resolution path; the file itself only matters for
# /api/sources listing (specs under test are monkeypatched per-case).
os.environ["WOS_SOURCES_FILE"] = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "config", "seed.json")

# Drop any stale test DB before the server module creates it.
import couchdb  # noqa: E402

try:
    _srv = couchdb.Server(os.environ["COUCHDB_URL"])
    _srv.resource.credentials = (os.environ["COUCHDB_USER"], os.environ["COUCHDB_PASSWORD"])
    if "wos_test_wos" in _srv:
        _srv.delete("wos_test_wos")
    _couch_ok = True
except Exception as _exc:  # pragma: no cover
    _couch_ok = False

import pytest  # noqa: E402

if not _couch_ok:
    pytest.skip("CouchDB not reachable on localhost:5984", allow_module_level=True)

import sys  # noqa: E402

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import wos.server as srv  # noqa: E402
import wos.links as links  # noqa: E402
import wos.embedding as emb  # noqa: E402
import wos.sources as src_pkg  # noqa: E402
from wos.sources import hackernews, lobsters, reddit_rss, redlib, gdelt, mastodon, nitter  # noqa: E402
from wos.sources import arxiv as wos_arxiv  # noqa: E402
from wos.sources import biorxiv as wos_biorxiv  # noqa: E402
from wos.sources import crossref as wos_crossref  # noqa: E402
from wos.sources import openalex as wos_openalex  # noqa: E402
from wos.sources import rss as wos_rss  # noqa: E402
from wos.sources.base import Observation, obs_id  # noqa: E402


# The ``client`` fixture lives in conftest.py: it sets the prefix, drops the
# test database and is shared by every WOS suite, so a single-file run cannot
# bind the store to the live database.


# ── source parsing (offline) ─────────────────────────────────────────────────
def test_hackernews_parse(monkeypatch):
    monkeypatch.setattr(hackernews, "get_json", lambda *a, **k: {"hits": [
        {"objectID": "391", "author": "alice", "created_at_i": 1750000000,
         "comment_text": "great point", "story_title": "Rust 2025", "points": 42},
    ]})
    obs = hackernews.HackerNewsSource().poll("rust", since_ms=None)
    assert len(obs) == 1
    o = obs[0]
    assert o.source == "hackernews" and o.source_type == "comment"
    assert o.native_id == "391" and o.author == "alice"
    assert o.observed_at_ms == 1750000000 * 1000
    assert o.body == "great point" and o.score == 42
    assert not hasattr(o, "topics")          # collection carries no topic tags


def test_lobsters_parse(monkeypatch):
    monkeypatch.setattr(lobsters, "get_json", lambda *a, **k: [
        {"short_id": "abc1", "title": "A post", "score": 7, "tags": ["programming"],
         "created_at": "2025-07-05T12:00:00.000-05:00",
         "submitter_user": "bob", "description": "body text"},
    ])
    obs = lobsters.LobstersSource().poll("programming", since_ms=None)
    assert len(obs) == 1
    o = obs[0]
    assert o.source_type == "story" and o.native_id == "abc1"
    assert o.author == "bob" and o.title == "A post"
    assert o.observed_at_ms > 0


def test_reddit_parse(monkeypatch):
    class _Feed:
        entries = [{
            "id": "t3_x", "link": "https://www.reddit.com/r/worldnews/comments/x/event",
            "title": "World event", "summary": "<p>details</p>", "author": "/u/red",
            "published_parsed": (2025, 6, 16, 10, 13, 20, 0, 0, 0),  # 1750000000
        }]
    monkeypatch.setattr(reddit_rss, "get_feed", lambda *a, **k: _Feed())
    obs = reddit_rss.RedditSource().poll("r/worldnews", since_ms=None)
    assert len(obs) == 1
    o = obs[0]
    assert o.source_type == "post" and o.native_id == "x"
    assert o.observed_at_ms > 0
    assert o.body == "details" and o.author == "red"


def test_redlib_parse_and_link(monkeypatch):
    class _Feed:
        entries = [{
            "id": "http://127.0.0.1:8096/r/selfhosted/comments/x/event",
            "link": "http://127.0.0.1:8096/r/selfhosted/comments/x/event",
            "title": "Self-hosted event", "summary": "<p>details</p>",
            "author": "/u/red", "published_parsed": (2025, 6, 16, 10, 13, 20, 0, 0, 0),
        }]
    monkeypatch.setattr(redlib, "get_feed", lambda *a, **k: _Feed())
    obs = redlib.RedlibSource().poll("r/selfhosted", since_ms=None)
    assert len(obs) == 1
    o = obs[0]
    assert o.source == "redlib" and o.source_type == "post"
    assert o.native_id == "x"
    assert o.native_url.startswith("http://127.0.0.1:8096/r/selfhosted/comments/x")
    assert o.raw["reddit_url"] == "https://www.reddit.com/r/selfhosted/comments/x"
    assert o.body == "details" and o.author == "red"


def test_gdelt_parse(monkeypatch):
    monkeypatch.setattr(gdelt, "get_json", lambda *a, **k: {"articles": [
        {"url": "https://news.example/a", "title": "AI boom", "domain": "news.example",
         "seendate": "20250706T120000Z", "language": "eng",
         "sourcecountry": "United States (US)"},
    ]})
    obs = gdelt.GDELTSource().poll("artificial intelligence", since_ms=None)
    assert len(obs) == 1
    o = obs[0]
    assert o.source_type == "article" and o.author == "news.example"
    assert o.observed_at_ms > 0 and o.language == "eng"
    assert o.region == "North America"            # parenthetical stripped, mapped


def test_geo_region_tld_fallback():
    from wos.sources import geo
    assert geo.region_for(None, "https://www.bbc.co.uk/news/x") == "Europe"
    assert geo.region_for("India") == "Asia"
    assert geo.region_for(None, "https://nitter.net/x") is None   # gTLD: no guess
    assert geo.region_for(None, None) is None


def test_mastodon_strips_html_and_multi_instance(monkeypatch):
    seen = []

    def fake(url, params=None, headers=None, timeout=20):
        seen.append(url)
        return [{"id": "1", "created_at": "2025-07-06T12:00:00.000Z",
                 "url": "https://inst1/@a/1", "account": {"acct": "a"},
                 "content": "<p>hello <a>world</a></p>",
                 "favourites_count": 2, "reblogs_count": 1, "language": "en"}]

    monkeypatch.setattr(mastodon, "get_json", fake)
    obs = mastodon.MastodonSource().poll("#AI", since_ms=None)
    assert len(obs) == len(mastodon.MastodonSource().instances)
    o = obs[0]
    assert o.body == "hello world"              # html stripped
    assert o.score == 3 and o.native_id.endswith(":1")


def test_nitter_parse_and_at_strip(monkeypatch):
    class _Feed:
        entries = [{
            "id": "1234567890",
            "title": "teortexasTex: first line of the tweet text",
            "link": "https://nitter.net/teortexasTex/status/1234567890#m",
            "author": "@teortexasTex",
            "summary": "<p>full tweet <a>body</a> text</p>",
            "published_parsed": (2026, 7, 19, 12, 0, 0, 0, 0, 0),  # 1784553600
        }]
    monkeypatch.setattr(nitter, "get_feed", lambda *a, **k: _Feed())
    obs = nitter.NitterSource().poll("@teortexasTex", since_ms=None)
    assert len(obs) == 1
    o = obs[0]
    assert o.source == "nitter" and o.source_type == "post"
    assert o.native_id == "1234567890"                      # guid used; globally unique on X
    assert o.native_url == "https://twitter.com/teortexasTex/status/1234567890"
    assert o.author == "teortexasTex"                       # @ stripped
    assert o.title == "first line of the tweet text"        # handle prefix stripped
    assert o.body == "full tweet body text"                 # html stripped
    assert o.observed_at_ms > 0


def test_nitter_retweet_uses_original_author(monkeypatch):
    # Nitter surfaces retweets with the original author in dc:creator and the
    # status id is the original tweet's. The watched handle appears only in the
    # "RT by @<handle>:" title prefix.
    class _Feed:
        entries = [{
            "id": "2074973674332123157",
            "title": "RT by @karpathy: Rewriting Bun in Rust https://bun.com/x",
            "link": "https://nitter.net/jarredsumner/status/2074973674332123157#m",
            "author": "@jarredsumner",
            "summary": "<p>Rewriting Bun in Rust</p>",
            "published_parsed": (2026, 7, 8, 21, 47, 29, 0, 0, 0),
        }]
    monkeypatch.setattr(nitter, "get_feed", lambda *a, **k: _Feed())
    obs = nitter.NitterSource().poll("karpathy", since_ms=None)
    assert len(obs) == 1
    o = obs[0]
    assert o.native_id == "2074973674332123157"
    assert o.author == "jarredsumner"                       # original author, not watcher
    assert o.native_url == "https://twitter.com/jarredsumner/status/2074973674332123157"
    assert o.title.startswith("Rewriting Bun in Rust")      # "RT by @karpathy:" stripped
    assert o.raw["watched_handle"] == "karpathy"


def test_nitter_multi_instance_failover(monkeypatch):
    # Pin the instance list so the test exercises failover logic itself,
    # independent of the shipped default order.
    monkeypatch.setenv("WOS_NITTER_INSTANCES", "nitter.net,nitter.privacydev.net")
    calls = []

    def fake(url, *a, **k):
        calls.append(url)
        if "nitter.net/" in url:
            raise RuntimeError("connection refused")        # primary down
        # second instance serves one tweet
        class _Feed:
            entries = [{
                "link": "https://nitter.privacydev.net/karpathy/status/999",
                "title": "karpathy: hello world",
                "summary": "<p>hello</p>",
                "published_parsed": (2026, 7, 19, 12, 0, 0, 0, 0, 0),
            }]
        return _Feed()

    monkeypatch.setattr(nitter, "get_feed", fake)
    src = nitter.NitterSource()
    assert len(src.instances) >= 2                            # multi-instance configured
    obs = src.poll("karpathy", since_ms=None)
    assert len(obs) == 1 and obs[0].native_id == "999"
    # the failing primary was tried and skipped, the second succeeded
    assert any("nitter.net" in c for c in calls)
    assert any("nitter.privacydev.net" in c for c in calls)


def test_nitter_normalized_default_instances():
    src = nitter.NitterSource()
    assert "nitter.net" in src.instances
    assert "nitter.click" in src.instances
    assert "xcancel.com" in src.instances


def test_nitter_instance_url_honours_explicit_scheme():
    """Bare hosts default to https; a self-hosted loopback instance must not."""
    assert nitter.instance_url("nitter.net", "karpathy") == \
        "https://nitter.net/karpathy/rss"
    assert nitter.instance_url("http://127.0.0.1:8095", "karpathy") == \
        "http://127.0.0.1:8095/karpathy/rss"
    assert nitter.instance_url("http://127.0.0.1:8095/", "@karpathy") == \
        "http://127.0.0.1:8095/@karpathy/rss"


def test_nitter_polls_self_hosted_instance_over_http(monkeypatch):
    """ops/nitter/ is reached at http://127.0.0.1:8095 — scheme preserved."""
    seen = []

    class _Feed:
        entries = []

    def fake(url, *a, **k):
        seen.append(url)
        return _Feed()

    monkeypatch.setattr(nitter, "get_feed", fake)
    src = nitter.NitterSource()
    src.set_instances(["http://127.0.0.1:8095"])
    src.poll("karpathy", None)
    src.set_instances(None)
    assert seen == ["http://127.0.0.1:8095/karpathy/rss"]


def test_nitter_settings_override_beats_env(monkeypatch):
    monkeypatch.setenv("WOS_NITTER_INSTANCES", "nitter.net")
    src = nitter.NitterSource()
    src.set_instances(["http://127.0.0.1:8095"])
    assert src.instances == ["http://127.0.0.1:8095"]
    src.set_instances(None)                      # empty → back to env
    assert src.instances == ["nitter.net"]


def test_since_ms_filter(monkeypatch):
    monkeypatch.setattr(lobsters, "get_json", lambda *a, **k: [
        {"short_id": "old", "created_at": "2020-01-01T00:00:00.000+00:00", "title": "old"},
        {"short_id": "new", "created_at": "2099-01-01T00:00:00.000+00:00", "title": "new"},
    ])
    # tag query (`t:`) skips keyword filtering so only since_ms applies
    obs = lobsters.LobstersSource().poll("t:any", since_ms=1700000000000)
    assert [o.native_id for o in obs] == ["new"]


# ── dedup id ─────────────────────────────────────────────────────────────────
def test_obs_id_stable():
    a = obs_id("hackernews", "391")
    b = obs_id("hackernews", "391")
    c = obs_id("lobsters", "391")
    assert a == b and a != c


# ── API + persistence ────────────────────────────────────────────────────────
def test_sources_endpoint_lists_seed_specs(client):
    specs = client.get("/api/sources").get_json()
    assert len(specs) >= 100                       # the configured seed set
    assert all({"id", "source", "query"} <= set(s) for s in specs)
    assert any(s["id"] == "nitter-karpathy" and s["query"] == "karpathy"
               for s in specs)
    # unknown specs are absent
    assert not any(s["id"] == "nope" for s in specs)


def test_sources_enabled_filter(client, monkeypatch):
    fake = [{"id": "nitter-a", "source": "nitter", "query": "a", "enabled": True},
            {"id": "nitter-b", "source": "nitter", "query": "b", "enabled": False}]
    monkeypatch.setattr(srv, "_specs", lambda: fake)
    assert len(client.get("/api/sources").get_json()) == 2
    enabled = client.get("/api/sources?enabled=true").get_json()
    assert [s["id"] for s in enabled] == ["nitter-a"]


def test_source_types_endpoint(client):
    kinds = client.get("/api/source-types").get_json()
    names = {k["name"] for k in kinds}
    assert {"nitter", "redlib", "hackernews", "rss"} <= names
    assert all("default_interval_s" in k for k in kinds)


def test_sources_status_shape_and_health(client, monkeypatch):
    fake = [{"id": "nitter-a", "source": "nitter", "query": "a", "enabled": True},
            {"id": "rss-b", "source": "rss", "query": "https://x/feed",
             "enabled": False}]
    monkeypatch.setattr(srv, "_specs", lambda: fake)
    # no cursors yet → both pending; counts reported per adapter type
    j = client.get("/api/sources/status").get_json()
    assert j["totals"]["specs"] == 2 and j["totals"]["enabled"] == 1
    assert "observations" in j["totals"] and "generated_at" in j
    assert "observations_24h" in j["totals"]
    assert {s["health"] for s in j["sources"]} == {"pending"}
    assert any(t["type"] == "nitter" and t["specs"] == 1 for t in j["per_type"])
    assert all({"observations", "observations_24h"} <= set(t) for t in j["per_type"])
    assert all({"id", "source", "query", "health", "last_fetched_ms"} <= set(s)
               for s in j["sources"])

    # a fresh observation shows up in the per-type 24h window
    client.post("/api/ingest", json={"observations": [{
        "source": "nitter", "source_type": "post", "native_id": "z1",
        "native_url": "u", "observed_at_ms": srv.now_ms(), "author": "a"}]})
    j = client.get("/api/sources/status").get_json()
    nt = next(t for t in j["per_type"] if t["type"] == "nitter")
    assert nt["observations"] == 1 and nt["observations_24h"] == 1
    assert j["totals"]["observations_24h"] == 1

    # recent clean fetch → healthy; stale fetch (>24h) → degraded
    now = srv.now_ms()
    client.post("/api/state", json={"source_id": "nitter-a",
                                    "last_fetched_ms": now, "error_count": 0})
    client.post("/api/state", json={"source_id": "rss-b",
                                    "last_fetched_ms": now - 48 * 3600_000})
    by_id = {s["id"]: s for s in
             client.get("/api/sources/status").get_json()["sources"]}
    assert by_id["nitter-a"]["health"] == "healthy"
    assert by_id["rss-b"]["health"] == "degraded"

    # an errored cursor wins → failing
    client.post("/api/state", json={"source_id": "nitter-a",
                                    "last_fetched_ms": now,
                                    "last_error": "boom", "error_count": 2})
    j = client.get("/api/sources/status").get_json()
    by_id = {s["id"]: s for s in j["sources"]}
    assert by_id["nitter-a"]["health"] == "failing"
    assert by_id["nitter-a"]["error_count"] == 2
    assert j["totals"]["failing"] == 1 and j["totals"]["degraded"] == 1


def test_ingest_rejects_duplicates(client):
    """A stored item is rejected, never rewritten: the first copy is final."""
    ob = {"source": "hackernews", "source_type": "comment", "native_id": "500",
          "native_url": "https://hn/x", "observed_at_ms": 1750000000000,
          "author": "a", "title": "T", "body": "short"}
    r = client.post("/api/ingest", json={"observations": [ob]})
    j = r.get_json()
    assert j["written"] == 1 and j["rejected"] == 0
    assert len(j["ids"]) == 1 and j["ids"][0].startswith("OBS-")

    # same item again, with a richer body that used to win a merge → rejected
    ob2 = dict(ob)
    ob2["body"] = "a longer body than short"
    r2 = client.post("/api/ingest", json={"observations": [ob2]}).get_json()
    assert r2["written"] == 0 and r2["rejected"] == 1
    assert r2["ids"] == []

    res = client.get("/api/observations").get_json()
    assert len(res) == 1                                    # never a second doc
    o = res[0]
    assert o["body"] == "short"                             # nothing rewritten
    assert o["title"] == "T"
    assert "topics" not in o                                # no topic tags stored
    assert o["event_type"] == "observational"


def test_highlight_flag_persists_and_is_listed(client):
    """A highlight is a durable field on the observation, listable newest-first."""
    ob = {"source": "hackernews", "source_type": "comment", "native_id": "hl-1",
          "native_url": "https://hn/hl", "observed_at_ms": 1750000000000,
          "author": "a", "title": "Highlight me", "body": "text"}
    assert client.post("/api/ingest", json={"observations": [ob]}).get_json()["written"] == 1
    oid = client.get("/api/observations").get_json()[0]["id"]
    assert not client.get("/api/observations").get_json()[0].get("highlighted")

    r = client.post(f"/api/observations/{oid}/highlight", json={"highlighted": True})
    assert r.status_code == 200 and r.get_json()["highlighted"] is True
    listed = client.get("/api/highlights").get_json()["items"]
    assert [o["id"] for o in listed] == [oid]

    # the first copy wins on duplicate ingest, so the reader's mark survives
    client.post("/api/ingest", json={"observations": [ob]})
    assert client.get("/api/highlights").get_json()["items"][0]["highlighted"] is True

    r = client.post(f"/api/observations/{oid}/highlight", json={"highlighted": False})
    assert not r.get_json().get("highlighted")
    assert client.get("/api/highlights").get_json()["items"] == []


def test_highlight_unknown_observation_is_404(client):
    r = client.post("/api/observations/OBS-does-not-exist/highlight",
                    json={"highlighted": True})
    assert r.status_code == 404


def test_convex_hull_returns_closed_region():
    hull = emb.convex_hull([[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5]])
    assert len(hull) == 4
    assert sorted(map(tuple, hull)) == [(0.0, 0.0), (0.0, 1.0), (1.0, 0.0), (1.0, 1.0)]


def test_semantic_window_counts_growth_and_shares():
    day = 86_400_000
    anchor = 1_700_000_000_000
    points = [
        {"id": "a1", "x": 0, "y": 0, "c": "c1", "s": "rss", "ms": anchor - 2 * day, "t": "a"},
        {"id": "a3", "x": 0, "y": 0, "c": "c1", "s": "rss", "ms": anchor - 2 * day, "t": "a2"},
        {"id": "a2", "x": 0, "y": 0, "c": "c1", "s": "rss", "ms": anchor, "t": "b"},
        {"id": "b1", "x": 1, "y": 1, "c": "c2", "s": "rss", "ms": anchor, "t": "c"},
    ]
    doc = {"points": points, "clusters": [
        {"cluster_id": "c1", "label": "One", "description": "", "hull": [], "centroid": [0, 0]},
        {"cluster_id": "c2", "label": "Two", "description": "", "hull": [], "centroid": [1, 1]},
    ], "meta": {"k": 2}}
    res = emb.semantic_window(doc, hours=0)
    assert {c["cluster_id"]: c["count"] for c in res["clusters"]} == {"c1": 3, "c2": 1}
    assert res["coverage"]["docs"] == 4
    assert len(res["evolution"]["buckets"]) == 2
    shares = {s["cluster_id"]: s["data"] for s in res["evolution"]["series"]}
    assert shares["c1"] == [100.0, 50.0] and shares["c2"] == [0.0, 50.0]

    # a 1-day window anchored at the newest item: c1 = 1, c2 = 1, growth vs the
    # preceding day gives c2 +100% (it had none) and c1 -50%.
    win = emb.semantic_window(doc, hours=24)
    growth = {c["cluster_id"]: c["growth"] for c in win["clusters"]}
    assert growth == {"c1": -50.0, "c2": 100.0}


def test_semantic_map_is_a_representative_sample(monkeypatch):
    monkeypatch.setenv("WOS_SEMANTIC_SAMPLE", "20")
    day = 86_400_000
    anchor = 1_700_000_000_000
    points = []
    for i in range(80):
        points.append({"id": f"a{i}", "x": i / 100, "y": i / 100, "c": "c1",
                       "s": "rss", "ms": anchor - i * 1000, "t": "a"})
    for i in range(20):
        points.append({"id": f"b{i}", "x": i / 20, "y": i / 20, "c": "c2",
                       "s": "rss", "ms": anchor - i * 1000, "t": "b"})
    doc = {"points": points, "clusters": [
        {"cluster_id": "c1", "label": "One", "description": "", "hull": [], "centroid": [0, 0]},
        {"cluster_id": "c2", "label": "Two", "description": "", "hull": [], "centroid": [1, 1]},
    ], "meta": {"k": 2}}
    res = emb.semantic_window(doc, hours=0)
    assert res["coverage"]["docs"] == 100            # counts use everything
    assert res["meta"]["points_total"] == 100
    assert res["meta"]["points_shown"] == len(res["points"]) <= 20
    assert {p["c"] for p in res["points"]} == {"c1", "c2"}   # small region survives
    again = emb.semantic_window(doc, hours=0)
    assert [p["id"] for p in again["points"]] == [p["id"] for p in res["points"]]


def test_semantic_endpoint_empty_shape(client):
    j = client.get("/api/semantic?hours=168").get_json()
    assert j["points"] == [] and j["clusters"] == []
    assert j["meta"]["k"] == 0


def test_recomputes_are_queued_in_ctes_not_run_in_wos(client, monkeypatch):
    calls = []
    def fake_submit(handle_id, payload, **kw):
        calls.append((handle_id, payload, kw))
        return {"id": "QTASK-1", "state": "pending", "handle_id": handle_id,
                "emitter": "wos", "objective": kw.get("objective"), "labels": kw.get("labels")}
    monkeypatch.setattr(srv.ctes_client, "submit", fake_submit)

    sem = client.post("/api/semantic/recompute")
    assert sem.status_code == 202
    body = sem.get_json()
    assert body["queued"] is True and body["task"]["id"] == "QTASK-1"
    assert calls[0][0] == "wos-semantic"
    assert srv.store.get("SEMANTIC-current") is None          # not computed in WOS

    cl = client.post("/api/cluster", json={"k": 4})
    assert cl.status_code == 202
    assert calls[1][0] == "wos-cluster" and calls[1][1] == {"k": 4}


def test_job_and_self_monitoring_project_ctes(client, monkeypatch):
    task = {"id": "QTASK-2", "state": "running", "handle_id": "wos-cluster",
            "emitter": "wos", "objective": "Recompute", "payload": {"k": 4},
            "priority": "normal", "attempts": 1, "labels": {"job": "cluster"},
            "submitted_at": "2026-12-12T06:00:00Z",
            "started_at": "2026-12-12T06:00:01Z",
            "events": [{"ts_ms": 1, "state": "Running", "note": "claimed"}]}
    monkeypatch.setattr(srv.ctes_client, "task", lambda tid: task)
    assert client.get("/api/jobs/QTASK-2").get_json()["state"] == "running"
    monkeypatch.setattr(srv.ctes_client, "tasks", lambda **kw: [task])
    blob = client.get("/api/self/tasks").get_json()
    assert blob["source"] == "ctes"
    assert blob["summary"]["running"] == 1
    assert blob["tasks"][0]["operation"] == "wos-cluster"


def test_duplicate_rejection_is_logged(client):
    """The ingest decision must be visible in the container log."""
    import logging

    seen = []

    class Capture(logging.Handler):
        def emit(self, record):
            seen.append(record.getMessage())

    handler = Capture()
    srv.log.addHandler(handler)
    try:
        ob = {"source": "hackernews", "source_type": "comment",
              "native_id": "log-dup", "native_url": "https://hn/y",
              "observed_at_ms": 1750000000000, "author": "a", "title": "T"}
        client.post("/api/ingest", json={"observations": [ob]})
        client.post("/api/ingest", json={"observations": [ob]})
    finally:
        srv.log.removeHandler(handler)
    dupes = [m for m in seen if m.startswith("DUP ")]
    assert len(dupes) == 1, seen
    assert "log-dup" in dupes[0] and "rejected" in dupes[0]


def test_source_audit_records_the_lifecycle(client, seed):
    created = client.post("/api/sources",
                          json={"source": "nitter", "query": "auditprobe"}).get_json()
    sid = created["id"]
    client.patch(f"/api/sources/{sid}", json={"enabled": False})
    client.patch(f"/api/sources/{sid}", json={"interval_s": 120})
    assert client.delete(f"/api/sources/{sid}").status_code == 204

    entries = client.get("/api/sources/audit?limit=20").get_json()["entries"]
    actions = [(e["action"], e["id"]) for e in entries]
    assert ("created", sid) in actions
    assert ("disabled", sid) in actions
    assert ("updated", sid) in actions
    assert ("removed", sid) in actions
    assert entries[0]["action"] == "removed"                # newest first
    assert entries[0]["at"] and entries[0]["at_ms"]
    assert "enabled: True → False" in " ".join(
        e.get("summary", "") for e in entries if e["action"] == "disabled")


def test_removing_a_seed_spec_is_tombstoned_and_audited(client, seed):
    assert client.delete("/api/sources/rss-a").status_code == 204
    assert "rss-a" not in {s["id"] for s in client.get("/api/sources").get_json()}
    entry = client.get("/api/sources/audit").get_json()["entries"][0]
    assert entry["action"] == "removed" and entry["id"] == "rss-a"
    assert entry["tombstoned"] is True
    assert "(seed spec tombstoned)" in entry["summary"]


def test_nitter_open_url_stays_on_nitter():
    base = {"source": "nitter", "author": "alice", "native_id": "42",
            "native_url": "https://twitter.com/alice/status/42",
            "raw": {"instance": "http://127.0.0.1:8095",
                    "link": "http://127.0.0.1:8095/alice/status/42#m"}}
    assert links.open_url(base) == "http://127.0.0.1:8095/alice/status/42"
    # no feed link → build the status path on the serving instance
    no_link = {**base, "raw": {"instance": "http://127.0.0.1:8095"}}
    assert links.open_url(no_link) == "http://127.0.0.1:8095/alice/status/42"
    # a Twitter link in raw is not a nitter click-through
    twitter_raw = {**base, "raw": {"instance": "http://127.0.0.1:8095",
                                   "link": "https://twitter.com/alice/status/42"}}
    assert links.open_url(twitter_raw) == "http://127.0.0.1:8095/alice/status/42"
    # non-nitter sources keep their canonical URL
    assert links.open_url({"source": "rss", "native_url": "https://example.com/x"}) == "https://example.com/x"


def test_nitter_open_url_is_exposed_by_the_api(client):
    doc = {"source": "nitter", "source_type": "post", "native_id": "2131",
           "native_url": "https://twitter.com/alice/status/2131",
           "observed_at_ms": 1000, "author": "alice", "title": "hello", "body": "world",
           "raw": {"instance": "http://127.0.0.1:8095",
                   "link": "http://127.0.0.1:8095/alice/status/2131#m"}}
    client.post("/api/ingest", json={"observations": [doc]})
    want = "http://127.0.0.1:8095/alice/status/2131"
    obs = client.get("/api/observations?source=nitter").get_json()[0]
    assert obs["open_url"] == want
    assert client.get("/api/search?source=nitter").get_json()["items"][0]["open_url"] == want
    client.post(f"/api/observations/{obs['id']}/highlight", json={"highlighted": True})
    assert client.get("/api/highlights").get_json()["items"][0]["open_url"] == want


def test_observations_filtering(client):
    base = {"source": "lobsters", "source_type": "story", "native_id": "N1",
            "native_url": "u", "observed_at_ms": 1000, "author": "bob",
            "title": "Rust release", "body": "rc info"}
    base2 = {"source": "hackernews", "source_type": "comment", "native_id": "N2",
             "native_url": "u2", "observed_at_ms": 2000, "author": "ann",
             "title": "Other", "body": "python note"}
    client.post("/api/ingest", json={"observations": [base, base2]})

    assert len(client.get("/api/observations?source=lobsters").get_json()) == 1
    assert len(client.get("/api/observations?q=rust").get_json()) == 1
    assert len(client.get("/api/observations?since_ms=1500").get_json()) == 1
    assert len(client.get("/api/observations?limit=1").get_json()) == 1


def test_state_upsert(client):
    r = client.post("/api/state", json={"source_id": "x", "last_observed_ms": 123})
    assert r.status_code == 202
    s = client.get("/api/state?source_id=x").get_json()
    assert s[0]["last_observed_ms"] == 123
    assert s[0]["source_id"] == "x"


# ── poll_one: due-skip + fetch ───────────────────────────────────────────────
class _FakeSource:
    name = "hackernews"
    default_interval_s = 100000  # large so the due-gate is explicit via state
    polled = False
    last_query = None

    def poll(self, query, since_ms):
        _FakeSource.polled = True
        _FakeSource.last_query = query
        return [Observation(source="hackernews", source_type="comment",
                            native_id="777", native_url="https://hn/777",
                            observed_at_ms=1750000000000, author="z",
                            title="hi", body="hey")]


def _install_specs(monkeypatch, *specs):
    monkeypatch.setattr(srv, "_specs", lambda: list(specs))
    monkeypatch.setitem(src_pkg.SOURCE_REGISTRY, "hackernews", _FakeSource())


def test_poll_one_skips_when_not_due(client, monkeypatch):
    _install_specs(monkeypatch,
                   {"id": "hackernews-qq", "source": "hackernews",
                    "query": "qq", "interval_s": 0, "enabled": True})
    # prime state as recently fetched → not due
    client.post("/api/state",
                json={"source_id": "hackernews-qq", "last_fetched_ms": srv.now_ms()})
    _FakeSource.polled = False
    res = srv.poll_one(srv._specs()[0])
    assert res.get("skipped") == "not due"
    assert _FakeSource.polled is False
    assert len(client.get("/api/observations").get_json()) == 0


def test_poll_one_fetches_and_persists(client, monkeypatch):
    _install_specs(monkeypatch,
                   {"id": "hackernews-pp", "source": "hackernews",
                    "query": "pp", "interval_s": 0, "enabled": True})
    res = srv.poll_one(srv._specs()[0])
    assert res.get("written") == 1 and _FakeSource.polled is True
    assert _FakeSource.last_query == "pp"           # the spec's query is what polls
    obs = client.get("/api/observations").get_json()
    assert len(obs) == 1 and obs[0]["native_id"] == "777"
    assert srv.store.get(obs[0]["id"]).get("source_id") == "hackernews-pp"
    st = client.get("/api/state?source_id=hackernews-pp").get_json()
    assert st[0]["last_observed_ms"] == 1750000000000
    assert st[0]["error_count"] == 0
    hist = st[0]["history"]
    assert hist[-1]["status"] == "ok" and hist[-1]["fetched"] == 1
    assert hist[-1]["written"] == 1 and hist[-1]["rejected"] == 0


class _FailingSource:
    name = "hackernews"
    default_interval_s = 100000

    def poll(self, query, since_ms):
        raise RuntimeError("mirror unavailable")


def test_poll_error_is_recorded_in_history(client, monkeypatch):
    _install_specs(monkeypatch,
                   {"id": "hackernews-fail", "source": "hackernews",
                    "query": "fail", "interval_s": 0, "enabled": True})
    monkeypatch.setitem(src_pkg.SOURCE_REGISTRY, "hackernews", _FailingSource())
    res = srv.poll_one(srv._specs()[0])
    assert "mirror unavailable" in res["error"]
    st = client.get("/api/state?source_id=hackernews-fail").get_json()[0]
    assert st["error_count"] == 1
    assert st["history"][-1]["status"] == "error"
    assert st["history"][-1]["error"] == "mirror unavailable"


def test_poll_endpoint_enqueues_a_ctes_task(client, monkeypatch):
    _install_specs(monkeypatch,
                   {"id": "hackernews-qq", "source": "hackernews",
                    "query": "qq", "interval_s": 0, "enabled": True})
    calls = []
    def fake_submit(handle_id, payload=None, **kwargs):
        calls.append((handle_id, payload, kwargs))
        return {"id": "QTASK-TEST", "state": "pending"}
    monkeypatch.setattr(srv.ctes_client, "submit", fake_submit)
    res = client.post("/api/poll", json={"id": "hackernews-qq", "force": True})
    assert res.status_code == 202
    assert res.get_json()["task"]["id"] == "QTASK-TEST"
    assert calls and calls[0][0] == "wos-poll"
    assert calls[0][1]["source_id"] == "hackernews-qq"
    assert calls[0][2]["emitter"] == "wos"
    assert calls[0][2]["labels"]["trigger"] == "manual"
    assert calls[0][2]["callback"]["events"] == ["completed", "failed"]


def test_poll_gen_submission_uses_wos_emitter():
    from wos import poll_task
    body = poll_task.submission(
        {"id": "src-1", "source": "hackernews", "query": "q"},
        {"last_fetched_ms": 10, "last_observed_ms": 5},
        trigger="poll-gen", now_ms=20,
    )
    assert body["handle_id"] == "wos-poll"
    assert body["emitter"] == "wos"
    assert body["labels"]["trigger"] == "poll-gen"
    assert body["payload"]["since_ms"] == 5


def test_poll_unknown_spec_404(client):
    assert client.post("/api/poll", json={"id": "nope"}).status_code == 404


def test_health_and_stats(client):
    assert client.get("/api/health").get_json()["ok"] is True
    s = client.get("/api/dashboard/stats").get_json()
    assert "observations" in s and "by_source" in s
    assert s["sources"] >= 100 and s["sources_enabled"] >= 100


# ── analytics module (pure functions) ─────────────────────────────────────────
import wos.analytics as A  # noqa: E402


def _obs_list():
    base = 1750000000000
    out = []
    words = [("apple iphone", "hackernews"), ("russia ukraine war", "gdelt"),
             ("llm model ai", "lobsters"), ("apple iphone", "reddit"),
             ("climate policy", "gdelt"), ("llm embedding model", "hackernews")]
    for i, (text, src) in enumerate(words * 4):
        out.append({"id": f"OBS-{i}", "source": src, "source_type": "post",
                    "title": text, "body": "", "observed_at_ms": base + i * 3600_000,
                    "author": "x"})
    return out


def test_reader_time_caps_a_future_publication():
    # The feed says 2027; we polled it in 2026. The reader-facing time must be
    # the poll, while a normal past publication keeps its historical date.
    assert A._when({"observed_at_ms": 9999999999999, "captured_at_ms": 1000}) == 1000
    assert A._when({"observed_at_ms": 500, "captured_at_ms": 1000}) == 500
    assert A._when({"observed_at_ms": 500}) == 500
    assert A._when({"captured_at_ms": 1000}) == 1000


def test_tokenize_scrubs_urls_and_entities():
    toks = set(A.tokenize("visit https://x.com/a &amp; &#x2f; stay"))
    # URL fragments and HTML-entity artifacts must be gone
    assert toks.isdisjoint({"https", "com", "x2f", "amp", "x", "a"})
    # legitimate words survive
    assert "visit" in toks and "stay" in toks
    assert "apple" in A.tokenize("Apple iPhone reviews")


def test_volume_series():
    vol = A.volume_series(_obs_list())
    assert vol["bucket"] in ("day", "hour")
    assert vol["buckets"] and vol["series"]
    assert sum(vol["total"]) == len(_obs_list())


def test_top_terms_and_bigrams():
    obs = _obs_list()
    names = [t["name"] for t in A.top_terms(obs)]
    assert "apple" in names and "iphone" in names
    big = [t["name"] for t in A.top_bigrams(obs)]
    assert any("apple iphone" == b for b in big)


def test_cooccurrence():
    g = A.cooccurrence_graph(_obs_list(), max_nodes=20, min_edge=2)
    assert g["nodes"] and any(l["source"] == "apple" and l["target"] == "iphone"
                              for l in g["links"])


def test_tone_aggregates():
    t = A.tone_aggregates([{"title": "this is great and wonderful", "body": "", "source": "x"},
                           {"title": "terrible awful broken", "body": "", "source": "y"}], A._lex_for_test())
    assert -1.0 <= t["mean"] <= 1.0
    assert "x" in t["by_source"]


def _lex_for_test():  # noqa: D401
    return {"great": 3.0, "wonderful": 3.0, "terrible": -3.0, "awful": -3.0, "broken": -2.0}
A._lex_for_test = _lex_for_test  # type: ignore


def test_compute_blob_shape():
    blob = A.compute(_obs_list(), {"great": 3.0})
    for k in ("volume", "hot_now", "trending",
              "cooccurrence", "top_terms", "top_bigrams", "tone", "clusters", "sources"):
        assert k in blob
    assert "sankey" not in blob                     # topic composition removed
    assert blob["regions"] == {"Unknown": len(_obs_list())}   # docs carry no region


def test_regions_aggregate():
    obs = _obs_list()[:4] + [{"id": "r1", "title": "x", "body": "", "source": "gdelt",
                              "region": "Europe", "observed_at_ms": 1750000000000},
                             {"id": "r2", "title": "y", "body": "", "source": "gdelt",
                              "region": "Asia", "observed_at_ms": 1750000000000}]
    blob = A.compute(obs, {})
    assert blob["regions"]["Europe"] == 1
    assert blob["regions"]["Asia"] == 1
    assert blob["regions"]["Unknown"] == 4


# ── clustering module ─────────────────────────────────────────────────────────
import wos.clustering as CL  # noqa: E402


def test_clusters_too_few_items():
    res = CL.compute_clusters([{"id": "a", "title": "x"}])
    assert res["assignments"] == {} and res["meta"]["backend"] == "none"


def test_clusters_lexical_backend_groups_related():
    obs = []
    seeds = [("apple iphone macbook", "a"), ("russia ukraine war", "b"),
             ("rust compiler async", "c")] * 8
    for i, (text, k) in enumerate(seeds):
        obs.append({"id": f"o{i}", "title": text, "body": "", "source": "s"})
    res = CL.compute_clusters(obs, k=3)
    assert res["meta"]["k"] >= 2
    assert len(res["assignments"]) == len(obs)
    labels = {a["cluster_id"] for a in res["assignments"].values()}
    assert len(labels) >= 2


# ── new endpoints ─────────────────────────────────────────────────────────────
def test_lexicon_endpoint(client):
    L = client.get("/api/lexicon").get_json()
    assert "stopwords" in L and "vader" in L and len(L["vader"]) > 50


def test_analytics_endpoint(client):
    # ingest a few items then request analytics
    base = srv.now_ms() - 8 * 3_600_000
    items = [{"source": "hackernews", "source_type": "comment", "native_id": str(i),
              "native_url": "u", "observed_at_ms": base + i * 3_600_000,
              "author": "a", "title": "apple iphone" if i % 2 else "climate policy",
              "body": ""} for i in range(8)]
    client.post("/api/ingest", json={"observations": items})
    a = client.get("/api/analytics").get_json()
    assert a["n"] == 8 and a["volume"]["buckets"]
    assert any(t["name"] == "apple" for t in a["top_terms"])


def test_clusters_endpoints(client):
    # empty store → k=0
    assert client.get("/api/clusters").get_json()["k"] == 0


# ── DB-resident search (ddoc views + Mango) ──────────────────────────────────
def _obs(n, **kw):
    d = {"source": "hackernews", "source_type": "story", "native_id": f"S{n}",
         "native_url": f"u{n}", "observed_at_ms": 1000 + n, "author": "ann",
         "title": f"title {n}", "body": f"body {n}"}
    d.update(kw)
    return d


def _ingest(client, *obs):
    r = client.post("/api/ingest", json={"observations": list(obs)})
    assert r.status_code == 202


# ── notifications (derived from observations + seen state) ──────────────────
def test_notifications_count_and_mark_individual_seen(client):
    _ingest(client,
            _obs(1, observed_at_ms=2000, title="older"),
            _obs(2, observed_at_ms=3000, title="newer"))
    payload = client.get("/api/notifications?limit=10").get_json()
    assert payload["unread"] == 2
    assert payload["total"] == 2
    assert [item["title"] for item in payload["items"]] == ["newer", "older"]
    assert all(item["notification_unread"] for item in payload["items"])

    newest = payload["items"][0]["id"]
    marked = client.post("/api/notifications/seen", json={"ids": [newest]})
    assert marked.status_code == 200
    assert marked.get_json()["unread"] == 1

    again = client.get("/api/notifications?limit=10").get_json()
    ids = {item["id"] for item in again["items"]}
    assert newest not in ids
    assert len(ids) == 1


def test_notifications_mark_given_ids_leaves_the_rest_unread(client):
    _ingest(client,
            _obs(1, observed_at_ms=2000, title="oldest"),
            _obs(2, observed_at_ms=3000, title="middle"),
            _obs(3, observed_at_ms=4000, title="newest"))
    payload = client.get("/api/notifications?limit=10").get_json()
    shown = [item["id"] for item in payload["items"][:2]]

    marked = client.post("/api/notifications/seen", json={"ids": shown})
    assert marked.status_code == 200
    body = marked.get_json()
    assert body["unread"] == 1
    assert [item["title"] for item in body["items"]] == ["oldest"]

    again = client.get("/api/notifications?limit=10").get_json()
    assert again["unread"] == 1
    assert [item["title"] for item in again["items"]] == ["oldest"]


def test_notifications_mark_all_and_new_arrival_reopens(client):
    _ingest(client,
            _obs(1, observed_at_ms=2000),
            _obs(2, observed_at_ms=3000))
    marked = client.post("/api/notifications/seen", json={"all": True})
    assert marked.get_json()["unread"] == 0
    assert marked.get_json()["items"] == []

    _ingest(client, _obs(3, observed_at_ms=4000))
    payload = client.get("/api/notifications?limit=10").get_json()
    assert payload["unread"] == 1
    assert payload["items"][0]["native_id"] == "S3"
    assert payload["items"][0]["notification_unread"] is True


def test_notifications_reject_empty_seen_request(client):
    res = client.post("/api/notifications/seen", json={"ids": []})
    assert res.status_code == 400


def test_notifications_unknown_id_does_not_change_unread(client):
    _ingest(client,
            _obs(1, observed_at_ms=2000),
            _obs(2, observed_at_ms=3000))
    marked = client.post("/api/notifications/seen", json={"ids": ["missing-id"]})
    assert marked.status_code == 200
    assert marked.get_json()["unread"] == 2
    assert client.get("/api/notifications?limit=10").get_json()["unread"] == 2


def test_notifications_paginate_with_offset_and_has_more(client):
    _ingest(client, *[
        _obs(i, observed_at_ms=2000 + i * 1000, title=f"t{i}")
        for i in range(1, 6)
    ])
    first = client.get("/api/notifications?limit=2").get_json()
    assert [item["title"] for item in first["items"]] == ["t5", "t4"]
    assert first["offset"] == 0 and first["next_offset"] == 2
    assert first["has_more"] is True and first["unread"] == 5

    second = client.get("/api/notifications?limit=2&offset=2").get_json()
    assert [item["title"] for item in second["items"]] == ["t3", "t2"]
    assert second["offset"] == 2 and second["next_offset"] == 4
    assert second["has_more"] is True

    last = client.get("/api/notifications?limit=2&offset=4").get_json()
    assert [item["title"] for item in last["items"]] == ["t1"]
    assert last["next_offset"] == 5 and last["has_more"] is False

    clamped = client.get("/api/notifications?limit=2&offset=not-a-number").get_json()
    assert [item["title"] for item in clamped["items"]] == ["t5", "t4"]
    assert client.get("/api/notifications?limit=2&offset=-4").get_json()["offset"] == 0


def test_notifications_offset_skips_individually_seen_rows(client):
    _ingest(client, *[
        _obs(i, observed_at_ms=2000 + i * 1000, title=f"t{i}")
        for i in range(1, 5)
    ])
    all_rows = client.get("/api/notifications?limit=10").get_json()["items"]
    middle = next(item for item in all_rows if item["title"] == "t3")
    client.post("/api/notifications/seen", json={"ids": [middle["id"]]})

    first = client.get("/api/notifications?limit=1&offset=0").get_json()
    second = client.get("/api/notifications?limit=1&offset=1").get_json()
    third = client.get("/api/notifications?limit=1&offset=2").get_json()
    assert [first["items"][0]["title"], second["items"][0]["title"],
            third["items"][0]["title"]] == ["t4", "t2", "t1"]
    assert first["has_more"] is True and second["has_more"] is True
    assert third["has_more"] is False


def test_notifications_respect_source_notify_setting(client, monkeypatch):
    specs = [
        {"id": "src-a", "source": "hackernews", "query": "a",
         "enabled": True, "notify": True},
        {"id": "src-b", "source": "hackernews", "query": "b",
         "enabled": True, "notify": False},
    ]
    monkeypatch.setattr(srv, "_specs", lambda: specs)
    _ingest(client,
            _obs(1, source_id="src-a", observed_at_ms=2000, title="a1"),
            _obs(2, source_id="src-b", observed_at_ms=3000, title="b1"),
            _obs(3, source_id="src-a", observed_at_ms=4000, title="a2"),
            _obs(4, source_id="src-b", observed_at_ms=5000, title="b2"))

    payload = client.get("/api/notifications?limit=10").get_json()
    assert payload["unread"] == 2
    assert [item["title"] for item in payload["items"]] == ["a2", "a1"]
    assert payload["has_more"] is False

    first = client.get("/api/notifications?limit=1").get_json()
    second = client.get("/api/notifications?limit=1&offset=1").get_json()
    assert [first["items"][0]["title"], second["items"][0]["title"]] == ["a2", "a1"]
    assert first["unread"] == 2 and first["has_more"] is True
    assert second["unread"] == 2 and second["has_more"] is False

    specs[1]["notify"] = True
    restored = client.get("/api/notifications?limit=10").get_json()
    assert restored["unread"] == 4
    assert [item["title"] for item in restored["items"]] == ["b2", "a2", "b1", "a1"]


def test_notifications_legacy_observation_matches_source_without_source_id(client, monkeypatch):
    specs = [
        {"id": "nitter-alice", "source": "nitter", "query": "alice",
         "enabled": True, "notify": False},
        {"id": "nitter-bob", "source": "nitter", "query": "bob",
         "enabled": True, "notify": True},
    ]
    monkeypatch.setattr(srv, "_specs", lambda: specs)
    _ingest(client,
            _obs(1, source="nitter", observed_at_ms=2000, title="alice muted",
                 raw={"watched_handle": "alice"}),
            _obs(2, source="nitter", observed_at_ms=3000, title="bob visible",
                 raw={"watched_handle": "bob"}))
    payload = client.get("/api/notifications?limit=10").get_json()
    assert payload["unread"] == 1
    assert [item["title"] for item in payload["items"]] == ["bob visible"]


def test_ensure_search_layer_idempotent():
    srv._ensure_search_layer()
    srv._ensure_search_layer()                      # second call: no-op
    ddoc = srv.store.get("_design/" + srv._SEARCH_DDOC)
    assert ddoc and set(srv._SEARCH_VIEWS) <= set(ddoc.get("views", {}))
    assert "by_topic" not in srv._SEARCH_VIEWS      # topic view removed


def test_search_token_prefix_and(client):
    _ingest(client,
            _obs(1, title="Transformers explained", body="attention layers",
                 observed_at_ms=2000),
            _obs(2, title="transformer scaling laws", body="compute",
                 observed_at_ms=3000),
            _obs(3, title="Rust rewriting Bun", body="zig considered",
                 observed_at_ms=4000))
    # exact token: both transformer docs
    r = client.get("/api/search?q=transformer").get_json()["items"]
    assert {d["native_id"] for d in r} == {"S1", "S2"}
    # prefix: same docs again
    r = client.get("/api/search?q=trans").get_json()["items"]
    assert {d["native_id"] for d in r} == {"S1", "S2"}
    # multi-token AND: only the doc with both 'transformer' and 'scal'
    r = client.get("/api/search?q=transformer+scal").get_json()["items"]
    assert {d["native_id"] for d in r} == {"S2"}


def test_search_structured_filters(client):
    _ingest(client,
            _obs(1, source="lobsters", observed_at_ms=2000),
            _obs(2, source="hackernews", observed_at_ms=3000),
            _obs(3, observed_at_ms=5000))
    assert {d["native_id"] for d in
            client.get("/api/search?source=lobsters").get_json()["items"]} == {"S1"}
    assert {d["native_id"] for d in
            client.get("/api/search?since_ms=2500").get_json()["items"]} == {"S2", "S3"}
    # q + structured filter compose
    r = client.get("/api/search?q=title&source=hackernews").get_json()["items"]
    assert {d["native_id"] for d in r} == {"S2", "S3"}


def test_search_recency_and_score(client):
    _ingest(client, _obs(1, observed_at_ms=1000, score=5),
            _obs(2, observed_at_ms=9000, score=0))
    r = client.get("/api/search?sort=recent&limit=1").get_json()["items"]
    assert r[0]["native_id"] == "S2"                # newest first
    r = client.get("/api/search?sort=score&limit=2").get_json()["items"]
    assert r[0]["native_id"] == "S1"                # score beats recency


def test_search_short_q_substring_fallback(client):
    _ingest(client, _obs(1, title="a bug in the matrix"),
            _obs(2, title="unrelated"))
    r = client.get("/api/search?q=a+bug").get_json()["items"]
    assert {d["native_id"] for d in r} == {"S1"}


def test_search_paging(client):
    _ingest(client, *[_obs(i, observed_at_ms=1000 + i) for i in range(1, 6)])
    p1 = client.get("/api/search?limit=2").get_json()
    assert [d["native_id"] for d in p1["items"]] == ["S5", "S4"]   # newest first
    assert p1["has_more"] is True and p1["page"] == 1
    assert p1["total"] == 5 and p1["capped"] is False
    p2 = client.get("/api/search?limit=2&offset=2").get_json()
    assert [d["native_id"] for d in p2["items"]] == ["S3", "S2"]
    assert p2["has_more"] is True and p2["page"] == 2
    p3 = client.get("/api/search?limit=2&offset=4").get_json()
    assert [d["native_id"] for d in p3["items"]] == ["S1"]
    assert p3["has_more"] is False
    p4 = client.get("/api/search?limit=2&offset=9").get_json()
    assert p4["items"] == [] and p4["has_more"] is False
    # q path pages too (5 docs contain 'title' in title/body)
    pq = client.get("/api/search?q=title&limit=2&offset=2").get_json()
    assert len(pq["items"]) == 2 and pq["has_more"] is True


def test_search_facets_count_without_the_source_filter(client):
    """A source chip must be worth the number of items clicking it shows.

    Counts are taken over the same window with the source filter lifted, so
    the chip row stays stable while a source is selected (and "All" keeps
    meaning the whole window, not the filtered page).
    """
    _ingest(client,
            _obs(1, source="lobsters", observed_at_ms=2000),
            _obs(2, source="hackernews", observed_at_ms=3000),
            _obs(3, source="hackernews", observed_at_ms=4000))
    d = client.get("/api/search?facets=1").get_json()
    assert d["total"] == 3
    assert d["facets"]["source"] == {"lobsters": 1, "hackernews": 2}

    d = client.get("/api/search?facets=1&source=lobsters").get_json()
    assert d["total"] == 1                       # the page narrowed
    assert d["facets"]["source"] == {"lobsters": 1, "hackernews": 2}

    d = client.get("/api/search?facets=1&since_ms=3500").get_json()
    assert d["facets"]["source"] == {"hackernews": 1}   # facets follow the window

    assert "facets" not in client.get("/api/search").get_json()   # opt-in only


def test_search_matches_legacy_endpoint(client):
    _ingest(client,
            _obs(1, title="Rust release", body="rc info", source="lobsters",
                 observed_at_ms=2000),
            _obs(2, title="Other", body="python note",
                 observed_at_ms=3000))
    for params in ("?q=rust", "?source=lobsters", "?since_ms=2500",
                   "?limit=1"):
        legacy = client.get(f"/api/observations{params}").get_json()
        modern = client.get(f"/api/search{params}").get_json()["items"]
        assert {d["id"] for d in legacy} == {d["id"] for d in modern}, params


# ── paper sources (arXiv · OpenAlex · Crossref · bioRxiv · generic RSS) ──────
def test_paper_sources_registered():
    for name in ("arxiv", "openalex", "crossref", "biorxiv", "rss"):
        assert name in src_pkg.SOURCE_REGISTRY
        assert any(m["name"] == name for m in src_pkg.SOURCE_META)


def test_arxiv_parse(monkeypatch):
    class F:
        entries = [{
            "id": "http://arxiv.org/abs/2609.11873v1",
            "title": " Recursive Self-Improvement ",
            "summary": "<p>An abstract.</p>",
            "published_parsed": (2026, 9, 13, 12, 0, 0, 0, 0, 0),
            "authors": [{"name": "Yi Duan"}, {"name": "Ying Liu"}],
        }]
    monkeypatch.setattr(wos_arxiv, "_throttle", lambda: None)
    monkeypatch.setattr(wos_arxiv, "get_feed", lambda url, **k: F())
    obs = wos_arxiv.ArxivSource().poll("cat:cs.AI", None)
    assert len(obs) == 1
    o = obs[0]
    assert o.source_type == "paper" and o.native_id == "2609.11873"
    assert o.native_url == "https://arxiv.org/abs/2609.11873"
    assert "<p>" not in o.body and o.author == "Yi Duan"
    obs2 = wos_arxiv.ArxivSource().poll("q", 9_999_999_999_999)
    assert obs2 == []


def test_arxiv_throttle(monkeypatch):
    sleeps = []
    monkeypatch.setattr(wos_arxiv.time, "sleep", lambda s: sleeps.append(s))
    monkeypatch.setattr(wos_arxiv.time, "time", lambda: 100.0)
    wos_arxiv._LAST_REQUEST[0] = 99.0
    wos_arxiv._throttle()
    assert sleeps == [2.0] and wos_arxiv._LAST_REQUEST[0] == 100.0


def test_openalex_parse(monkeypatch):
    data = {"results": [{
        "doi": "https://doi.org/10.1111/ABC.2", "display_name": "Federated Learning",
        "abstract_inverted_index": {"Learning": [1], "Federated": [0]},
        "publication_date": "2026-09-01",
        "authorships": [{"author": {"display_name": "A. Author"}}],
        "cited_by_count": 7, "id": "https://openalex.org/W1",
        "primary_location": {"source": {"display_name": "Nature"}},
    }]}
    monkeypatch.setattr(wos_openalex, "get_json", lambda url, **k: data)
    obs = wos_openalex.OpenAlexSource().poll("federated learning", None)
    o = obs[0]
    assert o.native_id == "10.1111/abc.2" and o.body == "Federated Learning"
    assert o.score == 7 and o.author == "A. Author"


def test_crossref_parse(monkeypatch):
    data = {"message": {"items": [{
        "DOI": "10.5555/XYZ.1", "title": ["A Journal Paper"],
        "abstract": "<jats:p>Plain body text</jats:p>",
        "author": [{"given": "Ada", "family": "Lovelace"}],
        "created": {"date-time": "2026-09-05T10:00:00Z"},
        "container-title": ["Journal"], "URL": "https://doi.org/10.5555/xyz.1",
    }]}}
    monkeypatch.setattr(wos_crossref, "get_json", lambda url, **k: data)
    obs = wos_crossref.CrossrefSource().poll("papers", None)
    o = obs[0]
    assert o.native_id == "10.5555/xyz.1" and o.author == "Ada Lovelace"
    assert "jats:" not in o.body and o.body == "Plain body text"
    assert o.observed_at_ms > 1_700_000_000_000


def test_biorxiv_parse(monkeypatch):
    pages = [
        {"collection": [
            {"doi": "10.1101/2026.09.01.1", "title": "Cell atlas",
             "abstract": "tissue", "date": "2026-09-01",
             "category": "genomics", "authors": "Li; Wang"},
            {"doi": "10.1101/2026.09.02.2", "title": "Protein folding",
             "abstract": "x", "date": "2026-09-02",
             "category": "structbio", "authors": "Kim"},
        ], "messages": [{"cursor": 2, "count": 2}]},
        {"collection": [], "messages": [{"cursor": 2, "count": 0}]},
    ]
    seq = iter(pages)
    monkeypatch.setattr(wos_biorxiv, "get_json", lambda url, **k: next(seq))
    obs = wos_biorxiv.BiorxivSource().poll("atlas", None)
    assert len(obs) == 1 and obs[0].native_id == "10.1101/2026.09.01.1"
    assert obs[0].author == "Li"


def test_rss_parse(monkeypatch):
    class F:
        entries = [{
            "id": "https://doi.org/10.1093/nature/1", "title": "News feature",
            "summary": "<p>n body</p>", "link": "https://www.nature.com/articles/x",
            "published_parsed": (2026, 9, 12, 9, 0, 0, 0, 0, 0),
        }]
    monkeypatch.setattr(wos_rss, "get_feed", lambda url, **k: F())
    obs = wos_rss.RssSource().poll("https://www.nature.com/nature.rss", None)
    assert obs[0].native_id == "https://doi.org/10.1093/nature/1"
    assert obs[0].native_url.endswith("/x")
    # a non-URL query is a config error, not a fetch: no observations
    assert wos_rss.RssSource().poll("not-a-url", None) == []

# ── settings: the writable override layer ────────────────────────────────────
# The seed file is a fixture: these tests substitute a two-spec seed so the
# merge, precedence and tombstones are asserted on known data.
def _test_seed() -> dict:
    return {
        "settings": {"nitter_instances": ["nitter.seed"]},
        "sources": [
            {"id": "rss-a", "source": "rss", "query": "https://a.example/feed",
             "interval_s": 600, "enabled": True},
            {"id": "hn-b", "source": "hackernews", "query": "front",
             "interval_s": 0, "enabled": True},
        ],
    }


@pytest.fixture
def seed(monkeypatch):
    monkeypatch.setattr(srv, "_load_seed", _test_seed)


@pytest.fixture(autouse=True)
def _restore_nitter_instances():
    """The adapter caches the resolved list: never leak it between tests."""
    yield
    src_pkg.SOURCE_REGISTRY["nitter"].set_instances(None)


def test_specs_merge_overrides(client, seed):
    srv._save_overrides({
        "rss-a": {"interval_s": 60},                       # patch a seed spec
        "nitter-new": {"source": "nitter", "query": "newhandle", "enabled": True},
        "hn-b": {"deleted": True},                         # tombstone a seed spec
    })
    specs = {s["id"]: s for s in srv._specs()}
    assert set(specs) == {"rss-a", "nitter-new"}
    assert specs["rss-a"]["interval_s"] == 60
    assert specs["rss-a"]["query"] == "https://a.example/feed"   # untouched keys survive
    assert specs["nitter-new"]["source"] == "nitter"


def test_settings_precedence_seed_then_env_then_db(client, seed, monkeypatch):
    monkeypatch.delenv("WOS_NITTER_INSTANCES", raising=False)
    eff, origin = srv._effective_settings()
    assert eff["nitter_instances"] == ["nitter.seed"]
    assert origin["nitter_instances"] == "seed"

    monkeypatch.setenv("WOS_NITTER_INSTANCES", "nitter.env, nitter.env2")
    eff, origin = srv._effective_settings()
    assert eff["nitter_instances"] == ["nitter.env", "nitter.env2"]
    assert origin["nitter_instances"] == "env"

    srv.store.put({"id": srv._SETTINGS_ID, "doc_type": "settings",
                   "nitter_instances": ["nitter.db"]})
    eff, origin = srv._effective_settings()
    assert eff["nitter_instances"] == ["nitter.db"]
    assert origin["nitter_instances"] == "db"


def test_settings_patch_endpoint(client, seed, monkeypatch):
    monkeypatch.delenv("WOS_NITTER_INSTANCES", raising=False)
    r = client.patch("/api/settings", json={
        "nitter_instances": ["http://127.0.0.1:8095", "nitter.net"]})
    assert r.status_code == 200
    j = r.get_json()
    assert j["nitter_instances"] == ["http://127.0.0.1:8095", "nitter.net"]
    assert j["origin"]["nitter_instances"] == "db"
    # applied to the live adapter — no restart, no .env edit
    assert src_pkg.SOURCE_REGISTRY["nitter"].instances == [
        "http://127.0.0.1:8095", "nitter.net"]
    # GET agrees
    assert client.get("/api/settings").get_json()["nitter_instances"] == [
        "http://127.0.0.1:8095", "nitter.net"]
    # validation
    assert client.patch("/api/settings",
                        json={"nitter_instances": "nope"}).status_code == 400
    assert client.patch("/api/settings",
                        json={"nitter_instances": []}).status_code == 400
    assert client.patch("/api/settings",
                        json={"nitter_instances": ["bad host!"]}).status_code == 400


def test_create_source_endpoint(client, seed):
    r = client.post("/api/sources", json={
        "source": "nitter", "query": "@newhandle", "interval_s": 900})
    assert r.status_code == 201
    j = r.get_json()
    assert j["origin"] == "db" and j["source"] == "nitter" and j["interval_s"] == 900
    assert j["id"].startswith("nitter-")

    listed = {s["id"]: s for s in client.get("/api/sources").get_json()}
    assert listed[j["id"]]["origin"] == "db"
    assert listed["rss-a"]["origin"] == "seed"

    # the same adapter+query twice would double-poll: rejected, not suffixed
    assert client.post("/api/sources", json={
        "source": "nitter", "query": "@newhandle"}).status_code == 409
    # validation
    assert client.post("/api/sources", json={"source": "nope", "query": "x"}).status_code == 400
    assert client.post("/api/sources", json={"source": "nitter"}).status_code == 400
    assert client.post("/api/sources", json={
        "source": "nitter", "query": "y", "interval_s": -1}).status_code == 400


def test_source_detail_and_audit_filter(client, seed):
    client.patch("/api/sources/rss-a", json={"enabled": False, "interval_s": 120})
    detail = client.get("/api/sources/rss-a").get_json()
    assert detail["spec"]["id"] == "rss-a"
    assert detail["status"]["id"] == "rss-a"
    assert detail["status"]["interval_effective_s"] == 120
    assert isinstance(detail["history"], list)
    assert detail["audit"] and detail["audit"][0]["id"] == "rss-a"
    filtered = client.get("/api/sources/audit?id=rss-a").get_json()
    assert filtered["entries"] and all(e["id"] == "rss-a" for e in filtered["entries"])
    assert client.get("/api/sources/nope").status_code == 404


def test_patch_and_delete_source_endpoints(client, seed):
    r = client.patch("/api/sources/rss-a", json={"enabled": False, "interval_s": 120})
    assert r.status_code == 200
    j = r.get_json()
    assert j["enabled"] is False and j["interval_s"] == 120 and j["origin"] == "db"
    assert j["query"] == "https://a.example/feed"          # untouched
    assert client.patch("/api/sources/nope", json={"enabled": True}).status_code == 404
    assert client.patch("/api/sources/rss-a", json={}).status_code == 400
    assert client.patch("/api/sources/rss-a", json={"query": " "}).status_code == 400

    # a seed spec is tombstoned: deleting it must survive the next read
    assert client.delete("/api/sources/hn-b").status_code == 204
    ids = {s["id"] for s in client.get("/api/sources").get_json()}
    assert "hn-b" not in ids and "rss-a" in ids
    assert srv._overrides()["hn-b"] == {"deleted": True}
    assert client.delete("/api/sources/hn-b").status_code == 404


def test_delete_added_source_removes_override(client, seed):
    created = client.post("/api/sources", json={
        "source": "nitter", "query": "temp"}).get_json()
    assert client.delete("/api/sources/" + created["id"]).status_code == 204
    assert created["id"] not in srv._overrides()
    assert created["id"] not in {s["id"] for s in srv._specs()}


def test_source_notify_setting_defaults_and_patches(client, seed):
    listed = {s["id"]: s for s in client.get("/api/sources").get_json()}
    assert listed["rss-a"]["notify"] is True

    res = client.patch("/api/sources/rss-a", json={"notify": False})
    assert res.status_code == 200
    assert res.get_json()["notify"] is False
    assert {s["id"]: s for s in client.get("/api/sources").get_json()}["rss-a"]["notify"] is False

    detail = client.get("/api/sources/rss-a").get_json()
    assert detail["spec"]["notify"] is False
    assert detail["status"]["notify"] is False
    audit = client.get("/api/sources/audit?id=rss-a").get_json()["entries"]
    assert any("notify: True → False" in e.get("summary", "") for e in audit)

    created = client.post("/api/sources", json={
        "source": "nitter", "query": "quiet", "notify": False})
    assert created.status_code == 201
    assert created.get_json()["notify"] is False
    assert {s["id"]: s for s in client.get("/api/sources").get_json()}[created.get_json()["id"]]["notify"] is False


# ── incremental analytics (rollups) ──────────────────────────────────────────
def test_tokenize_folds_plurals_and_drops_function_words():
    toks = A.tokenize("Models and years of agents; que los per any 2026 @someone")
    assert toks == ["model", "agent"], toks
    # the same concept must not appear twice in a word cloud
    assert "models" not in toks and "agents" not in toks
    assert A.tokenize("Studies of policies and analyses") == ["study", "policy", "analysis"]


def test_rollup_matches_the_reference_computation(client):
    """Buckets + merge must equal the doc-walking path, not approximate it."""
    now = srv.now_ms()
    items = [_obs(i, title="apple iphone model", body="great model",
                  observed_at_ms=now - 3 * 3_600_000 + i * 60_000) for i in range(6)]
    client.post("/api/ingest", json={"observations": items})
    docs = [d for d in srv.store.all() if d.get("doc_type") == "observation"]

    reference = A.compute(docs, srv.VADER)
    srv.rollup.rebuild(srv.store, srv.VADER)
    win = srv.rollup.load_window(srv.store, 0)
    rolled = A.compute_from_rollup(win, None)

    assert rolled["n"] == reference["n"]
    assert [t["name"] for t in rolled["top_terms"][:5]] == \
           [t["name"] for t in reference["top_terms"][:5]]
    assert rolled["sources"] == reference["sources"]
    assert sum(rolled["volume"]["total"]) == reference["n"]


def test_ingest_updates_the_buckets_incrementally(client):
    """A poll writes new documents and their buckets; no corpus scan involved."""
    items = [_obs(i, observed_at_ms=1750000000000 + i) for i in range(3)]
    client.post("/api/ingest", json={"observations": items})
    meta_one = srv.rollup.revision(srv.store)
    a = client.get("/api/analytics").get_json()
    assert a["n"] == 3 and a["coverage"]["docs"] == 3

    client.post("/api/ingest", json={"observations": [_obs(9, observed_at_ms=1750000009999)]})
    assert srv.rollup.revision(srv.store) > meta_one       # the write moved the revision
    srv._ANALYTICS_CACHE.clear()                            # TTL: fresh by request
    a2 = client.get("/api/analytics").get_json()
    assert a2["n"] == 4
    assert a2["generated_at_ms"] != a["generated_at_ms"]   # not a stale cache hit


def test_poll_result_callback_updates_source_state(client):
    source_id = "nitter-teortaxesTex"
    payload = {
        "task_id": "QTASK-CALLBACK-1",
        "state": "completed",
        "labels": {"source_id": source_id},
        "result": {"fetched": 3, "written": 2, "rejected": 1,
                   "last_observed_ms": 1750000000123},
        "duration_ms": 250,
    }
    assert client.post("/api/poll/result", json=payload).status_code == 202
    state = client.get("/api/state", query_string={"source_id": source_id}).get_json()[0]
    assert state["last_fetched_ms"] > 0
    assert state["last_observed_ms"] == 1750000000123
    assert state["last_poll_task_id"] == "QTASK-CALLBACK-1"
    assert state["history"][-1]["task_id"] == "QTASK-CALLBACK-1"
    # The callback is idempotent by task id.
    assert client.post("/api/poll/result", json=payload).get_json()["duplicate"] is True


def test_state_endpoint_reads_one_document(client):
    client.post("/api/state", json={"source_id": "nitter-x", "last_fetched_ms": 1234,
                                    "last_error": None, "error_count": 0})
    rows = client.get("/api/state?source_id=nitter-x").get_json()
    assert len(rows) == 1 and rows[0]["last_fetched_ms"] == 1234
    assert client.get("/api/state?source_id=missing").get_json() == []
    all_rows = client.get("/api/state").get_json()
    assert {r["source_id"] for r in all_rows} == {"nitter-x"}


def test_nitter_all_instances_fail_raises(monkeypatch):
    calls = []

    def fake(url, *a, **k):
        calls.append(url)
        raise RuntimeError("mirror down")

    monkeypatch.setattr(nitter, "get_feed", fake)
    src = nitter.NitterSource()
    src.set_instances(["nitter.net", "xcancel.com"])
    with pytest.raises(RuntimeError, match="all nitter instances failed"):
        src.poll("karpathy", None)
    assert len(calls) == 2


def test_nitter_bozo_non_feed_page_is_failure_not_empty(monkeypatch):
    class _Junk:
        bozo = True
        entries = []
        bozo_exception = ValueError("not an RSS feed")

    monkeypatch.setattr(nitter, "get_feed", lambda *a, **k: _Junk())
    src = nitter.NitterSource()
    src.set_instances(["nitter.click"])
    with pytest.raises(RuntimeError, match="invalid feed"):
        src.poll("karpathy", None)


def test_nitter_valid_empty_feed_is_success(monkeypatch):
    class _Empty:
        bozo = False
        entries = []

    monkeypatch.setattr(nitter, "get_feed", lambda *a, **k: _Empty())
    src = nitter.NitterSource()
    src.set_instances(["nitter.net"])
    assert src.poll("karpathy", None) == []


def test_nitter_bozo_primary_fails_over_to_valid_instance(monkeypatch):
    class _Junk:
        bozo = True
        entries = []
        bozo_exception = ValueError("junk page")

    class _Good:
        bozo = False
        entries = [{
            "id": "42",
            "link": "https://nitter.net/karpathy/status/42",
            "title": "karpathy: hello",
            "published_parsed": (2026, 7, 19, 12, 0, 0, 0, 0, 0),
        }]

    def fake(url, *a, **k):
        return _Junk() if "nitter.click" in url else _Good()

    monkeypatch.setattr(nitter, "get_feed", fake)
    src = nitter.NitterSource()
    src.set_instances(["nitter.click", "nitter.net"])
    obs = src.poll("karpathy", None)
    assert [o.native_id for o in obs] == ["42"]


def test_analytics_reports_its_coverage(client):
    client.post("/api/ingest", json={"observations": [_obs(1, observed_at_ms=1750000050000)]})
    a = client.get("/api/analytics").get_json()
    c = a["coverage"]
    assert c["docs"] == 1 and c["last_ms"] == 1750000050000
    assert c["granularity"] in ("hour", "day")
