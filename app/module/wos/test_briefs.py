"""``wos.brief.v1`` — the structured model reading of a window.

Pure-validator tests plus the ``/api/briefs`` routes. Runs after
``test_wos.py`` (which owns the ``wos_test_wos`` database lifecycle).
"""

import json
import time

import pytest

from wos import brief as B
import wos.server as srv


# ── the validator ────────────────────────────────────────────────────────────

def _brief(**over):
    """A minimal valid wos.brief.v1 payload."""
    payload = {
        "schema": "wos.brief.v1",
        "window": {"hours": 168, "from": "2026-12-06T00:00:00Z", "to": "2026-12-13T00:00:00Z"},
        "headline": "A week of model news and one election.",
        "takeaway": "Models moved; verification is the question.",
        "model": {"name": "test-model", "notes": ""},
        "sections": [
            {"id": "new", "question": "What's new?", "gloss": "g",
             "claims": [{"title": "A 4D counterexample",
                         "detail": "Smooth Poincare fail.",
                         "refs": ["OBS-aaa", "OBS-aaa", "OBS-bbb"],
                         "certainty": 0.82,
                         "certainty_basis": "primary source"}]},
            {"id": "changed", "question": "What changed?", "claims": []},
            {"id": "implications", "question": "What are the implications?", "claims": []},
            {"id": "takeaways", "question": "What are the key takeaways?", "claims": []},
        ],
    }
    payload.update(over)
    return payload


def test_normalize_keeps_a_valid_brief():
    b = B.normalize(_brief())
    assert b["schema"] == "wos.brief.v1"
    assert [s["id"] for s in b["sections"]] == ["new", "changed", "implications", "takeaways"]
    claim = b["sections"][0]["claims"][0]
    assert claim["refs"] == ["OBS-aaa", "OBS-bbb"]          # deduped, order kept
    assert claim["certainty"] == 0.82


def test_normalize_rejects_structural_garbage():
    with pytest.raises(B.BriefError, match="JSON object"):
        B.normalize("not an object")
    with pytest.raises(B.BriefError, match="schema"):
        B.normalize(_brief(schema="wos.brief.v0"))
    for missing in ("new", "takeaways"):
        payload = _brief()
        payload["sections"] = [s for s in payload["sections"] if s["id"] != missing]
        with pytest.raises(B.BriefError, match=missing):
            B.normalize(payload)
    with pytest.raises(B.BriefError, match="unknown"):
        B.normalize(_brief(sections=_brief()["sections"] + [{"id": "vibes", "question": "Vibes?", "claims": []}]))
    with pytest.raises(B.BriefError, match="headline"):
        B.normalize(_brief(headline="   "))
    with pytest.raises(B.BriefError, match="takeaway"):
        B.normalize(_brief(takeaway=None))
    bad = _brief()
    bad["sections"][0]["claims"][0]["certainty"] = 1.4
    with pytest.raises(B.BriefError, match="certainty"):
        B.normalize(bad)
    bad = _brief()
    bad["sections"][0]["claims"][0]["refs"] = "OBS-aaa"
    with pytest.raises(B.BriefError, match="refs"):
        B.normalize(bad)
    bad = _brief()
    bad["sections"][0]["claims"][0]["title"] = "  "
    with pytest.raises(B.BriefError, match="title"):
        B.normalize(bad)


def test_normalize_clamps_over_length_content_instead_of_refusing():
    payload = _brief()
    payload["headline"] = "x" * 900
    payload["takeaway"] = "y" * 900
    claim = payload["sections"][0]["claims"][0]
    claim["title"] = "t" * 900
    claim["detail"] = "d" * 900
    claim["certainty_basis"] = "b" * 900
    claim["refs"] = [f"OBS-{i:03d}" for i in range(20)]
    payload["sections"][0]["claims"] = [claim] * 30
    b = B.normalize(payload)
    assert len(b["headline"]) <= B.LIMITS["headline"]
    assert len(b["takeaway"]) <= B.LIMITS["takeaway"]
    c = b["sections"][0]["claims"][0]
    assert len(c["title"]) <= B.LIMITS["claim.title"]
    assert len(c["detail"]) <= B.LIMITS["claim.detail"]
    assert len(c["certainty_basis"]) <= B.LIMITS["claim.certainty_basis"]
    assert len(c["refs"]) <= B.MAX_REFS
    assert len(b["sections"][0]["claims"]) <= B.MAX_CLAIMS_PER_SECTION
    # unknown keys are dropped, not stored
    payload["injected"] = "<script>"
    assert "injected" not in B.normalize(payload)


