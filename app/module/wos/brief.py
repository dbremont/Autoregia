"""``wos.brief.v1`` — the structured model reading of an observation window.

The Summary view exports a window's observations; a free LLM answers with a
JSON brief that answers four questions (What's new? What changed? What are
the implications? What are the key takeaways?), each claim carrying:

* ``refs``        — observation ids it rests on (traceability),
* ``certainty``   — the model's *own* confidence that the sentence is correct
                    (0-1). Not a measured probability; the UI says so.

This module is pure: normalisation, ref classification and statistics. The
Flask layer (``server.py``) wires the store in; tests exercise it directly.
"""

from __future__ import annotations

SCHEMA = "wos.brief.v1"
SECTIONS = ("new", "changed", "implications", "takeaways")

MAX_CLAIMS_PER_SECTION = 8
MAX_CLAIMS = 32
MAX_REFS = 6

# Text ceilings — enforced by truncation, not rejection: an over-long model
# answer is clamped into shape, a structurally wrong one is refused.
LIMITS = {
    "headline": 240,
    "takeaway": 600,
    "model.name": 80,
    "model.notes": 400,
    "section.gloss": 160,
    "claim.title": 120,
    "claim.detail": 400,
    "claim.certainty_basis": 160,
    "ref.id": 64,
    "window.stamp": 64,
}


class BriefError(ValueError):
    """The payload is not a ``wos.brief.v1`` brief. Message names the path."""


def _clamp(text, limit: int) -> str:
    return str(text or "").strip()[:limit]


def _need_str(value, path: str, limit: int) -> str:
    if not isinstance(value, str) or not value.strip():
        raise BriefError(f"{path} must be a non-empty string")
    return _clamp(value, limit)


def _opt_str(value, path: str, limit: int) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise BriefError(f"{path} must be a string")
    return _clamp(value, limit)


def normalize(payload) -> dict:
    """Validate + clamp a pasted model answer into a clean brief dict.

    Raises :class:`BriefError` for structural problems (wrong schema, missing
    or unknown sections, malformed claims). Over-length strings are truncated.
    Unknown keys are dropped — the archive stores what the schema defines.
    """
    if not isinstance(payload, dict):
        raise BriefError("the answer must be a JSON object")
    if payload.get("schema") != SCHEMA:
        raise BriefError(f"schema must be {SCHEMA!r}")

    window = payload.get("window") or {}
    if not isinstance(window, dict):
        raise BriefError("window must be an object")
    hours = window.get("hours")
    if hours is not None and not isinstance(hours, int):
        raise BriefError("window.hours must be an integer or null")
    brief: dict = {
        "schema": SCHEMA,
        "window": {
            "hours": hours,
            "from": _opt_str(window.get("from"), "window.from", LIMITS["window.stamp"]) or None,
            "to": _opt_str(window.get("to"), "window.to", LIMITS["window.stamp"]) or None,
        },
        "headline": _need_str(payload.get("headline"), "headline", LIMITS["headline"]),
        "takeaway": _need_str(payload.get("takeaway"), "takeaway", LIMITS["takeaway"]),
        "sections": [],
    }
    model = payload.get("model") or {}
    if not isinstance(model, dict):
        raise BriefError("model must be an object")
    brief["model"] = {
        "name": _opt_str(model.get("name"), "model.name", LIMITS["model.name"]),
        "notes": _opt_str(model.get("notes"), "model.notes", LIMITS["model.notes"]),
    }

    sections = payload.get("sections")
    if not isinstance(sections, list):
        raise BriefError("sections must be a list")
    by_id = {}
    for raw in sections:
        if not isinstance(raw, dict):
            raise BriefError("every section must be an object")
        sid = raw.get("id")
        if sid in by_id:
            raise BriefError(f"sections: duplicate id {sid!r}")
        by_id[sid] = raw
    missing = [s for s in SECTIONS if s not in by_id]
    if missing:
        raise BriefError(f"sections: missing {', '.join(missing)}")
    unknown = [s for s in by_id if s not in SECTIONS]
    if unknown:
        raise BriefError(f"sections: unknown {', '.join(map(str, unknown))}")

    total_claims = 0
    for sid in SECTIONS:
        raw = by_id[sid]
        claims_raw = raw.get("claims")
        if not isinstance(claims_raw, list):
            raise BriefError(f"sections.{sid}.claims must be a list")
        if len(claims_raw) > MAX_CLAIMS_PER_SECTION:
            claims_raw = claims_raw[:MAX_CLAIMS_PER_SECTION]
        claims = []
        for i, c in enumerate(claims_raw):
            path = f"sections.{sid}.claims[{i}]"
            if not isinstance(c, dict):
                raise BriefError(f"{path} must be an object")
            if total_claims >= MAX_CLAIMS:
                break
            title = _need_str(c.get("title"), f"{path}.title", LIMITS["claim.title"])
            refs_raw = c.get("refs")
            if refs_raw is None:
                refs_raw = []
            if not isinstance(refs_raw, list):
                raise BriefError(f"{path}.refs must be a list of observation ids")
            refs = []
            for r in refs_raw[:MAX_REFS]:
                if not isinstance(r, str) or not r.strip():
                    raise BriefError(f"{path}.refs: every ref must be a non-empty string")
                rid = _clamp(r, LIMITS["ref.id"])
                if rid not in refs:
                    refs.append(rid)
            certainty = c.get("certainty")
            if certainty is not None:
                if not isinstance(certainty, (int, float)) or isinstance(certainty, bool):
                    raise BriefError(f"{path}.certainty must be a number 0-1 or null")
                if not 0.0 <= float(certainty) <= 1.0:
                    raise BriefError(f"{path}.certainty must be 0-1 or null")
                certainty = round(float(certainty), 2)
            claims.append({
                "title": title,
                "detail": _opt_str(c.get("detail"), f"{path}.detail", LIMITS["claim.detail"]),
                "refs": refs,
                "certainty": certainty,
                "certainty_basis": _opt_str(
                    c.get("certainty_basis"), f"{path}.certainty_basis",
                    LIMITS["claim.certainty_basis"]),
            })
            total_claims += 1
        brief["sections"].append({
            "id": sid,
            "question": _need_str(raw.get("question"), f"sections.{sid}.question", 80),
            "gloss": _opt_str(raw.get("gloss"), f"sections.{sid}.gloss", LIMITS["section.gloss"]),
            "claims": claims,
        })
    return brief


