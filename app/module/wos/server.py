"""World Observation System (WOS) — API Server.

A perception sub-system that collects what *other agents* say about the world
from free public feeds (Nitter/X, Hacker News, Lobsters, Reddit, Mastodon,
GDELT, arXiv, …) and persists each item in CouchDB (db ``wos``) as an
``observational`` event — the AGS `observational` event-type defined as
"a reading the agent actively takes".

Two document kinds live in the same store, discriminated by ``doc_type``:

* ``observation``  — one collected item (written by ``/api/ingest`` or poll)
* ``state``        — per-source poll cursor (last fetched/observed, last error)

The watched sources are plain poll specs (``source`` + ``query``) loaded at
startup from ``config/seed.json`` — topic assignment does **not** happen at
collection time; it belongs to the downstream processing pipeline.

The :mod:`wos.collector` daemon is a separate process that drives polling via
this HTTP API, so only the server process touches CouchDB.

Mounted under ``/wos/`` by the unified dispatcher (``app.py``).

Run:   python3 app.py                       (unified dispatcher, port 8080)
       python3 wos/collector.py            (poller daemon — second terminal)
Open:  http://localhost:8080/wos/
"""
import json
import logging
import os
import re
import sys
from datetime import datetime, timezone

from flask import Flask, jsonify, request, send_from_directory

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from support.storage import Store, StoreError

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wos import analytics, clustering
from wos import rollup
from wos.sources import SOURCE_META, SOURCE_REGISTRY
from wos.sources.base import now_ms, obs_id

app = Flask(__name__, static_folder="static")

# A scoped logger writing straight to stdout, so the collector's actions are
# visible in `docker logs autoregia`. It deliberately does not propagate: the
# root logger is configured by the CES tool with its own ``[CES]`` format
# (app/module/ate/tool/ces/server.py), and inheriting it would print WOS lines
# as if they came from CES.
log = logging.getLogger("wos")
if not log.handlers:
    _handler = logging.StreamHandler(sys.stdout)
    _handler.setFormatter(logging.Formatter("[WOS] %(levelname)s %(message)s"))
    log.addHandler(_handler)
    log.setLevel(logging.INFO)
    log.propagate = False


@app.after_request
def _no_cache_api(resp):
    # API responses carry no validators; without an explicit policy browsers
    # may heuristically cache GETs and serve stale JSON (e.g. empty analytics
    # from right after a reseed). Match the static-file policy: always
    # revalidate, never serve without checking.
    if "/api/" in request.path:
        resp.headers.setdefault("Cache-Control", "no-cache")
    return resp


_DATA_DIR = os.path.join(os.path.dirname(__file__), "data")
# Seed file — the *fixture* set of poll specs (spec/wos/policy.md). Resolution:
# WOS_SOURCES_FILE env override > the module's ``config/seed.json``. It is
# re-read on every ``_specs()`` call, then patched by the CouchDB override doc
# (``SPEC-OVERRIDES``) so the runtime configuration can be edited from the
# Settings view without touching the file. The file itself is never written.
SEED_PATH = os.environ.get("WOS_SOURCES_FILE") or os.path.join(
    os.path.dirname(__file__), "config", "seed.json")


def _load_seed() -> dict:
    try:
        with open(SEED_PATH, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, dict):
            data.setdefault("settings", {})
            data.setdefault("sources", [])
            return data
        return {"settings": {}, "sources": data}   # legacy bare list
    except (OSError, ValueError) as exc:
        print(f"[wos] warning: cannot read seed file {SEED_PATH}: {exc}")
        return {"settings": {}, "sources": []}


SEED = _load_seed()
# The seed's ``settings.nitter_instances`` is NOT exported into the environment:
# settings resolution happens in ``_effective_settings()`` (seed < env < db) and
# the resolved list is pushed into the adapter by ``_apply_settings()``. Copying
# it into ``WOS_NITTER_INSTANCES`` would make a seed default report itself as an
# env override.

with open(os.path.join(_DATA_DIR, "vader.json"), "r", encoding="utf-8") as _fh:
    VADER = json.load(_fh)
with open(os.path.join(_DATA_DIR, "stopwords-en.json"), "r", encoding="utf-8") as _fh:
    STOPWORDS = json.load(_fh)
store = Store("wos")
CLUSTERS_DOC_ID = "CLUSTERS-current"

# ── search: the DB-resident query layer ──────────────────────────────────────
# The design doc + Mango indexes below ARE the initializer documents of
# search: they are created idempotently at startup, and every /api/search
# query then executes inside CouchDB (views / Mango), never as a Python
# full-scan. See spec/wos/collection.md and spec/wos/automation.md.
_SEARCH_DDOC = "wos-search"
_SEARCH_VIEWS = {
    # newest-first reads: startkey=[<upper>], endkey=[<lower>], descending
    "by_time": ("function(doc){if(doc.doc_type!=='observation'||!doc.observed_at_ms)return;"
                "emit([doc.observed_at_ms],null);}"),
    "by_source": ("function(doc){if(doc.doc_type!=='observation'||!doc.source||!doc.observed_at_ms)return;"
                  "emit([doc.source,doc.observed_at_ms],null);}"),
    # token search: normalized words of title+body+author → [token, time]
    # doc-type reads (poll cursors, settings, rollups) without a corpus scan
    "by_type": ("function(doc){if(doc.doc_type)emit(doc.doc_type,null);}"),
    "token": ("function(doc){if(doc.doc_type!=='observation')return;"
              "var txt=((doc.title||'')+' '+(doc.body||'')+' '+(doc.author||'')).toLowerCase();"
              "var m=txt.match(/[a-z0-9_]{2,}/g);if(!m)return;"
              "for(var i=0;i<m.length;i++)emit([m[i],doc.observed_at_ms||0],null);}"),
}
_SEARCH_INDEXES = [
    {"name": "obs-time", "fields": ["doc_type", "observed_at_ms"]},
    {"name": "obs-source", "fields": ["doc_type", "source", "observed_at_ms"]},
]


def _ensure_search_layer() -> None:
    """Idempotently create the search ddoc + Mango indexes (the initializers)."""
    try:
        for name, map_fun in _SEARCH_VIEWS.items():
            store.ensure_view(_SEARCH_DDOC, name, map_fun)
        store.ensure_indexes(_SEARCH_INDEXES)
    except Exception as exc:  # pragma: no cover - CouchDB version quirks
        print(f"[wos] warning: could not ensure search layer: {exc}")


