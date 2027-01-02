"""The Situation — composition rules.

The brief is only as good as its honesty: these tests pin the contract that
it reports absence instead of estimating, and that a tension is asserted only
when the fact behind it was read.

Run:  env/bin/python -m pytest app/support/test_situation.py
"""
import os
import sys
from datetime import datetime, timedelta, timezone

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # app/

from support.situation import compose, render_text  # noqa: E402

NOW = datetime(2026, 12, 13, 20, 0, tzinfo=timezone.utc)
THRESHOLDS = {
    "declared": {"capacity_hours_week": None, "sleep_floor_hours": None,
                 "inactivity_review_days": 2, "commitment_review_days": 7},
    "operational": {"world_stale_hours": 24, "attention_stale_days": 3,
                    "aging_action_days": 21},
}


def fixture(path):
    """A small, realistic slice of each sub-system's API."""
    fresh = int((NOW - timedelta(minutes=20)).timestamp() * 1000)
    recent = (NOW - timedelta(hours=1)).isoformat()
    stale = (NOW - timedelta(days=60)).isoformat()
    return {
        "mad/api/dashboard/stats": {"total_records": 33},
        "mad/api/intents/active-set": {
            "aux": {"active": 0, "triage": 2, "history": 0},
            "groups": {"active": [], "triage": [], "history": []},
        },
        "aoos/api/dashboard/stats": {
            "by_scheduling_state": {"in-progress": 10, "done": 3},
            "blocked_actions": 2, "conflicts": 0, "scheduled_minutes": 1200,
        },
        "aoos/api/actions": [
            {"id": "ACT-1", "scheduling_state": "in-progress",
             "updated_at": recent},
        ],
        "aoos/api/sessions/totals": {"count": 6, "grand_minutes": 576},
        "wos/api/dashboard/stats": {"observations": 7367, "sources_enabled": 260,
                                    "latest_observed_ms": fresh},
        "wos/api/highlights?limit=2": {"items": [{"title": "A flagged item"}]},
        "pkts/api/dashboard/stats": {"total_keystrokes": 2558, "session_count": 16,
                                     "mean_dwell_ms": 112.9},
        "pkts/api/sessions": [{"start": recent}],
        "pwts/api/analytics": {"idle_gaps": [{"duration_ms": 1977657}]},
        "acsms/api/dashboard/stats": {
            "attention": [{"name": "Technical writing", "state": "never-practiced"}],
            "domains": [{"on-track": 0, "neglected": 0, "never-practiced": 1}],
        },
        "gis/api/dashboard/stats": {"active": 17, "total": 23, "critical": 5},
        "pks/api/nodes/overlay": {"count": 1},
        "_stale": stale,
    }


def getter(data):
    def get(path):
        value = data.get(path)
        return dict(value) if isinstance(value, dict) else value
    return get


def test_reports_the_absence_of_intent_over_the_presence_of_action():
    brief = compose(getter(fixture("")), THRESHOLDS, NOW)
    kinds = [t["kind"] for t in brief["tensions"]]
    assert "no-intent" in kinds
    assert brief["posture"] == "adrift"
    assert "nothing is selected as intent" in brief["reading"]


def test_absent_sources_are_reported_not_estimated():
    brief = compose(getter({}), THRESHOLDS, NOW)
    assert all(s["text"] is None for s in brief["sections"])
    assert brief["tensions"] == []
    assert brief["sources"]["reporting"] == 0
    assert brief["posture"] == "settled"


def test_a_settled_state_asserts_nothing():
    data = fixture("")
    data["mad/api/intents/active-set"] = {
        "aux": {"active": 1, "triage": 0, "history": 0},
        "groups": {"active": [{"status": "Committed", "content": "Ship the brief",
                               "actions": [{"action": "ACT-1"}]}],
                   "triage": [], "history": []},
    }
    data["aoos/api/dashboard/stats"].update({"blocked_actions": 0})
    data["acsms/api/dashboard/stats"].update({"attention": []})
    brief = compose(getter(data), THRESHOLDS, NOW)
    assert brief["tensions"] == []
    assert brief["posture"] == "settled"


def test_stale_instruments_are_named_as_such():
    data = fixture("")
    data["pkts/api/sessions"] = [{"start": data["_stale"]}]
    data["wos/api/dashboard/stats"]["latest_observed_ms"] = int(
        (NOW - timedelta(days=3)).timestamp() * 1000)
    # isolate staleness from the other tensions so the cap cannot hide it
    data["mad/api/intents/active-set"] = {
        "aux": {"active": 1, "triage": 0, "history": 0},
        "groups": {"active": [{"status": "Committed", "content": "Ship",
                               "actions": [{"action": "ACT-1"}]}],
                   "triage": [], "history": []},
    }
    data["aoos/api/dashboard/stats"].update({"blocked_actions": 0})
    data["acsms/api/dashboard/stats"].update({"attention": []})
    kinds = [t["kind"] for t in compose(getter(data), THRESHOLDS, NOW)["tensions"]]
    assert "stale-attention" in kinds
    assert "stale-world" in kinds