def test_classify_refs_uses_the_store():
    brief = B.normalize(_brief())
    store_docs = {
        "OBS-aaa": {"doc_type": "observation", "observed_at_ms": 1_700_000_000_000},
        "OBS-bbb": {"doc_type": "observation", "observed_at_ms": 1_500_000_000_000},
    }
    classes = B.classify_refs(brief, store_docs.get,
                              from_ms=1_600_000_000_000, to_ms=1_800_000_000_000)
    assert classes == {"OBS-aaa": "in_window", "OBS-bbb": "outside_window"}

    classes = B.classify_refs(brief, lambda _id: None)
    assert classes["OBS-aaa"] == "missing"


def test_stats_reports_coverage_and_certainty():
    brief = B.normalize(_brief())
    s = B.stats(brief, {"OBS-aaa": "in_window", "OBS-bbb": "missing"})
    assert s["claims"] == 1 and s["with_refs"] == 1
    assert s["missing_refs"] == 1 and s["outside_refs"] == 0
    assert s["mean_certainty"] == 0.82


# ── the routes ───────────────────────────────────────────────────────────────

@pytest.fixture()
def api(client):
    return client


def test_brief_round_trip(api):
    srv.store.delete("BRIEFS")
    doc = {"doc_type": "observation", "source": "rss-test"}
    srv.store.put({"id": "OBS-aaa", **doc, "observed_at_ms": 1_700_000_000_000})
    srv.store.put({"id": "OBS-bbb", **doc, "observed_at_ms": 1_500_000_000_000})
    r = api.post("/api/briefs", data=json.dumps({
        "window_hours": 168, "from_ms": 1_600_000_000_000, "to_ms": 1_800_000_000_000,
        "count": 119, "brief": _brief(),
    }), content_type="application/json")
    assert r.status_code == 201, r.get_json()
    entry = r.get_json()
    assert entry["stats"]["claims"] == 1
    assert entry["ref_classes"]["OBS-aaa"] == "in_window"
    assert entry["ref_classes"]["OBS-bbb"] == "outside_window"

    r = api.get("/api/briefs")
    body = r.get_json()
    assert body["total"] == 1
    assert body["by_window"]["168"] == entry["id"]
    assert body["entries"][0]["brief"]["headline"] == "A week of model news and one election."

    r = api.post("/api/briefs", data=json.dumps({"brief": {"schema": "nope"}}),
                 content_type="application/json")
    assert r.status_code == 400
    assert "schema" in r.get_json()["error"]

    r = api.delete(f"/api/briefs/{entry['id']}")
    assert r.status_code == 200
    assert api.get("/api/briefs").get_json()["total"] == 0


def test_brief_accepts_the_pasteds_string_form(api):
    srv.store.delete("BRIEFS")
    r = api.post("/api/briefs", data=json.dumps({
        "window_hours": None, "count": 5,
        "brief": json.dumps(_brief(window={"hours": None, "from": None, "to": None})),
    }), content_type="application/json")
    assert r.status_code == 201, r.get_json()
    entry = r.get_json()
    assert entry["window_hours"] is None
    assert entry["ref_classes"]["OBS-aaa"] == "missing"   # nothing in the store


def test_observations_are_untouched_by_the_brief_routes(api):
    """The reading must never write observations: it reads the store only."""
    before = api.get("/api/observations?limit=1000").get_json()
    before = before.get("items") if isinstance(before, dict) else before
    api.post("/api/briefs", data=json.dumps({
        "window_hours": 168, "count": 1, "brief": _brief(),
    }), content_type="application/json")
    after = api.get("/api/observations?limit=1000").get_json()
    after = after.get("items") if isinstance(after, dict) else after
    assert len(after) == len(before)


def test_brief_does_not_carry_markdown(api):
    """Claims are plain text; renderers must not need an HTML pass."""
    b = B.normalize(_brief(headline="<b>bold</b> & \"quotes\""))
    assert b["headline"] == "<b>bold</b> & \"quotes\""   # stored verbatim,
    # and the UI escapes it — asserted in test_wos_content via the esc() contract.

def test_single_observation_route_projects_like_the_list(api):
    """A ref chip must open its observation even outside the sheet's page."""
    srv.store.put({"id": "OBS-single", "doc_type": "observation",
                   "source": "rss-test", "title": "one",
                   "observed_at_ms": 1_700_000_000_000})
    r = api.get("/api/observations/OBS-single")
    assert r.status_code == 200
    item = r.get_json()
    assert item["id"] == "OBS-single" and item["source"] == "rss-test"
    assert "open_url" in item
    assert api.get("/api/observations/OBS-nope").status_code == 404
