"""MAD — intent projection: derived status and the Active Intent Set.

Offline tests: they exercise the pure projection in ``intents.py`` and never
touch CouchDB, so they run in every suite.
"""
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from intents import active_set, action_refs, intent_status, is_intent, project  # noqa: E402


def record(**overrides):
    base = {
        "id": "REC-2026-00001", "record_type": "Intent",
        "content": "Publish the decision entry", "detail": "Why it matters",
        "tags": ["intent", "domain/tooling"], "created_at": "2026-12-01T00:00:00Z",
        "annotations": [], "links": [],
    }
    base.update(overrides)
    return base


def lifecycle(text, **fields):
    entry = {"id": "ann-1", "kind": "lifecycle", "text": text, "created_at": "2026-12-02T10:00:00Z"}
    entry.update(fields)
    return entry


def test_only_intent_records_are_intents():
    assert is_intent(record()) is True
    assert is_intent(record(record_type="intent")) is True
    assert is_intent(record(record_type="Idea")) is False
    assert is_intent({"record_type": None}) is False


def test_status_defaults_to_generated():
    assert intent_status(record()) == "Generated"


def test_status_follows_the_latest_lifecycle_annotation():
    r = record(annotations=[lifecycle("Generated"), lifecycle("Selected"), lifecycle("Committed")])
    assert intent_status(r) == "Committed"


def test_status_ignores_non_lifecycle_annotations():
    r = record(annotations=[{"kind": "note", "text": "Committed to the backlog"}])
    assert intent_status(r) == "Generated"


def test_status_accepts_a_state_field_and_any_case():
    r = record(annotations=[lifecycle("fulfilled")])
    assert intent_status(r) == "Fulfilled"
    r = record(annotations=[{"kind": "lifecycle", "intent_state": "Dropped"}])
    assert intent_status(r) == "Dropped"


def test_action_refs_read_act_targets_and_relations():
    r = record(links=[
        {"target": "ACT-2026-0001", "relation": "committed-to"},
        {"target": "REC-2026-00002", "relation": "derived-from"},
        {"target": "REC-2026-00003", "relation": "fulfilled-by"},
    ])
    refs = action_refs(r)
    assert {ref["action"] for ref in refs} >= {"ACT-2026-0001", "REC-2026-00003"}
    assert any(ref["relation"] == "committed-to" for ref in refs)


def test_active_set_groups_and_counts():
    records = [
        record(id="REC-1"),
        record(id="REC-2", annotations=[lifecycle("Selected")]),
        record(id="REC-3", annotations=[lifecycle("Committed")],
               links=[{"target": "ACT-1", "relation": "committed-to"}]),
        record(id="REC-4", annotations=[lifecycle("Fulfilled")]),
        record(id="REC-5", annotations=[lifecycle("Dropped")]),
        record(id="REC-9", record_type="Idea", content="not an intent"),
    ]
    payload = active_set(records, now=datetime(2026, 12, 13, tzinfo=timezone.utc))
    assert payload["total"] == 5
    assert payload["aux"] == {"triage": 1, "active": 2, "history": 2}
    assert [i["id"] for i in payload["groups"]["triage"]] == ["REC-1"]
    assert {i["id"] for i in payload["groups"]["active"]} == {"REC-2", "REC-3"}
    assert payload["counts"]["Committed"] == 1


def test_project_reports_age_and_actions():
    r = record(annotations=[lifecycle("Committed")],
               links=[{"target": "ACT-7", "relation": "committed-to"}])
    intent = project(r, now=datetime(2026, 12, 13, tzinfo=timezone.utc))
    assert intent["status"] == "Committed"
    assert intent["age_days"] == 12
    assert intent["actions"] == [{"action": "ACT-7", "relation": "committed-to"}]