def test_a_committed_intent_without_an_action_is_abandonment():
    data = fixture("")
    data["mad/api/intents/active-set"] = {
        "aux": {"active": 1, "triage": 0, "history": 0},
        "groups": {"active": [{"status": "Committed", "content": "Unlinked",
                               "actions": []}], "triage": [], "history": []},
    }
    kinds = [t["kind"] for t in compose(getter(data), THRESHOLDS, NOW)["tensions"]]
    assert "abandonment" in kinds


def test_a_rebuilding_rollup_is_not_read_as_an_empty_world():
    data = fixture("")
    data["wos/api/dashboard/stats"] = {"observations": 0, "sources_enabled": 260,
                                       "latest_observed_ms": 0}
    brief = compose(getter(data), THRESHOLDS, NOW)
    noticed = next(s for s in brief["sections"] if s["key"] == "noticed")
    assert noticed["text"] is None
    assert "0 observations" not in brief["reading"]


def test_each_reading_names_the_figure_it_rests_on():
    brief = compose(getter(fixture("")), THRESHOLDS, NOW)
    for s in brief["sections"]:
        if s["text"]:
            assert s["figure"], s["key"]
            assert s["figure"] in s["text"], (s["key"], s["figure"], s["text"])


def test_missing_sources_are_named():
    brief = compose(getter({}), THRESHOLDS, NOW)
    assert len(brief["sources"]["missing"]) == brief["sources"]["of"]


def test_the_text_brief_carries_every_section_and_the_tensions():
    brief = compose(getter(fixture("")), THRESHOLDS, NOW)
    text = render_text(brief)
    assert "the situation" in text
    assert "what do you want?" in text
    assert "what needs attention?" in text
    assert "no capacity ceiling" in text


def test_sections_carry_structured_metrics_for_the_brief():
    brief = compose(getter(fixture("")), THRESHOLDS, NOW)
    by_key = {s["key"]: s for s in brief["sections"]}
    assert by_key["noticed"]["metrics"]["observations"] == 7367
    assert by_key["noticed"]["metrics"]["sources"] == 260
    assert by_key["noticed"]["metrics"]["newest_age_s"] == 1200
    assert by_key["want"]["metrics"] == {"selected": 0, "triage": 2, "held": 33}
    assert by_key["took-on"]["metrics"] == {
        "in_motion": 10, "blocked": 2, "committed_hours": 20}
    assert by_key["did"]["metrics"]["completed"] == 3
    assert by_key["did"]["metrics"]["sessions"] == 6
    assert by_key["did"]["metrics"]["hours"] == 10
    assert by_key["attending"]["metrics"]["keys"] == 2558
    assert by_key["attending"]["metrics"]["idle_gaps"] == 1
    assert by_key["attending"]["metrics"]["longest_gap"] == "33 min"
    assert by_key["knowing"]["metrics"] == {
        "active": 17, "total": 23, "critical": 5, "pks_edits": 1}
    assert by_key["becoming"]["metrics"]["on_track"] == 0
    assert by_key["becoming"]["metrics"]["domains"] == 1
    assert by_key["becoming"]["metrics"]["never"] == ["Technical writing"]


def test_absent_sources_have_no_metrics_instead_of_zeroes():
    brief = compose(getter({}), THRESHOLDS, NOW)
    by_key = {s["key"]: s for s in brief["sections"]}
    assert by_key["noticed"]["metrics"]["observations"] is None
    assert by_key["took-on"]["metrics"]["in_motion"] is None
    assert by_key["knowing"]["metrics"]["active"] is None
    assert by_key["becoming"]["metrics"]["on_track"] is None
    assert by_key["becoming"]["metrics"]["never"] == []


def test_neglect_tension_lists_every_unpractised_skill():
    data = fixture("")
    names = ["Technical writing", "Systems Thinking", "CouchDB data modeling",
             "Designing practice regimes"]
    data["acsms/api/dashboard/stats"]["attention"] = [
        {"name": n, "state": "never-practiced"} for n in names]
    brief = compose(getter(data), THRESHOLDS, NOW)
    becoming = next(s for s in brief["sections"] if s["key"] == "becoming")
    neglect = next(t for t in brief["tensions"] if t["kind"] == "neglect")
    assert becoming["metrics"]["never"] == names
    assert neglect["chips"] == names
    # the compact text line still names the first three; the UI has all four
    assert len(neglect["evidence"].split(" · ")) == 3