_ensure_search_layer()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _state_doc_id(source_id: str) -> str:
    return f"STATE-{source_id}"


def _specs() -> list[dict]:
    """The configured poll specs: the seed file, patched by the settings layer.

    Precedence is seed file < CouchDB overrides. Overrides live in a single
    ``SPEC-OVERRIDES`` doc (``specs``: id → patch, or ``{"deleted": true}``)
    rather than being written back into ``config/seed.json``: the file stays a
    fixture, the DB stays the runtime configuration, and a container rebuild
    does not resurrect a removed source.
    """
    seed = [s for s in _load_seed().get("sources", []) if s.get("source")]
    order = [s.get("id") for s in seed if s.get("id")]
    merged = {s["id"]: dict(s) for s in seed if s.get("id")}
    for sid, patch in _overrides().items():
        if patch.get("deleted"):
            merged.pop(sid, None)
            continue
        spec = merged.get(sid, {})
        spec.update({k: patch[k] for k in _SPEC_FIELDS if k in patch})
        spec["id"] = sid
        if spec.get("source"):
            merged[sid] = spec
            if sid not in order:
                order.append(sid)
    return [merged[sid] for sid in order if sid in merged]


def _spec(source_id: str) -> dict | None:
    for s in _specs():
        if s.get("id") == source_id:
            return s
    return None


# ── settings: the writable override layer ────────────────────────────────────
# Two singleton docs in the ``wos`` DB. ``SPEC-OVERRIDES`` patches poll specs;
# ``SETTINGS`` holds adapter settings (currently the Nitter instance list).
# Reads merge seed file < env < DB; writes touch the DB only.
_SPEC_FIELDS = ("source", "query", "interval_s", "enabled")
_OVERRIDES_ID = "SPEC-OVERRIDES"
_SETTINGS_ID = "SETTINGS"


def _overrides() -> dict:
    try:
        doc = store.get(_OVERRIDES_ID) or {}
    except StoreError:
        return {}
    specs = doc.get("specs")
    return specs if isinstance(specs, dict) else {}


def _save_overrides(specs: dict) -> None:
    doc = store.get(_OVERRIDES_ID) or {"id": _OVERRIDES_ID}
    doc["doc_type"] = "settings"
    doc["specs"] = specs
    store.put(doc)


def _seed_ids() -> set[str]:
    return {s.get("id") for s in _load_seed().get("sources", []) if s.get("id")}


def _effective_settings() -> tuple[dict, dict]:
    """Resolved adapter settings and the origin of each resolved key."""
    seed = _load_seed().get("settings") or {}
    out = {k: v for k, v in seed.items()}
    origin = {k: "seed" for k in out}

    env = os.environ.get("WOS_NITTER_INSTANCES")
    if env and env.strip():
        out["nitter_instances"] = [i.strip() for i in env.split(",") if i.strip()]
        origin["nitter_instances"] = "env"

    try:
        doc = store.get(_SETTINGS_ID) or {}
    except StoreError:
        doc = {}
    if isinstance(doc.get("nitter_instances"), list):
        cleaned = [str(i).strip() for i in doc["nitter_instances"] if str(i).strip()]
        if cleaned:
            out["nitter_instances"] = cleaned
            origin["nitter_instances"] = "db"
    return out, origin


def _apply_settings(settings: dict | None = None) -> dict:
    """Push the resolved settings into the adapters that cache them."""
    settings = settings if settings is not None else _effective_settings()[0]
    nitter = SOURCE_REGISTRY.get("nitter")
    if nitter is not None and hasattr(nitter, "set_instances"):
        nitter.set_instances(settings.get("nitter_instances"))
    return settings


_apply_settings()


def _write_observations(docs: list[dict], source_id: str = "") -> tuple[int, int]:
    """Persist observation docs; an item already stored is rejected, not merged.

    The document id is ``obs_id(source, native_id)`` — a stable hash — so the
    same tweet, story or feed entry can only ever occupy one document. When the
    id is already present the incoming copy is **dropped** and the rejection is
    logged to stdout (one line per item, so ``docker logs`` shows the decision).
    Nothing is rewritten: the first copy wins, which keeps ingest idempotent
    and auditable.

    Returns ``(newly_written, rejected_as_duplicate)``.
    """
    written = rejected = 0
    fresh: list[dict] = []
    for d in docs:
        doc_id = d.get("id") or obs_id(d["source"], d["native_id"])
        existing = store.get(doc_id)
        if existing:
            log.info(
                "DUP %s %s native=%s already stored %s — rejected",
                source_id or d.get("source") or "?",
                doc_id,
                d.get("native_id") or "?",
                _epoch_iso(existing.get("captured_at_ms") or existing.get("observed_at_ms")),
            )
            rejected += 1
            continue
        d = dict(d)
        d["id"] = doc_id
        d["doc_type"] = "observation"
        d["event_type"] = "observational"
        store.put(d)
        fresh.append(d)
        written += 1
    if fresh:
        # The corpus is only aggregated once per document, here, on the way in.
        try:
            rollup.apply_docs(fresh, VADER, store)
        except Exception as exc:      # a rollup miss must not lose the write
            log.warning("rollup update failed for %d docs: %s", len(fresh), exc)
    return written, rejected


def _epoch_iso(ms) -> str:
    try:
        return datetime.fromtimestamp(int(ms) / 1000, timezone.utc) \
            .isoformat(timespec="seconds").replace("+00:00", "Z")
    except (TypeError, ValueError, OSError):
        return "unknown time"


# ── health & catalogue ───────────────────────────────────────────────────────
@app.route("/api/health")
def health():
    try:
        return jsonify({
            "ok": True,
            "db": store.db_name,
            "docs": store.count(),
            "sources": [s["name"] for s in SOURCE_META],
        })
    except StoreError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 503


@app.route("/api/source-types")
def source_types():
    """The available source *kinds* (adapters) and their default intervals."""
    return jsonify(SOURCE_META)


# ── sources: poll specs, patched by the settings layer ───────────────────────
def _origin_map() -> dict[str, str]:
    ov = _overrides()
    return {sid: ("db" if sid in ov else "seed") for sid in ov
            if not ov[sid].get("deleted")}


