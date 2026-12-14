"""MAD — intent projection.

Intent Management is not a separate system: an intent is a MAD record with
``record_type: "Intent"``, classified by tags and advanced by append-only
lifecycle annotations. This module derives the state and serves the Active
Intent Set without owning any storage.

Lifecycle annotations use ``kind: "lifecycle"`` and name a status in their
``text`` (or a ``state`` field):

    {"kind": "lifecycle", "text": "Generated"}
    {"kind": "lifecycle", "text": "Selected"}
    {"kind": "lifecycle", "text": "Committed", "action_ref": "ACT-…"}

The latest known status wins; no annotation means "Generated". The record's
content, detail and tags are never mutated — a correction is a new record with
a ``supersedes`` link.
"""
from __future__ import annotations

from datetime import datetime, timezone

INTENT_TYPE = "Intent"
LIFECYCLE_KIND = "lifecycle"
STATUSES = ("Generated", "Selected", "Committed", "Fulfilled", "Dropped")
TRIAGE = {"Generated"}
ACTIVE = {"Selected", "Committed"}
HISTORY = {"Fulfilled", "Dropped"}


def is_intent(record):
    return str(record.get("record_type") or "").strip().lower() == INTENT_TYPE.lower()


def intent_status(record):
    """Derive the status from the latest lifecycle annotation."""
    status = "Generated"
    for annotation in record.get("annotations") or []:
        if str(annotation.get("kind") or "").strip().lower() != LIFECYCLE_KIND:
            continue
        # ``state`` on a MAD annotation is the annotation's own lifecycle
        # (always "active"); the intent status comes from the text or an explicit
        # ``intent_state`` field.
        text = str(annotation.get("intent_state") or annotation.get("text") or "")
        for candidate in STATUSES:
            if candidate.lower() in text.lower():
                status = candidate
    return status


def action_refs(record):
    """Links that point at an AOOS action, with their relation."""
    out = []
    for link in record.get("links") or []:
        target = str(link.get("target") or "")
        relation = str(link.get("relation") or link.get("type") or "")
        if target.startswith("ACT-") or relation in ("committed-to", "fulfilled-by"):
            out.append({"action": target, "relation": relation})
    return out


def _age_days(created_at, now):
    if not created_at:
        return None
    try:
        stamp = datetime.fromisoformat(str(created_at).replace("Z", "+00:00"))
    except ValueError:
        return None
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return max(0, (now - stamp).days)


def project(record, now=None):
    """The API shape of one intent."""
    now = now or datetime.now(timezone.utc)
    status = intent_status(record)
    return {
        "id": record.get("id"),
        "content": record.get("content") or "",
        "detail": record.get("detail") or "",
        "status": status,
        "tags": list(record.get("tags") or []),
        "domain": record.get("domain"),
        "created_at": record.get("created_at"),
        "age_days": _age_days(record.get("created_at"), now),
        "actions": action_refs(record),
        "links": list(record.get("links") or []),
    }


def active_set(records, now=None):
    """The read-only aggregation served to AOOS: counts and grouped intents."""
    now = now or datetime.now(timezone.utc)
    intents = [project(r, now) for r in records if is_intent(r)]
    intents.sort(key=lambda i: (STATUSES.index(i["status"]) if i["status"] in STATUSES else 99,
                                i.get("created_at") or ""))
    counts = {status: 0 for status in STATUSES}
    for intent in intents:
        counts[intent["status"]] = counts.get(intent["status"], 0) + 1
    return {
        "as_of": now.isoformat(),
        "counts": counts,
        "total": len(intents),
        "aux": {
            "triage": counts.get("Generated", 0),
            "active": counts.get("Selected", 0) + counts.get("Committed", 0),
            "history": counts.get("Fulfilled", 0) + counts.get("Dropped", 0),
        },
        "groups": {
            "triage": [i for i in intents if i["status"] in TRIAGE],
            "active": [i for i in intents if i["status"] in ACTIVE],
            "history": [i for i in intents if i["status"] in HISTORY],
        },
    }
