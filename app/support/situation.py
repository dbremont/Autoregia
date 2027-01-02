"""Autoregia — the Situation: a brief about the agent, read from its systems.

This is not a service dashboard. Every line is a claim about the *agent*:
what it noticed, what it wants, what it took on, what it did, how it is
attending, what it knows, what it is becoming — and where it departs from the
rules it wrote for itself.

Sources (all read-only):

    MAD     records + the Active Intent Set      (what noticed / what wants)
    AOOS    actions, blocks, sessions            (what took on / what did)
    GWOB    WOS + PKTS + PWTS                    (the world / how attending)
    AGS     the policy corpus + thresholds.json  (the standard it is judged by)
    ACSMS   skills and practice                  (what becoming)
    GIS     the general index                    (what knows)
    PKS     node overlay                         (what is building)

Nothing is estimated. A source that does not answer is reported as absent
("no reading"), and a tension is only asserted when the fact behind it was
actually read. This is the point of the brief: the old landing card asserted
an over-commitment and a sleep-floor breach that no system ever measured.

``compose(get)`` takes a callable ``get(path) -> dict | None`` so the composer
is pure and testable; ``compose_from_mounts(mounts)`` builds that getter over
the mounted sub-system Flask apps (in-process, no HTTP).
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))       # app/support
APP = os.path.dirname(HERE)                              # app
POLICY_DIR = os.path.join(APP, "module", "ags", "data")
THRESHOLDS_PATH = os.path.join(POLICY_DIR, "thresholds.json")

DEFAULT_THRESHOLDS = {
    "declared": {"capacity_hours_week": None, "sleep_floor_hours": None,
                 "inactivity_review_days": 2, "commitment_review_days": 7},
    "operational": {"world_stale_hours": 24, "attention_stale_days": 3,
                    "aging_action_days": 21},
}

POSTURES = ("settled", "stretched", "adrift")


# ── small helpers ───────────────────────────────────────────────────────────
def load_thresholds(path=THRESHOLDS_PATH):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        data = {}
    out = {k: dict(v) for k, v in DEFAULT_THRESHOLDS.items()}
    for band in out:
        out[band].update((data.get(band) or {}))
    return out


def _now():
    return datetime.now(timezone.utc)


def _ms(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _iso_to_dt(value):
    if not value:
        return None
    try:
        stamp = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)


def _age_words(seconds):
    if seconds is None:
        return None
    seconds = max(0, int(seconds))
    if seconds < 90:
        return "just now"
    minutes = seconds // 60
    if minutes < 90:
        return f"{minutes} min"
    hours = minutes // 60
    if hours < 36:
        return f"{hours} h"
    days = hours // 24
    return f"{days} days"


def _hours(minutes):
    try:
        return round(float(minutes) / 60)
    except (TypeError, ValueError):
        return None


def _count(n):
    return f"{int(n):,}"


DELIBERATIVE = "deliberative cycle"
ADAPTATION = "adaptation & improvement cycle"


def _section(key, label, source, href, text, detail=None, group=DELIBERATIVE,
             figure=None, metrics=None):
    return {"key": key, "label": label, "source": source, "href": href,
            "text": text, "detail": detail, "group": group, "figure": figure,
            "metrics": metrics or {}}


def _tension(kind, severity, claim, evidence, href, rule=None, chips=None):
    return {"kind": kind, "severity": severity, "claim": claim,
            "evidence": evidence, "href": href, "rule": rule,
            "chips": list(chips or [])}


# ── getter over the mounted sub-system apps ─────────────────────────────────
def compose_from_mounts(mounts):
    """Build ``get`` over ``{prefix: flask_app}`` — in-process, no sockets."""
    def get(path):
        prefix, _, rest = str(path).partition("/")
        sub = mounts.get(prefix)
        if sub is None:
            return None
        try:
            resp = sub.test_client().get("/" + rest)
            if resp.status_code != 200:
                return None
            return resp.get_json(silent=True)
        except Exception:
            # One sick organ must not blind the whole brief.
            return None
    return get


# ── the brief ───────────────────────────────────────────────────────────────
def compose(get, thresholds=None, now=None):
    """Compose the Situation from a ``get(path) -> dict | None`` reader."""
    now = now or _now()
    th = thresholds or load_thresholds()
    declared = th["declared"]
    operational = th["operational"]

    mad_stats = get("mad/api/dashboard/stats")
    intents = get("mad/api/intents/active-set")
    aoos_stats = get("aoos/api/dashboard/stats")
    actions = get("aoos/api/actions")
    sessions = get("aoos/api/sessions/totals")
    wos_stats = get("wos/api/dashboard/stats")
    # WOS's rollup returns 0/0 while it is rebuilding, which cannot be told
    # apart from an empty corpus. Treat that as "no reading" rather than
    # claiming the agent has observed nothing.
    if wos_stats is not None and not (wos_stats.get("observations")
                                      or wos_stats.get("latest_observed_ms")):
        wos_stats = None
    wos_marks = get("wos/api/highlights?limit=2")
    pkts_stats = get("pkts/api/dashboard/stats")
    pkts_sessions = get("pkts/api/sessions")
    pwts = get("pwts/api/analytics")
    acsms = get("acsms/api/dashboard/stats")
    gis = get("gis/api/dashboard/stats")
    pks = get("pks/api/nodes/overlay")

    # ── what the loop is doing ─────────────────────────────────────────────
    aux = (intents or {}).get("aux") or {}
    active_intents = int(aux.get("active") or 0)
    triage_intents = int(aux.get("triage") or 0)
    committed = [i for i in ((intents or {}).get("groups") or {}).get("active", [])
                 if str(i.get("status") or "").lower() == "committed"]
    committed_unlinked = [i for i in committed if not (i.get("actions") or [])]

    states = (aoos_stats or {}).get("by_scheduling_state") or {}
    in_progress = int(states.get("in-progress") or 0)
    done = int(states.get("done") or 0)
    blocked = int((aoos_stats or {}).get("blocked_actions") or 0)
    conflicts = int((aoos_stats or {}).get("conflicts") or 0)
    committed_hours = _hours((aoos_stats or {}).get("scheduled_minutes"))
    work_sessions = int((sessions or {}).get("count") or 0)
    session_minutes = _hours((sessions or {}).get("grand_minutes"))

    # ── the world and the instruments ──────────────────────────────────────
    world_age_s = None
    latest_ms = _ms((wos_stats or {}).get("latest_observed_ms"))
    if latest_ms:
        world_age_s = now.timestamp() - latest_ms / 1000.0
    marks = [m.get("title") for m in ((wos_marks or {}).get("items") or [])
             if m.get("title")]

    last_key_ms = None
    for s in (pkts_sessions or []):
        dt = _iso_to_dt(s.get("start"))
        if dt:
            last_key_ms = max(last_key_ms or 0, dt.timestamp() * 1000)
    attention_age_s = (now.timestamp() - last_key_ms / 1000.0) if last_key_ms else None

    gaps = (pwts or {}).get("idle_gaps") or []
    longest_gap_min = round(max([g.get("duration_ms") or 0 for g in gaps] or [0]) / 60000.0)
    longest_gap = (f"{longest_gap_min} min" if longest_gap_min < 90
                   else f"{round(longest_gap_min / 60)} h")

    # ── knowledge and capability ───────────────────────────────────────────
    never = [a for a in ((acsms or {}).get("attention") or [])
             if str(a.get("state") or "").startswith("never")]
    on_track = sum(int(d.get("on-track") or 0) for d in ((acsms or {}).get("domains") or []))

    # ── tensions: only what the read data supports ─────────────────────────
    tensions = []

    if active_intents == 0 and in_progress > 0:
        tensions.append(_tension(
            "no-intent", 3,
            "acting without a stated intent",
            f"{in_progress} actions in motion · 0 selected · {triage_intents} in triage",
            "/mad/", "MAD · Active Intent Set"))

    if committed_unlinked:
        tensions.append(_tension(
            "abandonment", 3,
            "a commitment has no action behind it",
            " · ".join((i.get("content") or "")[:48] for i in committed_unlinked[:2]),
            "/mad/", "AGS · Commitments"))

    if committed_hours and declared.get("capacity_hours_week") \
            and committed_hours > declared["capacity_hours_week"]:
        tensions.append(_tension(
            "capacity", 2,
            "committed past the capacity you declared",
            f"{committed_hours} h against a ceiling of "
            f"{declared['capacity_hours_week']} h · {in_progress} actions in motion",
            "/aoos/", "AGS · Commitments"))

    if blocked:
        tensions.append(_tension(
            "blocked", 2,
            "work is waiting on a dependency",
            f"{blocked} blocked"
            + (f" · {conflicts} conflicts" if conflicts else "")
            + " · aoos",
            "/aoos/"))

    if never:
        tensions.append(_tension(
            "neglect", 2,
            "what you said you would learn is not being practised",
            " · ".join(a.get("name") or "" for a in never[:3]),
            "/acsms/", "ACSMS · practice targets",
            chips=[a.get("name") or "" for a in never if a.get("name")]))

    if world_age_s is not None and world_age_s > operational["world_stale_hours"] * 3600:
        tensions.append(_tension(
            "stale-world", 2,
            "your picture of the world is out of date",
            f"newest observation {_age_words(world_age_s)} old · window "
            f"{operational['world_stale_hours']} h",
            "/wos/"))

    if attention_age_s is not None and attention_age_s > operational["attention_stale_days"] * 86400:
        tensions.append(_tension(
            "stale-attention", 2,
            "the instruments stopped recording",
            f"no workstation record for {_age_words(attention_age_s)} · window "
            f"{operational['attention_stale_days']} days",
            "/gwob/"))

    if actions:
        cutoff = now.timestamp() - operational["aging_action_days"] * 86400
        aging = [a for a in actions
                 if str(a.get("scheduling_state") or "") == "in-progress"
                 and (_iso_to_dt(a.get("updated_at")) or now).timestamp() < cutoff]
        if aging:
            tensions.append(_tension(
                "aging", 2,
                "work is outliving its intent",
                f"{len(aging)} actions in motion for over "
                f"{operational['aging_action_days']} days · aoos",
                "/aoos/"))

    # The order a person needs to hear them: absence of intent first, then
    # what was promised, then capacity and neglect, then the operational
    # blocks, then the instruments.
    rank = {"no-intent": 0, "abandonment": 1, "capacity": 2, "neglect": 3,
            "blocked": 4, "stale-attention": 5, "stale-world": 6, "aging": 7}
    tensions.sort(key=lambda t: (rank.get(t["kind"], 99), -t["severity"]))
    tensions = tensions[:3]

    posture = "settled"
    if any(t["severity"] >= 3 for t in tensions):
        posture = "adrift"
    elif tensions:
        posture = "stretched"

    # ── the reading, in the agent's own voice ──────────────────────────────
    state_parts = []
    if active_intents and in_progress:
        state_parts.append(f"{active_intents} intents are active across {in_progress} actions in motion")
    elif in_progress:
        state_parts.append(f"{in_progress} actions are in motion while nothing is selected as intent")
    elif active_intents:
        state_parts.append(f"{active_intents} intents are selected and none of them is in motion")
    else:
        state_parts.append("nothing is selected as intent")

    if blocked:
        state_parts.append(f"{blocked} of them blocked")

    drift_parts = []
    if committed_hours:
        drift_parts.append(f"{committed_hours} h are committed this week and no capacity ceiling is declared"
                           if not declared.get("capacity_hours_week") else
                           f"{committed_hours} h are committed against a declared ceiling of "
                           f"{declared['capacity_hours_week']} h")
    if never:
        drift_parts.append(f"{len(never)} skills you named have never been practised")
    if attention_age_s is not None and attention_age_s > operational["attention_stale_days"] * 86400:
        drift_parts.append(f"your workstation record ends {_age_words(attention_age_s)} ago")
    if world_age_s is not None and world_age_s > operational["world_stale_hours"] * 3600:
        drift_parts.append(f"your newest reading of the world is {_age_words(world_age_s)} old")

    if drift_parts:
        reading = f"{_cap('; '.join(state_parts))}. {_cap('; '.join(drift_parts))}."
    elif tensions:
        reading = f"{_cap('; '.join(state_parts))}. Nothing declared is currently breached."
    else:
        reading = (f"{_cap('; '.join(state_parts))}. "
                   "No declared rule is breached and every instrument is current.")

    # ── sections: one reading per faculty ──────────────────────────────────
    sections = []
    never_names = [a.get("name") or "" for a in never if a.get("name")]

    noticed_bits = []
    if wos_stats:
        noticed_bits.append(f"{_count(wos_stats.get('observations') or 0)} observations"
                            f" from {_count(wos_stats.get('sources_enabled') or 0)} sources")
        if world_age_s is not None:
            noticed_bits.append(f"newest {_age_words(world_age_s)} ago")
    sections.append(_section(
        "noticed", "what did you notice?",
        "GWOB", "/gwob/",
        " · ".join(noticed_bits) if noticed_bits else None,
        ("flagged: " + " · ".join(marks)) if marks else None,
        group=DELIBERATIVE,
        figure=(_count(wos_stats.get("observations")) if wos_stats else None),
        metrics={
            "observations": int(wos_stats.get("observations") or 0) if wos_stats else None,
            "sources": int(wos_stats.get("sources_enabled") or 0) if wos_stats else None,
            "newest_age_s": round(world_age_s) if world_age_s is not None else None,
        }))

    sections.append(_section(
        "want", "what do you want?",
        "MAD", "/mad/",
        (f"{active_intents} active ({_count(len(committed))} committed)"
         + (f" · top: {committed[0].get('content', '')[:70]}" if committed else ""))
        if active_intents else
        (f"0 selected · {triage_intents} in triage · "
         f"{_count((mad_stats or {}).get('total_records') or 0)} records held")
        if (intents is not None or mad_stats is not None) else None,
        group=DELIBERATIVE,
        figure=(str(active_intents) if (intents is not None) else None),
        metrics={
            "selected": active_intents if intents is not None else None,
            "triage": triage_intents if intents is not None else None,
            "held": int(mad_stats.get("total_records") or 0) if mad_stats else None,
        }))

    sections.append(_section(
        "took-on", "what did you take on?",
        "AOOS", "/aoos/",
        (f"{in_progress} in motion · {blocked} blocked · "
         f"{committed_hours if committed_hours is not None else 0} h committed this week")
        if aoos_stats else None,
        (f"{conflicts} conflicts" if conflicts else None),
        group=DELIBERATIVE,
        figure=(str(in_progress) if aoos_stats else None),
        metrics={
            "in_motion": in_progress if aoos_stats else None,
            "blocked": blocked if aoos_stats else None,
            "committed_hours": committed_hours if aoos_stats else None,
        }))

    sections.append(_section(
        "did", "what did you do?",
        "AOOS", "/aoos/",
        (f"{done} completed · {work_sessions} work sessions · "
         f"{session_minutes if session_minutes is not None else 0} h logged")
        if aoos_stats else None,
        (f"last session {_age_words(attention_age_s)} ago"
         if attention_age_s is not None else None),
        group=DELIBERATIVE,
        figure=(str(done) if aoos_stats else None),
        metrics={
            "completed": done if aoos_stats else None,
            "sessions": work_sessions if aoos_stats else None,
            "hours": session_minutes if aoos_stats else None,
            "last_session_age_s": (round(attention_age_s)
                                   if attention_age_s is not None else None),
        }))

    attention_bits = []
    if pkts_stats:
        attention_bits.append(f"{_count(pkts_stats.get('total_keystrokes') or 0)} keys"
                              f" · mean dwell {pkts_stats.get('mean_dwell_ms')} ms")
    if gaps:
        attention_bits.append(f"{len(gaps)} idle gaps · longest {longest_gap}")
    stale_attention = (attention_age_s is not None
                       and attention_age_s > operational["attention_stale_days"] * 86400)
    sections.append(_section(
        "attending", "how are you attending?",
        "GWOB", "/gwob/",
        " · ".join(attention_bits) if attention_bits else None,
        ("workstation record is stale" if stale_attention else None),
        group=DELIBERATIVE,
        figure=(_count(pkts_stats.get("total_keystrokes")) if pkts_stats else None),
        metrics={
            "keys": int(pkts_stats.get("total_keystrokes") or 0) if pkts_stats else None,
            "mean_dwell_ms": pkts_stats.get("mean_dwell_ms") if pkts_stats else None,
            "idle_gaps": len(gaps) if pwts is not None else None,
            "longest_gap": longest_gap if pwts is not None else None,
            "stale": stale_attention,
        }))

    sections.append(_section(
        "knowing", "what do you know?",
        "GIS · PKS", "/gis/",
        (f"{_count((gis or {}).get('active') or 0)} active of "
         f"{_count((gis or {}).get('total') or 0)} entries"
         f" · {_count((gis or {}).get('critical') or 0)} critical")
        if gis else None,
        (f"PKS overlay: {_count((pks or {}).get('count') or 0)} local "
         f"edit{'s' if int((pks or {}).get('count') or 0) != 1 else ''}"
         if pks else None),
        group=ADAPTATION,
        figure=(_count(gis.get("active")) if gis else None),
        metrics={
            "active": int(gis.get("active") or 0) if gis else None,
            "total": int(gis.get("total") or 0) if gis else None,
            "critical": int(gis.get("critical") or 0) if gis else None,
            "pks_edits": (int(pks.get("count") or 0)
                          if pks is not None else None),
        }))

    domain_rows = (acsms or {}).get("domains") or []
    total_domains = sum(int(d.get("total") or 0) for d in domain_rows)
    if total_domains == 0 and domain_rows:
        total_domains = len(domain_rows)
    sections.append(_section(
        "becoming", "what are you becoming?",
        "ACSMS", "/acsms/",
        (f"{on_track} domain{'s' if on_track != 1 else ''} on track · "
         f"{len(never)} skills never practised")
        if acsms else None,
        ("never practised: " + " · ".join(a.get("name") or "" for a in never[:3]))
        if never else None,
        group=ADAPTATION,
        figure=(str(len(never)) if never else None),
        metrics={
            "on_track": on_track if acsms else None,
            "domains": total_domains if acsms else None,
            "never": never_names if acsms else [],
        }))

    return {
        "as_of": now.astimezone().isoformat(),
        "posture": posture,
        "reading": reading,
        "sections": sections,
        "tensions": tensions,
        "sources": _sources(
            {
                "MAD": bool(mad_stats or intents),
                "AOOS": bool(aoos_stats),
                "GWOB": bool(wos_stats or pkts_stats or pwts),
                "ACSMS": bool(acsms),
                "GIS": bool(gis),
                "PKS": bool(pks),
            }),
    }


def _cap(text):
    return text[:1].upper() + text[1:]


def _sources(groups):
    names = [name for name, ok in groups.items() if ok]
    missing = [name for name, ok in groups.items() if not ok]
    return {"reporting": len(names), "of": len(groups), "names": names,
            "missing": missing}


def _stamp(as_of):
    try:
        dt = datetime.fromisoformat(as_of)
    except ValueError:
        return as_of
    return dt.strftime("%a %-d %b · %H:%M").lower()


def render_text(brief):
    """The same brief as plain text — what an agent can read without a browser."""
    lines = [f"the situation · {_stamp(brief['as_of'])} · {brief['posture']}", ""]
    lines.append(brief["reading"])
    lines.append("")
    for s in brief["sections"]:
        if s["text"]:
            lines.append(f"{s['label']:<26} {s['text']}  [{s['source']}]")
            if s.get("detail"):
                lines.append(f"{'':<26} {s['detail']}")
        else:
            lines.append(f"{s['label']:<26} no reading  [{s['source']}]")
    if brief["tensions"]:
        lines += ["", "what needs attention?"]
        for t in brief["tensions"]:
            rule = f"  — {t['rule']}" if t.get("rule") else ""
            lines.append(f"  · {t['claim']}{rule}")
            lines.append(f"    {t['evidence']}")
    lines.append("")
    lines.append(f"read from {', '.join(brief['sources']['names'])} · "
                 f"{brief['sources']['reporting']}/{brief['sources']['of']} reporting")
    return "\n".join(lines)