# ── source audit: what changed in the spec layer, and when ───────────────────
# Specs are edited from Settings (add / retime / pause / remove) and from the
# seed file. A change that leaves no trace is indistinguishable from a bug —
# "why did policytensor stop?" must have an answer — so every mutation appends
# to an append-only document, logs one line to stdout (visible in
# ``docker logs autoregia``) and is readable at GET /api/sources/audit, which
# the Self Monitoring view renders.
_AUDIT_ID = "SOURCE-AUDIT"
_AUDIT_MAX = 500


def _audit(action: str, spec_id: str, summary: str = "", **fields) -> None:
    entry = {"at_ms": now_ms(), "at": now_iso(), "action": action, "id": spec_id}
    if summary:
        entry["summary"] = summary
    entry.update({k: v for k, v in fields.items() if v is not None})
    log.info("SOURCE %s %s%s", action, spec_id,
             (" — " + summary) if summary else "")
    try:
        doc = store.get(_AUDIT_ID) or {"id": _AUDIT_ID, "doc_type": "audit"}
        entries = doc.get("entries")
        if not isinstance(entries, list):
            entries = []
        entries.append(entry)
        doc["entries"] = entries[-_AUDIT_MAX:]
        store.put(doc)
    except StoreError as exc:          # never fail the request over the trail
        log.warning("SOURCE audit write failed for %s: %s", spec_id, exc)


@app.route("/api/sources/audit", methods=["GET"])
def get_source_audit():
    """Every spec mutation, newest first. ``limit`` defaults to 50."""
    try:
        doc = store.get(_AUDIT_ID) or {}
    except StoreError:
        doc = {}
    entries = list(doc.get("entries") or [])
    try:
        limit = max(1, min(_AUDIT_MAX, int(request.args.get("limit", 50))))
    except (TypeError, ValueError):
        limit = 50
    entries.reverse()
    return jsonify({"entries": entries[:limit], "total": len(entries)})


@app.route("/api/sources", methods=["GET"])
def get_sources():
    origins = _origin_map()
    specs = _specs()
    for s in specs:
        s["origin"] = origins.get(s.get("id"), "seed")
    if request.args.get("enabled") in ("1", "true", "True"):
        specs = [s for s in specs if s.get("enabled", True)]
    specs.sort(key=lambda s: (s.get("source", ""), s.get("id", "")))
    return jsonify(specs)


def _slug(text: str) -> str:
    text = re.sub(r"^[a-z][a-z0-9+.-]*://", "", text.strip(), flags=re.I)
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:32] or "spec"


def _next_id(stem: str, taken: set[str]) -> str:
    sid, n = stem, 2
    while sid in taken:
        sid = f"{stem}-{n}"
        n += 1
    return sid


def _clean_interval(value):
    """Validate an interval: ``0`` means "adapter default"."""
    if value is None:
        return None, None
    try:
        n = int(value)
    except (TypeError, ValueError):
        return None, "interval_s must be an integer"
    if n < 0:
        return None, "interval_s must be >= 0"
    return n, None


@app.route("/api/sources", methods=["POST"])
def create_source():
    body = request.get_json(silent=True) or {}
    source = str(body.get("source") or "").strip()
    query = str(body.get("query") or "").strip()
    if source not in SOURCE_REGISTRY:
        return jsonify({"error": f"unknown source type '{source}'",
                        "types": [m["name"] for m in SOURCE_META]}), 400
    if not query:
        return jsonify({"error": "query is required"}), 400
    interval, err = _clean_interval(body.get("interval_s"))
    if err:
        return jsonify({"error": err}), 400

    specs = _specs()
    taken = {s.get("id") for s in specs}
    for s in specs:
        if s.get("source") == source and s.get("query") == query:
            return jsonify({"error": f"'{source}' already polls '{query}'",
                            "id": s.get("id")}), 409
    sid = str(body.get("id") or "").strip() or _next_id(f"{source}-{_slug(query)}", taken)
    if sid in taken:
        return jsonify({"error": f"source '{sid}' already exists"}), 409

    overrides = _overrides()
    patch = {"source": source, "query": query, "enabled": bool(body.get("enabled", True))}
    if interval is not None:
        patch["interval_s"] = interval
    overrides[sid] = patch
    _save_overrides(overrides)
    _audit("created", sid, f"{source} {query}", source=source, query=query,
           interval_s=interval, enabled=patch["enabled"])
    return jsonify((_spec(sid) or {"id": sid}) | {"origin": "db"}), 201


@app.route("/api/sources/<source_id>", methods=["PATCH"])
def patch_source(source_id):
    spec = _spec(source_id)
    if not spec:
        return jsonify({"error": "source not found", "id": source_id}), 404
    body = request.get_json(silent=True) or {}
    patch = {}
    if "source" in body:
        source = str(body["source"] or "").strip()
        if source not in SOURCE_REGISTRY:
            return jsonify({"error": f"unknown source type '{source}'"}), 400
        patch["source"] = source
    if "query" in body:
        query = str(body["query"] or "").strip()
        if not query:
            return jsonify({"error": "query must not be empty"}), 400
        patch["query"] = query
    if "interval_s" in body:
        interval, err = _clean_interval(body["interval_s"])
        if err:
            return jsonify({"error": err}), 400
        patch["interval_s"] = interval
    if "enabled" in body:
        patch["enabled"] = bool(body["enabled"])
    if not patch:
        return jsonify({"error": "nothing to patch"}), 400

    before = {k: spec.get(k) for k in patch}
    overrides = _overrides()
    entry = dict(overrides.get(source_id) or {})
    entry.pop("deleted", None)
    entry.update(patch)
    overrides[source_id] = entry
    _save_overrides(overrides)
    action = "updated"
    if "enabled" in patch:
        action = "enabled" if patch["enabled"] else "disabled"
    diff = ", ".join(f"{k}: {before[k]!r} → {patch[k]!r}"
                     for k in patch if before[k] != patch[k]) or "no change"
    _audit(action, source_id, diff, changes=patch, before=before,
           source=spec.get("source"), query=spec.get("query"))
    return jsonify((_spec(source_id) or {"id": source_id}) | {"origin": "db"})