def iter_refs(brief: dict):
    """Unique observation ids across every claim, in first-seen order."""
    seen: list[str] = []
    for section in brief.get("sections", []):
        for claim in section.get("claims", []):
            for ref in claim.get("refs", []):
                if ref not in seen:
                    seen.append(ref)
    return seen


def classify_refs(brief: dict, lookup, from_ms=None, to_ms=None) -> dict:
    """Classify every ref against the store.

    ``lookup(obs_id)`` returns the stored observation doc (or ``None``).
    A ref is ``in_window`` when its ``observed_at_ms`` sits inside the brief's
    window, ``outside_window`` when the observation exists but predates or
    postdates it, and ``missing`` when no such observation is stored at all —
    the "the model may have invented this id" case.
    """
    classes: dict[str, str] = {}
    for ref in iter_refs(brief)[:96]:
        doc = None
        try:
            doc = lookup(ref)
        except Exception:
            doc = None
        if not doc:
            classes[ref] = "missing"
            continue
        ts = doc.get("observed_at_ms") or doc.get("captured_at_ms") or 0
        if from_ms and to_ms and ts:
            classes[ref] = "in_window" if from_ms <= ts <= to_ms else "outside_window"
        else:
            classes[ref] = "in_window"
    return classes


def stats(brief: dict, ref_classes: dict | None = None) -> dict:
    """The reading header's numbers: claims, ref coverage, certainty."""
    claims = [c for s in brief.get("sections", []) for c in s.get("claims", [])]
    with_refs = [c for c in claims if c.get("refs")]
    certainties = [c["certainty"] for c in claims if c.get("certainty") is not None]
    ref_classes = ref_classes or {}
    return {
        "claims": len(claims),
        "with_refs": len(with_refs),
        "refs": len(iter_refs(brief)),
        "missing_refs": sum(1 for v in ref_classes.values() if v == "missing"),
        "outside_refs": sum(1 for v in ref_classes.values() if v == "outside_window"),
        "mean_certainty": round(sum(certainties) / len(certainties), 2) if certainties else None,
    }