@app.route("/api/sources/<source_id>", methods=["DELETE"])
def delete_source(source_id):
    if not _spec(source_id):
        return jsonify({"error": "source not found", "id": source_id}), 404
    spec = _spec(source_id) or {}
    overrides = _overrides()
    tombstoned = source_id in _seed_ids()
    if tombstoned:
        # Tombstone: the seed would otherwise come back on the next read.
        overrides[source_id] = {"deleted": True}
    else:
        overrides.pop(source_id, None)
    _save_overrides(overrides)
    _audit("removed", source_id,
           f"{spec.get('source')} {spec.get('query')}"
           + (" (seed spec tombstoned)" if tombstoned else ""),
           source=spec.get("source"), query=spec.get("query"),
           tombstoned=tombstoned)
    return "", 204


@app.route("/api/sources/<source_id>/poll", methods=["POST"])
def poll_source(source_id):
    """Poll one spec now, bypassing its interval gate."""
    spec = _spec(source_id)
    if not spec:
        return jsonify({"error": "source not found", "id": source_id}), 404
    state_id = _state_doc_id(source_id)
    state = store.get(state_id)
    if state:
        state["last_fetched_ms"] = 0
        store.put(state)
    return jsonify(poll_one(spec))


# ── settings: adapter configuration ──────────────────────────────────────────
@app.route("/api/settings", methods=["GET"])
def get_settings():
    settings, origin = _effective_settings()
    return jsonify({
        "nitter_instances": settings.get("nitter_instances", []),
        "origin": origin,
        "source_types": SOURCE_META,
    })


@app.route("/api/settings", methods=["PATCH"])
def patch_settings():
    """Replace the adapter instance list. Only ``nitter_instances`` is writable.

    Instances may be bare hosts (``nitter.net`` — https assumed) or carry an
    explicit scheme for a self-hosted instance on loopback.
    """
    body = request.get_json(silent=True) or {}
    raw = body.get("nitter_instances")
    if not isinstance(raw, list):
        return jsonify({"error": "nitter_instances must be a list"}), 400
    cleaned = []
    for item in raw:
        inst = str(item).strip().rstrip("/")
        if not inst:
            continue
        if not re.match(r"^(https?://)?[a-z0-9.\-]+(:\d+)?(/\S*)?$", inst, re.I):
            return jsonify({"error": f"invalid instance: '{inst}'"}), 400
        cleaned.append(inst)
    if not cleaned:
        return jsonify({"error": "nitter_instances must not be empty"}), 400

    doc = store.get(_SETTINGS_ID) or {"id": _SETTINGS_ID}
    doc["doc_type"] = "settings"
    doc["nitter_instances"] = cleaned
    store.put(doc)
    _apply_settings()
    settings, origin = _effective_settings()
    return jsonify({"nitter_instances": settings.get("nitter_instances", []),
                    "origin": origin})


@app.route("/api/sources/status", methods=["GET"])
def sources_status():
    """Per-spec status: poll cursors + health, and observation counts per
    adapter type.

    One pass over the store joins the seed specs with their ``state`` cursor
    docs; per-spec observation counts are not derivable (docs carry only the
    adapter name), so counts are reported per type in ``per_type``. Health
    derives from the cursor alone:

    * ``failing``  — the last poll errored (``last_error``/``error_count``)
    * ``pending``  — never fetched (no cursor yet)
    * ``degraded`` — fetched, but the last fetch is older than 24h
    * ``healthy``  — otherwise
    """
    # Activity histogram window: 24 h → hourly buckets, otherwise daily.
    try:
        act_hours = int(request.args.get("hours") or 24)
    except ValueError:
        act_hours = 24
    act_hours = max(1, min(act_hours, 24 * 90))
    act_nb = 24 if act_hours <= 24 else min(30, max(1, round(act_hours / 24)))
    act_step = int(act_hours * 3_600_000 / act_nb)
    now0 = now_ms()
    act_start = now0 - act_hours * 3_600_000
    act_prev_start = act_start - act_hours * 3_600_000
    act: dict[str, list[int]] = {}
    act_total = 0
    act_prev_total = 0

    specs = _specs()
    rollup.ensure(store, VADER)
    totals = store.get(rollup.ALL_ID) or {}
    counts = dict(totals.get("by_source") or {})
    total_obs = totals.get("n", 0)

    # Two windows of buckets: the one on screen and the one before it, which
    # is what the "vs previous" figure compares against.
    win = rollup.load_window(store, act_hours * 2, now0)
    counts_24h: dict[str, int] = {}
    total_obs_24h = 0
    for b in win.get("buckets") or []:
        key = b.get("key") or ""
        try:
            ms = int(datetime.strptime(
                key, "%Y-%m-%dT%H" if len(key) == 13 else "%Y-%m-%d"
            ).replace(tzinfo=timezone.utc).timestamp() * 1000)
        except (ValueError, TypeError):
            continue
        by_src = b.get("by_source") or {}
        n = b.get("n", 0)
        if ms >= act_start:
            idx = min(act_nb - 1, max(0, int((ms - act_start) // act_step)))
            for src, c in by_src.items():
                act.setdefault(src, [0] * act_nb)[idx] += c
            act_total += n
            if ms >= now0 - 24 * 3_600_000:
                for src, c in by_src.items():
                    counts_24h[src] = counts_24h.get(src, 0) + c
                total_obs_24h += n
        elif ms >= act_prev_start:
            act_prev_total += n

    rows = store.query_view(_SEARCH_DDOC, "by_type", startkey="state",
                            endkey="state", include_docs=True)
    states: dict[str, dict] = {}
    for r in rows:
        doc = r.get("doc") or {}
        if doc.get("source_id"):
            states[doc["source_id"]] = doc

    now = now_ms()
    stale_ms = 24 * 3_600_000
    default_intervals = {m.get("name"): m.get("default_interval_s") or 0 for m in SOURCE_META}
    tallies = {"healthy": 0, "degraded": 0, "failing": 0, "pending": 0}
    out = []
    for s in specs:
        st = states.get(s.get("id", "")) or {}
        errored = bool(st.get("last_error")) or (st.get("error_count") or 0) > 0
        last_fetched = st.get("last_fetched_ms") or 0
        if errored:
            health = "failing"
        elif not last_fetched:
            health = "pending"
        elif now - last_fetched > stale_ms:
            health = "degraded"
        else:
            health = "healthy"
        tallies[health] += 1
        interval_eff = int(s.get("interval_s") or default_intervals.get(s.get("source"), 0) or 0)
        out.append({
            "id": s.get("id"),
            "source": s.get("source"),
            "query": s.get("query"),
            "enabled": s.get("enabled", True),
            "interval_s": s.get("interval_s", 0),
            "interval_effective_s": interval_eff,
            "next_due_ms": (last_fetched + interval_eff * 1000) if (last_fetched and interval_eff) else None,
            "last_fetched_ms": last_fetched or None,
            "last_observed_ms": st.get("last_observed_ms"),
            "last_error": st.get("last_error"),
            "error_count": st.get("error_count", 0),
            "health": health,
        })

    per_type = [
        {"type": t,
         "specs": sum(1 for s in specs if s.get("source") == t),
         "observations": counts.get(t, 0),
         "observations_24h": counts_24h.get(t, 0)}
        for t in sorted({s.get("source", "?") for s in specs})
    ]
    return jsonify({
        "generated_at": now_iso(),
        "totals": {"specs": len(specs),
                   "enabled": sum(1 for s in specs if s.get("enabled", True)),
                   "observations": total_obs,
                   "observations_24h": total_obs_24h,
                   **tallies},
        "per_type": per_type,
        "activity": {
            "hours": act_hours,
            "step_ms": act_step,
            "start_ms": act_start,
            "buckets": [act_start + i * act_step for i in range(act_nb)],
            "series": [{"type": t, "data": act[t]} for t in sorted(act)],
            "total": act_total,
            "previous_total": act_prev_total,
        },
        "sources": out,
    })


# ── observations: read ───────────────────────────────────────────────────────
@app.route("/api/observations", methods=["GET"])
def get_observations():
    source = request.args.get("source")
    cluster = request.args.get("cluster")
    since_ms = request.args.get("since_ms")
    q = request.args.get("q", "").lower().strip()
    try:
        limit = min(int(request.args.get("limit") or 200), 1000)
    except ValueError:
        limit = 200

    docs = [d for d in store.all() if d.get("doc_type") == "observation"]
    if source:
        docs = [d for d in docs if d.get("source") == source]
    if cluster:
        cmap = _clusters_doc().get("assignments", {})
        docs = [d for d in docs
                if (cmap.get(d.get("id"), {}).get("cluster_id") == cluster)]
    if since_ms:
        try:
            cut = int(since_ms)
            docs = [d for d in docs if (d.get("observed_at_ms") or 0) >= cut]
        except ValueError:
            pass
    if q:
        docs = [d for d in docs
                if q in (d.get("title", "") + d.get("body", "")
                         + d.get("author", "")).lower()]
    docs.sort(key=lambda d: d.get("observed_at_ms") or 0, reverse=True)
    return jsonify(docs[:limit])


# ── search: queries execute inside CouchDB (views + Mango) ───────────────────
def _tokenize(q: str) -> list[str]:
    """Match the ddoc ``token`` view: lowercase words, length ≥ 2."""
    return re.findall(r"[a-z0-9_]{2,}", (q or "").lower())


def _search_structured(source, since_ms, sort) -> list[dict]:
    """Windowed newest-first docs straight from the ddoc views (no q).

    Fetches the bounded window (≤1000) so sort/offset/paging compose
    uniformly; CouchDB serves this from the view in one round-trip.
    """
    since = since_ms or 0
    if source:
        rows = store.query_view(_SEARCH_DDOC, "by_source", include_docs=True,
                                startkey=[source, {}], endkey=[source, since],
                                descending=True, limit=1000)
    else:
        rows = store.query_view(_SEARCH_DDOC, "by_time", include_docs=True,
                                startkey=[{}], endkey=[since],
                                descending=True, limit=1000)
    docs = [r["doc"] for r in rows if r.get("doc")]
    if sort == "score":
        docs.sort(key=lambda d: (d.get("score") or 0,
                                 d.get("observed_at_ms") or 0), reverse=True)
    return docs


def _search_q(q, source, since_ms, sort) -> list[dict]:
    """Token search: prefix ranges per token, AND-composed, ranked."""
    tokens = _tokenize(q)
    if not tokens:
        return []
    scores: dict[str, int] = {}
    latest: dict[str, int] = {}
    for tok in tokens:
        rows = store.query_view(_SEARCH_DDOC, "token",
                                startkey=[tok], endkey=[tok + "\uffff"],
                                limit=2000)
        for r in rows:
            obs_ms = r["key"][1] or 0
            if since_ms and obs_ms < since_ms:
                continue
            oid = r["id"]
            scores[oid] = scores.get(oid, 0) + 1
            if obs_ms > latest.get(oid, 0):
                latest[oid] = obs_ms
    # AND semantics: a doc must match every token (prefix-wise).
    cand = [oid for oid, s in scores.items() if s == len(tokens)]
    if not cand:
        return []
    cand.sort(key=lambda oid: (scores[oid], latest.get(oid, 0)), reverse=True)
    selector: dict = {"_id": {"$in": cand[:1000]}}
    if source:
        selector["source"] = source
    if since_ms:
        selector["observed_at_ms"] = {"$gte": since_ms}
    docs = store.find(selector, limit=1000)
    if sort == "score":
        docs.sort(key=lambda d: (d.get("score") or 0,
                                 d.get("observed_at_ms") or 0), reverse=True)
    else:
        docs = sorted(docs,
                      key=lambda d: (scores.get(d["id"], 0),
                                     d.get("observed_at_ms") or 0),
                      reverse=True)
    return docs


def _query_docs(q, source, since, sort, cluster) -> list[dict]:
    """The bounded window a search runs over, before paging.

    Shared by the page itself and by the facet counts: a chip must be able
    to say how many observations it *would* show, which means counting the
    same window with the source filter lifted.
    """
    if _tokenize(q):
        docs = _search_q(q, source, since, sort)
    else:
        docs = _search_structured(source, since, sort)
        if q:  # no usable tokens → legacy substring over the fetched window
            docs = [d for d in docs
                    if q in (d.get("title", "") + d.get("body", "")
                             + d.get("author", "")).lower()]
    if cluster:
        cmap = _clusters_doc().get("assignments", {})
        docs = [d for d in docs
                if cmap.get(d.get("id"), {}).get("cluster_id") == cluster]
    return docs


@app.route("/api/search", methods=["GET"])
def api_search():
    """Search observations directly in CouchDB, paginated.

    Structured filters (source/since_ms) run as ddoc-view ranges; ``q``
    runs as token prefix lookups composed with Mango. Response envelope:
    ``{"items": [...], "has_more": bool, "offset": int, "page": int,
    "total": int}`` — ``total`` is the size of the bounded query window, not
    a full-corpus count. ``q`` terms shorter than 2 chars (or non-latin)
    fall back to a window-local substring filter, matching legacy behavior.

    ``facets=1`` adds ``facets.source``: observation counts per source over
    the same window *without* the source filter, so a source chip can carry
    the number of items clicking it would show.
    """
    source = request.args.get("source")
    cluster = request.args.get("cluster")
    since_ms = request.args.get("since_ms")
    sort = request.args.get("sort", "recent")
    q = request.args.get("q", "").lower().strip()
    try:
        limit = min(int(request.args.get("limit") or 200), 1000)
    except ValueError:
        limit = 200
    try:
        offset = max(int(request.args.get("offset") or 0), 0)
    except ValueError:
        offset = 0
    since = None
    if since_ms:
        try:
            since = int(since_ms)
        except ValueError:
            since = None

    docs = _query_docs(q, source, since, sort, cluster)

    facets = None
    if request.args.get("facets"):
        base = docs if not source else _query_docs(q, None, since, sort, cluster)
        counts: dict[str, int] = {}
        for d in base:
            src = d.get("source")
            if src:
                counts[src] = counts.get(src, 0) + 1
        facets = {"source": counts}

    items = docs[offset:offset + limit]
    payload = {
        "items": items,
        "has_more": (offset + len(items)) < len(docs),
        "offset": offset,
        "page": (offset // limit) + 1 if limit else 1,
        "total": len(docs),
    }
    if facets is not None:
        payload["facets"] = facets
    return jsonify(payload)


# ── observations: write (collector -> store) ─────────────────────────────────
@app.route("/api/ingest", methods=["POST"])
def ingest():
    data = request.get_json(silent=True) or {}
    observations = data.get("observations")
    if not isinstance(observations, list):
        return jsonify({"error": "body must contain an observations[] array"}), 400
    written, rejected = _write_observations(observations)
    return jsonify({"written": written, "rejected": rejected,
                    "total": len(observations)}), 202


# ── poll cursors ─────────────────────────────────────────────────────────────
@app.route("/api/state", methods=["GET"])
def get_state():
    """Poll cursors. One document, one read — this is the collector's hot path.

    ``/api/state?source_id=X`` used to scan the whole corpus (11.5 s at 6k
    documents) to return one small doc that has a deterministic id; the
    collector calls it once per spec per sweep, so that scan was what made a
    sweep take half an hour.
    """
    source_id = request.args.get("source_id")
    if source_id:
        doc = store.get(_state_doc_id(source_id))
        return jsonify([doc] if doc else [])
    rows = store.query_view(_SEARCH_DDOC, "by_type", startkey="state",
                            endkey="state", include_docs=True)
    return jsonify([r["doc"] for r in rows if r.get("doc")])


@app.route("/api/state", methods=["POST"])
def upsert_state():
    data = request.get_json(silent=True) or {}
    source_id = data.get("source_id")
    if not source_id:
        return jsonify({"error": "source_id required"}), 400
    doc_id = _state_doc_id(source_id)
    doc = store.get(doc_id) or {
        "id": doc_id, "doc_type": "state", "source_id": source_id,
    }
    for key in ("last_fetched_ms", "last_observed_ms", "last_error",
                "error_count", "fetched_count"):
        if key in data:
            doc[key] = data[key]
    store.put(doc)
    return jsonify(store.get(doc_id)), 202


# ── on-demand / daemon-driven poll ───────────────────────────────────────────
def poll_one(spec: dict) -> dict:
    """Poll a single configured source spec now; write observations + update
    its state cursor.

    Honours the per-spec interval (returns ``skipped`` when not yet due) so a
    daemon can simply call this for every enabled spec each sweep.
    """
    source_id = spec.get("id") or ""
    src = SOURCE_REGISTRY.get(spec.get("source") or "")
    if src is None:
        return {"id": source_id, "error": f"unknown source '{spec.get('source')}'"}

    interval = int(spec.get("interval_s") or 0) or src.default_interval_s
    state_id = _state_doc_id(source_id)
    state = store.get(state_id) or {
        "id": state_id, "doc_type": "state", "source_id": source_id,
    }
    cur_ms = now_ms()
    last_fetched = state.get("last_fetched_ms") or 0
    if cur_ms - last_fetched < interval * 1000:
        return {"id": source_id, "source": spec.get("source"),
                "skipped": "not due",
                "next_in_s": max(0, interval - (cur_ms - last_fetched) // 1000)}

    since_ms = state.get("last_observed_ms") or None
    try:
        observations = src.poll(spec.get("query") or "", since_ms)
    except Exception as exc:  # transport / parse error → record + back off
        state["last_fetched_ms"] = cur_ms
        state["last_error"] = str(exc)
        state["error_count"] = (state.get("error_count") or 0) + 1
        store.put(state)
        return {"id": source_id, "source": spec.get("source"),
                "error": str(exc)}

    docs = [ob.to_doc() for ob in observations]
    written, rejected = _write_observations(docs, source_id)
    if rejected:
        log.info("POLL %s fetched=%d written=%d rejected=%d",
                 source_id, len(docs), written, rejected)

    max_obs = state.get("last_observed_ms") or 0
    for d in docs:
        if (d.get("observed_at_ms") or 0) > max_obs:
            max_obs = d["observed_at_ms"]
    state["last_fetched_ms"] = cur_ms
    state["last_error"] = None
    state["error_count"] = 0
    state["fetched_count"] = (state.get("fetched_count") or 0) + 1
    if max_obs:
        state["last_observed_ms"] = max_obs
    store.put(state)
    return {"id": source_id, "source": spec.get("source"),
            "fetched": len(docs), "written": written, "rejected": rejected}


@app.route("/api/poll", methods=["POST"])
def poll():
    """Poll a single configured source spec. Body: ``{"id": "...", "force":
    false}``.

    ``force`` bypasses the interval gate by zeroing the cursor's
    ``last_fetched_ms`` for this one call.
    """
    data = request.get_json(silent=True) or {}
    source_id = data.get("id")
    spec = _spec(source_id) if source_id else None
    if not spec:
        return jsonify({"error": "source not found", "id": source_id}), 404
    if data.get("force"):
        state_id = _state_doc_id(source_id)
        state = store.get(state_id)
        if state:
            state["last_fetched_ms"] = 0
            store.put(state)
    return jsonify(poll_one(spec))


# ── clusters: batch semantic clustering ───────────────────────────────────────
def _clusters_doc() -> dict:
    return store.get(CLUSTERS_DOC_ID) or {
        "id": CLUSTERS_DOC_ID, "doc_type": "clusters",
        "assignments": {}, "meta": {"backend": "none", "k": 0, "updated_at_ms": 0},
    }


@app.route("/api/clusters", methods=["GET"])
def get_clusters():
    cd = _clusters_doc()
    return jsonify({"meta": cd.get("meta", {}),
                    "k": len({a.get("cluster_id") for a in cd.get("assignments", {}).values()}),
                    "assignments": cd.get("assignments", {}),
                    "centroids": cd.get("centroids", {}),
                    "projection": cd.get("projection", {})})


@app.route("/api/cluster", methods=["POST"])
def recompute_clusters():
    """Recompute semantic clusters over the whole corpus (batch; may take a few
    seconds the first time while the embedding model downloads)."""
    k = request.get_json(silent=True) or {}
    obs = [d for d in store.all() if d.get("doc_type") == "observation"]
    result = clustering.compute_clusters(obs, k=k.get("k"))
    doc = {
        "id": CLUSTERS_DOC_ID, "doc_type": "clusters",
        "assignments": result["assignments"], "meta": result["meta"],
        "centroids": result.get("centroids", {}),
        "projection": result.get("projection", {}),
        # the four analytics sections are derived here, where the documents
        # are already in hand, so /api/analytics never reads them
        "cluster_agg": analytics.cluster_agg(obs, result["assignments"]),
    }
    store.put(doc)
    return jsonify({"ok": True, **result["meta"],
                    "assigned": len(result["assignments"])}), 202


# ── analytics: the sense-making blob ─────────────────────────────────────────
# One blob per (window, rollup revision): the dashboard asks for the same
# window several times per navigation (filters, resize, chart re-init).
_ANALYTICS_CACHE: dict = {}


_ANALYTICS_TTL_MS = 30_000


def _analytics_blob(hours: float) -> dict:
    """Cached per window for 30 s, or until the rollup revision moves.

    A sweep writes every few seconds, so keying on the revision alone would
    rebuild the blob on every request during a poll burst; a short TTL keeps
    the endpoint smooth and the figures at most half a minute old — which the
    ``coverage`` block states explicitly.
    """
    now = now_ms()
    cached = _ANALYTICS_CACHE.get(hours)
    if cached and cached.get("rev") == rollup.revision(store) \
            and now - cached.get("at", 0) < _ANALYTICS_TTL_MS:
        return cached["blob"]
    if cached and now - cached.get("at", 0) < _ANALYTICS_TTL_MS:
        return cached["blob"]
    win = rollup.load_window(store, hours)
    blob = analytics.compute_from_rollup(win, _clusters_doc().get("cluster_agg"), now)
    _ANALYTICS_CACHE[hours] = {"blob": blob, "rev": rollup.revision(store), "at": now}
    return blob


@app.route("/api/analytics", methods=["GET"])
def get_analytics():
    """The analytics blob, assembled from pre-aggregated buckets.

    Documents are folded into ``ROLL-*`` buckets at write time (see
    ``rollup.py``), so this endpoint reads the buckets in the window — two
    range reads — instead of scanning and tokenising the corpus. The first
    call after a schema bump builds the buckets once and logs it.
    """
    try:
        window_h = float(request.args.get("hours", "0"))
    except ValueError:
        window_h = 0
    rollup.ensure(store, VADER)
    return jsonify(_analytics_blob(window_h))


@app.route("/api/lexicon", methods=["GET"])
def get_lexicon():
    """Stopwords + VADER lexicon (single source of truth, served to the browser)."""
    return jsonify({"stopwords": STOPWORDS, "vader": VADER})


# ── dashboard ────────────────────────────────────────────────────────────────
@app.route("/api/dashboard/stats")
def stats():
    rollup.ensure(store, VADER)
    totals = store.get(rollup.ALL_ID) or {}
    specs = _specs()
    by_source = dict(totals.get("by_source") or {})
    latest = totals.get("last_ms") or 0
    return jsonify({
        "observations": totals.get("n", 0),
        "sources": len(specs),
        "sources_enabled": sum(1 for s in specs if s.get("enabled", True)),
        "by_source": by_source,
        "latest_observed_ms": latest,
    })


# ── self monitoring: observability of ongoing computations ──────────────────
# The integration model with CTES (/ate/tool/ctes/) is not yet defined, so
# this endpoint serves generated fixture data shaped like the CTES task model
# (spec/ctes/). When the real contract exists, the generator below is swapped
# for an adapter; the Self Monitoring surface does not change.
_SELF_TASK_FIXTURES = [
    # objective, operation, input, expected_output, state, priority,
    # deadline_s, deps, submitted_ago_s, start_after_s, run_s, retries,
    # result, error
    ("Cluster the week's observations and refresh the semantic landscape",
     "kmeans+label", "wos://observations?hours=168", "clusters doc",
     "completed", "normal", 3600, [], 96 * 60, 30, 41, 0,
     "3 clusters, 25 items assigned", None),
    ("Score tone for the last 100 items", "vader-score",
     "wos://observations?limit=100", "tone aggregates",
     "completed", "low", 1800, [], 80 * 60, 25, 12, 0,
     "mean +0.08 across 100 items", None),
    ("Extract top terms and bigrams for the Landscape view", "tokenize+count",
     "wos://observations?hours=168", "top_terms / top_bigrams",
     "completed", "low", 1800, [], 70 * 60, 18, 9, 0,
     "100 terms, 32 bigrams", None),
    ("Compute spikes for the Anomaly view", "zscore",
     "wos://analytics/volume", "spike list",
     "completed", "low", 900, [], 50 * 60, 6, 3, 0,
     "2 spikes above 2.0σ", None),
    ("Build the co-occurrence graph for the Landscape view", "cooccur",
     "wos://observations?hours=168", "nodes + links",
     "completed", "low", 1800, ["k-4103"], 40 * 60, 15, 8, 0,
     "48 nodes, 61 links", None),
    ("Re-ingest the WOLFRAM feed after mirror outage", "poll+persist",
     "rss://blog.wolfram.com/feed/", "new observations",
     "running", "high", 1800, [], 22 * 60, 240, None, 0, None, None),
    ("Recompute semantic clusters after new arrivals", "kmeans+label",
     "wos://observations?all", "clusters doc",
     "running", "high", 7200, ["k-4101"], 15 * 60, 90, None, 0, None, None),
    ("Render the Geography Lens pre-aggregates", "aggregate",
     "wos://analytics/regions", "region counts",
     "running", "normal", 3600, [], 9 * 60, 45, None, 0, None, None),
    ("Fold today's execution artifacts into PBS records", "normalize+put",
     "ces://artifacts/today", "pbs records",
     "running", "normal", 3600, ["k-4106"], 4 * 60, 20, None, 0, None, None),
    ("Re-poll the SIAM etoc feeds (two journals)", "poll+persist",
     "rss://epubs.siam.org/…siread · …smjmap.1", "new observations",
     "dispatched", "normal", 1800, [], 3 * 60, 25, None, 0, None, None),
    ("Refresh the word-cloud layout cache", "layout",
     "wos://analytics/top_terms", "cached layout",
     "pending", "low", 3600, [], 90, None, None, 0, None, None),
    ("Index new observations for the Search view", "index",
     "wos://observations?since=1h", "search index delta",
     "pending", "normal", 1800, ["k-4105"], 60, None, None, 0, None, None),
    ("Summarize the failing SIAM mirror into the log", "format+post",
     "wos://sources/status", "pbs record",
     "failed", "normal", 900, [], 30 * 60, 12, 8, 1, None,
     "feed unreachable after 1 retry — dead-lettered"),
    ("Draft the weekly self-audit summary", "compose",
     "wos://self/tasks", "audit note",
     "cancelled", "low", 86400, [], 45 * 60, None, None, 0, None, None),
]

_SELF_STATE_PATH = {
    "created":   ["Created"],
    "submitted": ["Created", "Submitted"],
    "pending":   ["Created", "Submitted", "Pending"],
    "dispatched": ["Created", "Submitted", "Pending", "Dispatched"],
    "running":   ["Created", "Submitted", "Pending", "Dispatched", "Running"],
    "completed": ["Created", "Submitted", "Pending", "Dispatched", "Running",
                  "Completed"],
    "failed":    ["Created", "Submitted", "Pending", "Dispatched", "Running",
                  "Failed"],
    "cancelled": ["Created", "Submitted", "Pending", "Cancelled"],
}


def _self_task_note(state: str, result, error) -> str:
    return {
        "Created": "drafted by wos",
        "Submitted": "emitted to ctes",
        "Pending": "queued — awaiting a free worker",
        "Dispatched": "dispatched to worker w-2",
        "Running": "execution started",
        "Completed": f"completed — {result}" if result else "completed",
        "Failed": f"failed — {error}" if error else "failed",
        "Cancelled": "cancelled by operator",
    }.get(state, state)


def _self_tasks_blob() -> dict:
    import random
    now = now_ms()
    rng = random.Random(7)
    tasks = []
    for i, row in enumerate(_SELF_TASK_FIXTURES, start=1):
        (objective, operation, inp, output, state, priority, deadline, deps,
         ago_s, start_after_s, run_s, retries, result, error) = row
        tid = f"k-{4100 + i:04d}"
        t0 = now - int(ago_s * 1000) - rng.randint(0, 900)
        path = _SELF_STATE_PATH[state.lower()]
        started = state in ("running", "completed", "failed")
        submitted_at = t0 if len(path) > 1 else None
        started_at = t0 + int((start_after_s or 0) * 1000) if started else None
        finished_at = started_at + int(run_s * 1000) if (
            started and run_s is not None) else None
        events = []
        for j, st in enumerate(path):
            if st == "Created":
                ts = t0
            elif st == "Submitted":
                ts = t0 + 2_000
            elif st == "Pending":
                ts = t0 + 4_000
            elif st == "Dispatched":
                ts = t0 + int((start_after_s or 10) * 1000) - 1_000
            elif st == "Running":
                ts = started_at
            else:
                ts = finished_at
            if st == "Failed" and retries:
                ts = finished_at
            events.append({"ts_ms": ts, "state": st,
                           "note": _self_task_note(st, result, error)})
        duration_ms = (finished_at - started_at) if (
            started_at and finished_at) else (
            (now - started_at) if started_at else None)
        tasks.append({
            "id": tid, "objective": objective, "operation": operation,
            "input": inp, "expected_output": output,
            "state": state.capitalize(),
            "priority": priority,
            "constraints": {"deadline_s": deadline},
            "dependencies": deps, "target": "ctes",
            "submitted_at_ms": submitted_at, "started_at_ms": started_at,
            "finished_at_ms": finished_at, "duration_ms": duration_ms,
            "retries": retries, "result": result, "error": error,
            "events": events,
        })
    counts: dict[str, int] = {}
    for t in tasks:
        counts[t["state"]] = counts.get(t["state"], 0) + 1
    return {
        "generated_at": now_iso(),
        "source": "fixture",
        "summary": {
            "total": len(tasks),
            "pending": counts.get("Pending", 0) + counts.get("Submitted", 0)
                       + counts.get("Created", 0),
            "dispatched": counts.get("Dispatched", 0),
            "running": counts.get("Running", 0),
            "completed": counts.get("Completed", 0),
            "failed": counts.get("Failed", 0),
            "cancelled": counts.get("Cancelled", 0),
        },
        "tasks": tasks,
    }


@app.route("/api/self/tasks", methods=["GET"])
def get_self_tasks():
    """Observability of ongoing computations — the tasks WOS delegates to
    CTES. Serves generated fixture data (see ``_SELF_TASK_FIXTURES``)."""
    return jsonify(_self_tasks_blob())


# ── UI ───────────────────────────────────────────────────────────────────────
@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.route("/<path:path>")
def static_files(path):
    return send_from_directory(app.static_folder, path)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5010, debug=True)
