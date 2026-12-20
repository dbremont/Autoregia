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
import secrets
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
from wos import analytics, brief as brief_mod, clustering, embedding
from wos import ctes_client, enrich_projection, ivs_projection, rollup
from wos.ivs_const import BAND_BY_SLUG
from wos.links import open_url
from wos.sources import SOURCE_META, SOURCE_REGISTRY
from wos.sources.base import now_ms, obs_id

app = Flask(__name__, static_folder="static")

# A scoped logger writing straight to stdout, so the collector's actions are
# visible in `docker logs autoregia`. It deliberately does not propagate: the
# root logger is configured by another tool with its own prefix format, and
# inheriting it would print WOS lines under a foreign name.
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
    "by_time": ("function(doc){if(doc.doc_type!=='observation')return;"
                "var pub=doc.observed_at_ms||0,cap=doc.captured_at_ms||0,ms=(pub&&cap)?Math.min(pub,cap):(cap||pub||0);if(!ms)return;"
                "emit([ms],null);}"),
    "by_source": ("function(doc){if(doc.doc_type!=='observation'||!doc.source)return;"
                  "var pub=doc.observed_at_ms||0,cap=doc.captured_at_ms||0,ms=(pub&&cap)?Math.min(pub,cap):(cap||pub||0);if(!ms)return;"
                  "emit([doc.source,ms],null);}"),
    # token search: normalized words of title+body+author → [token, time]
    # doc-type reads (poll cursors, settings, rollups) without a corpus scan
    "by_type": ("function(doc){if(doc.doc_type)emit(doc.doc_type,null);}"),
    # user flags: only observation docs the reader marked as highlighted
    "highlighted": ("function(doc){if(doc.doc_type!=='observation'||!doc.highlighted)return;"
                    "var pub=doc.observed_at_ms||0,cap=doc.captured_at_ms||0,ms=(pub&&cap)?Math.min(pub,cap):(cap||pub||0);if(!ms)return;"
                    "emit([ms],null);}"),
    "token": ("function(doc){if(doc.doc_type!=='observation')return;"
              "var txt=((doc.title||'')+' '+(doc.body||'')+' '+(doc.author||'')).toLowerCase();"
              "var m=txt.match(/[a-z0-9_]{2,}/g);if(!m)return;"
              "var pub=doc.observed_at_ms||0,cap=doc.captured_at_ms||0,ms=(pub&&cap)?Math.min(pub,cap):(cap||pub||0);"
              "for(var i=0;i<m.length;i++)emit([m[i],ms],null);}"),
}
_SEARCH_INDEXES = [
    {"name": "obs-time-captured", "fields": ["doc_type", "captured_at_ms"]},
    {"name": "obs-source-captured", "fields": ["doc_type", "source", "captured_at_ms"]},
]
_SEARCH_REDUCERS = {"by_time": "_count", "by_source": "_count"}


def _ensure_search_layer() -> None:
    """Idempotently create the search ddoc + Mango indexes (the initializers)."""
    try:
        for name, map_fun in _SEARCH_VIEWS.items():
            store.ensure_view(_SEARCH_DDOC, name, map_fun,
                              _SEARCH_REDUCERS.get(name))
        store.ensure_indexes(_SEARCH_INDEXES)
    except Exception as exc:  # pragma: no cover - CouchDB version quirks
        print(f"[wos] warning: could not ensure search layer: {exc}")


_ensure_search_layer()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

def _effective_ms(doc: dict) -> int:
    """Publication time, capped at the poll time (never a future bucket)."""
    pub = doc.get("observed_at_ms") or 0
    cap = doc.get("captured_at_ms") or 0
    if pub and cap:
        return min(pub, cap)
    return cap or pub or 0


# Notifications are derived from the observation stream. The state document is
# the only mutable part: a high-water mark plus a bounded set of individually
# acknowledged ids. Observations stay immutable.
_NOTIFY_ID = "NOTIFY-STATE"
# A shown batch is at most 50 rows (the API cap). This bound only has to hold
# the individually acknowledged ids that are newer than the high-water mark;
# "mark shown" is deliberately scoped, so it cannot advance that mark safely.
_NOTIFY_SEEN_MAX = 2000


def _notification_state() -> dict:
    doc = store.get(_NOTIFY_ID) or {}
    raw_ids = doc.get("seen_ids")
    if not isinstance(raw_ids, list):
        raw_ids = []
    raw_at = doc.get("seen_at")
    if not isinstance(raw_at, dict):
        raw_at = {}
    seen_at = {}
    for key, value in raw_at.items():
        if isinstance(key, str) and isinstance(value, (int, float)):
            seen_at[key] = int(value)
    seen_ids = []
    for value in list(raw_ids) + list(seen_at.keys()):
        if isinstance(value, str) and value not in seen_ids:
            seen_ids.append(value)
    if len(seen_ids) > _NOTIFY_SEEN_MAX:
        seen_ids = seen_ids[-_NOTIFY_SEEN_MAX:]
        keep = set(seen_ids)
        seen_at = {k: v for k, v in seen_at.items() if k in keep}
    return {
        "id": _NOTIFY_ID,
        "doc_type": "notification_state",
        "last_seen_ms": int(doc.get("last_seen_ms") or 0),
        "seen_ids": seen_ids,
        "seen_at": seen_at,
        "created_at": doc.get("created_at") or now_iso(),
        "updated_at": doc.get("updated_at") or now_iso(),
    }


def _notification_total() -> int:
    """Observation count from the time view, never a corpus scan."""
    return _count_structured(None, 0)


def _notification_candidates(start_ms: int, limit: int) -> list[dict]:
    """Up to ``limit`` observations at/after ``start_ms``, newest first."""
    if limit <= 0:
        return []
    return _page_structured(None, start_ms, 0, min(limit, 1000))


def _spec_query_key(source: str, query: str) -> str:
    """Normalized query token used to match a legacy observation to its spec."""
    q = str(query or "").strip()
    if source == "nitter":
        return q.lstrip("@").lower()
    if source in ("reddit", "redlib"):
        return q.removeprefix("r/").strip("/").lower()
    if source == "mastodon":
        return q.lstrip("#").lower()
    if source == "rss":
        return q
    return q.lower()


def _observation_matches_spec(doc: dict, spec: dict) -> bool:
    """Best-effort match for observations written before ``source_id`` existed."""
    source = doc.get("source") or ""
    if source != (spec.get("source") or ""):
        return False
    q = _spec_query_key(source, spec.get("query") or "")
    raw = doc.get("raw") if isinstance(doc.get("raw"), dict) else {}
    if source == "nitter":
        handle = str(raw.get("watched_handle") or doc.get("author") or "")
        return handle.strip().lstrip("@").lower() == q
    if source == "rss":
        return str(raw.get("feed") or "").strip() == str(spec.get("query") or "").strip()
    if source == "redlib":
        sub = str(raw.get("subreddit") or "").strip().removeprefix("r/").strip("/").lower()
        return sub == q
    if source == "reddit":
        link = str(raw.get("link") or doc.get("native_url") or "")
        m = re.search(r"/r/([^/]+)", link, re.I)
        return bool(m and m.group(1).lower() == q)
    return False


def _notification_source_filter(specs: list[dict]):
    """Return ``(specs_by_source, disabled_ids)`` for notification filtering."""
    specs_by_source: dict[str, list[dict]] = {}
    disabled_ids: set[str] = set()
    for spec in specs:
        source = spec.get("source") or ""
        specs_by_source.setdefault(source, []).append(spec)
        if not bool(spec.get("notify", True)) and spec.get("id"):
            disabled_ids.add(str(spec["id"]))
    return specs_by_source, disabled_ids


def _notification_allowed(doc: dict, specs_by_source: dict, disabled_ids: set[str]) -> bool:
    """Whether an observation belongs to a source with notifications enabled."""
    source_id = doc.get("source_id")
    if source_id:
        return str(source_id) not in disabled_ids
    source = doc.get("source") or ""
    specs = specs_by_source.get(source) or []
    if not specs:
        return True
    for spec in specs:
        if _observation_matches_spec(doc, spec):
            return bool(spec.get("notify", True))
    if len(specs) == 1:
        return bool(specs[0].get("notify", True))
    # Mixed legacy source types cannot always be attributed; hide them only
    # when every configured spec of that type is muted.
    return any(bool(s.get("notify", True)) for s in specs)


def _notification_filtered_payload(limit: int, offset: int, start: int,
                                   state: dict, seen: set[str],
                                   specs_by_source: dict,
                                   disabled_ids: set[str]) -> dict:
    """Notification payload with muted sources excluded from count and page."""
    unread = 0
    selected: list[dict] = []
    skip = 0
    page_size = 1000
    while True:
        page = _page_structured(None, start, skip, page_size)
        if not page:
            break
        for doc in page:
            if not _notification_allowed(doc, specs_by_source, disabled_ids):
                continue
            if doc.get("id") in seen:
                continue
            if offset <= unread < offset + limit:
                selected.append(doc)
            unread += 1
        if len(page) < page_size:
            break
        skip += len(page)
    items = _reader_items(selected)
    for item in items:
        item["notification_unread"] = True
    loaded = offset + len(items)
    return {
        "items": items,
        "unread": unread,
        "total": _notification_total(),
        "offset": offset,
        "next_offset": loaded,
        "has_more": bool(items) and loaded < unread,
        "last_seen_ms": state["last_seen_ms"],
        "checked_at": now_iso(),
    }


def _notification_payload(limit: int = 10, offset: int = 0) -> dict:
    state = _notification_state()
    seen = set(state["seen_ids"])
    seen_at = state.get("seen_at") or {}
    last_seen = state["last_seen_ms"]
    offset = max(0, int(offset or 0))
    # The view range is inclusive; +1 makes the high-water mark itself read.
    start = last_seen + 1
    specs_by_source, disabled_ids = _notification_source_filter(_specs())
    if disabled_ids:
        return _notification_filtered_payload(
            limit, offset, start, state, seen, specs_by_source, disabled_ids)
    newer = _count_structured(None, start)
    # Only individually acknowledged docs newer than the watermark reduce the
    # count. Legacy ids without a recorded time are still honoured (the state
    # writer migrates them to ``seen_at`` on the next POST).
    seen_newer = sum(1 for ms in seen_at.values() if ms > last_seen)
    legacy = sum(1 for value in state["seen_ids"] if value not in seen_at)
    unread_count = max(0, newer - seen_newer - legacy)
    # Fetch enough rows to skip the acknowledged ids inside the window. The
    # bound is generous (max page + capped seen set) and still far smaller
    # than the old store.all() scan.
    docs = _notification_candidates(start, offset + limit + len(seen))
    unread_docs = [doc for doc in docs if doc.get("id") not in seen]
    items = _reader_items(unread_docs[offset:offset + limit])
    for item in items:
        item["notification_unread"] = True
    loaded = offset + len(items)
    return {
        "items": items,
        "unread": unread_count,
        "total": _notification_total(),
        "offset": offset,
        "next_offset": loaded,
        "has_more": bool(items) and loaded < unread_count,
        "last_seen_ms": last_seen,
        "checked_at": now_iso(),
    }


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
    out = []
    for sid in order:
        if sid not in merged:
            continue
        spec = merged[sid]
        spec["notify"] = bool(spec.get("notify", True))
        out.append(spec)
    return out


def _spec(source_id: str) -> dict | None:
    for s in _specs():
        if s.get("id") == source_id:
            return s
    return None


# ── settings: the writable override layer ────────────────────────────────────
# Two singleton docs in the ``wos`` DB. ``SPEC-OVERRIDES`` patches poll specs;
# ``SETTINGS`` holds adapter settings (currently the Nitter instance list).
# Reads merge seed file < env < DB; writes touch the DB only.
_SPEC_FIELDS = ("source", "query", "interval_s", "enabled", "notify")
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


def _write_observations(docs: list[dict], source_id: str = "") -> tuple[int, int, list[str]]:
    """Persist observation docs; an item already stored is rejected, not merged.

    The document id is ``obs_id(source, native_id)`` — a stable hash — so the
    same tweet, story or feed entry can only ever occupy one document. When the
    id is already present the incoming copy is **dropped** and the rejection is
    logged to stdout (one line per item, so ``docker logs`` shows the decision).
    Nothing is rewritten: the first copy wins, which keeps ingest idempotent
    and auditable.

    Returns ``(newly_written, rejected_as_duplicate, fresh_ids)``. The IDs are
    the exact observations that need downstream projection; the IVS task is
    sent those IDs rather than scanning the archive.
    """
    written = rejected = 0
    fresh: list[dict] = []
    fresh_ids: list[str] = []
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
        if source_id and not d.get("source_id"):
            d["source_id"] = source_id
        store.put(d)
        fresh.append(d)
        fresh_ids.append(doc_id)
        written += 1
    if fresh:
        # The corpus is only aggregated once per document, here, on the way in.
        try:
            rollup.apply_docs(fresh, VADER, store)
        except Exception as exc:      # a rollup miss must not lose the write
            log.warning("rollup update failed for %d docs: %s", len(fresh), exc)
    return written, rejected, fresh_ids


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
_POLL_HISTORY_MAX = 50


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
    wanted = (request.args.get("id") or "").strip()
    if wanted:
        entries = [e for e in entries if e.get("id") == wanted]
    try:
        limit = max(1, min(_AUDIT_MAX, int(request.args.get("limit", 50))))
    except (TypeError, ValueError):
        limit = 50
    entries.reverse()
    return jsonify({"entries": entries[:limit], "total": len(entries)})


# ── summaries: the human-in-the-loop reading of a time window ────────────────
# The Summary view exports a window's observations as JSON with a prompt; a
# free LLM tool summarises them; the answer is pasted back and stored here, so
# the reading becomes part of the archive instead of a chat scrollback.
_SUMMARIES_ID = "SUMMARIES"
_SUMMARIES_MAX = 50
_SUMMARY_TEXT_MAX = 200_000


def _summaries_doc() -> dict:
    try:
        doc = store.get(_SUMMARIES_ID) or {}
    except Exception:  # unreachable DB / missing doc both read as empty
        doc = {}
    entries = doc.get("entries")
    return {"id": _SUMMARIES_ID, "doc_type": "summary-index",
            "entries": entries if isinstance(entries, list) else []}


@app.route("/api/summaries", methods=["GET"])
def get_summaries():
    """Saved window summaries, newest first."""
    entries = list(_summaries_doc().get("entries"))
    entries.reverse()
    return jsonify({"entries": entries, "total": len(entries)})


@app.route("/api/summaries", methods=["POST"])
def post_summary():
    """Store one pasted model reading of a window."""
    body = request.get_json(silent=True) or {}
    text = str(body.get("text") or "").strip()
    if not text:
        return jsonify({"error": "text is required"}), 400
    if len(text) > _SUMMARY_TEXT_MAX:
        return jsonify({"error": "text too long"}), 400

    def _int(name):
        try:
            return int(body.get(name))
        except (TypeError, ValueError):
            return None

    entry = {
        "id": f"SUMMARY-{now_ms()}-{secrets.token_hex(2)}",
        "at": now_iso(),
        "at_ms": now_ms(),
        "window_hours": _int("window_hours"),
        "from_ms": _int("from_ms"),
        "to_ms": _int("to_ms"),
        "count": _int("count") or 0,
        "text": text,
    }
    doc = _summaries_doc()
    entries = doc.get("entries")
    entries.append(entry)
    doc["entries"] = entries[-_SUMMARIES_MAX:]
    try:
        store.put(doc)
    except StoreError as exc:
        return jsonify({"error": str(exc)}), 503
    return jsonify(entry), 201


@app.route("/api/summaries/<summary_id>", methods=["DELETE"])
def delete_summary(summary_id):
    doc = _summaries_doc()
    entries = doc.get("entries")
    kept = [e for e in entries if e.get("id") != summary_id]
    if len(kept) == len(entries):
        return jsonify({"error": "summary not found"}), 404
    doc["entries"] = kept
    try:
        store.put(doc)
    except StoreError as exc:
        return jsonify({"error": str(exc)}), 503
    return jsonify({"deleted": summary_id}), 200


# ── briefs: the structured model reading of a window (wos.brief.v1) ─────────
# The model loop exports a window's observations with a prompt that demands a
# JSON brief; the pasted answer is validated here (brief.py), its observation
# refs are classified against the store, and the result is stored so the
# Summary page can present it as the window's reading — not a chat scrollback.
_BRIEFS_ID = "BRIEFS"
_BRIEFS_MAX = 40


def _briefs_doc() -> dict:
    try:
        doc = store.get(_BRIEFS_ID) or {}
    except Exception:  # unreachable DB / missing doc both read as empty
        doc = {}
    entries = doc.get("entries")
    return {"id": _BRIEFS_ID, "doc_type": "brief-index",
            "entries": entries if isinstance(entries, list) else []}


def _brief_entry_shape(e: dict) -> dict:
    """The wire shape of one stored brief (drop nothing, add nothing)."""
    keys = ("id", "at", "at_ms", "window_hours", "from_ms", "to_ms",
            "count", "brief", "stats", "ref_classes")
    return {k: e.get(k) for k in keys}


def _lookup_observation(obs_id: str):
    doc = store.get(obs_id)
    return doc if doc and doc.get("doc_type") == "observation" else None


@app.route("/api/briefs", methods=["GET"])
def get_briefs():
    """Stored briefs, newest first, plus the latest brief per window."""
    entries = [_brief_entry_shape(e) for e in _briefs_doc().get("entries")]
    entries.reverse()
    by_window: dict[str, str] = {}
    for e in entries:  # entries are newest-first, so the first hit wins
        key = str(e.get("window_hours") or "all")
        by_window.setdefault(key, e.get("id"))
    return jsonify({"entries": entries, "total": len(entries), "by_window": by_window})


@app.route("/api/briefs", methods=["POST"])
def post_brief():
    """Validate and store one structured model reading of a window."""
    body = request.get_json(silent=True) or {}
    raw = body.get("brief")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError as exc:
            return jsonify({"error": f"brief is not valid JSON: {exc}"}), 400

    def _int(name):
        try:
            return int(body.get(name))
        except (TypeError, ValueError):
            return None

    try:
        brief = brief_mod.normalize(raw)
    except brief_mod.BriefError as exc:
        return jsonify({"error": str(exc)}), 400
    from_ms, to_ms = _int("from_ms"), _int("to_ms")
    ref_classes = brief_mod.classify_refs(
        brief, _lookup_observation,
        from_ms if from_ms and to_ms else None,
        to_ms if from_ms and to_ms else None)
    entry = {
        "id": f"BRIEF-{now_ms()}-{secrets.token_hex(2)}",
        "at": now_iso(),
        "at_ms": now_ms(),
        "window_hours": _int("window_hours"),
        "from_ms": from_ms,
        "to_ms": to_ms,
        "count": _int("count") or 0,
        "brief": brief,
        "stats": brief_mod.stats(brief, ref_classes),
        "ref_classes": ref_classes,
    }
    doc = _briefs_doc()
    entries = doc.get("entries")
    entries.append(entry)
    doc["entries"] = entries[-_BRIEFS_MAX:]
    try:
        store.put(doc)
    except StoreError as exc:
        return jsonify({"error": str(exc)}), 503
    return jsonify(_brief_entry_shape(entry)), 201


@app.route("/api/briefs/<brief_id>", methods=["DELETE"])
def delete_brief(brief_id):
    doc = _briefs_doc()
    entries = doc.get("entries")
    kept = [e for e in entries if e.get("id") != brief_id]
    if len(kept) == len(entries):
        return jsonify({"error": "brief not found"}), 404
    doc["entries"] = kept
    try:
        store.put(doc)
    except StoreError as exc:
        return jsonify({"error": str(exc)}), 503
    return jsonify({"deleted": brief_id}), 200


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


@app.route("/api/sources/<source_id>", methods=["GET"])
def get_source(source_id):
    """One source's spec, current cursor, poll history and config audit."""
    spec = _spec(source_id)
    if not spec:
        return jsonify({"error": "source not found", "id": source_id}), 404
    state = store.get(_state_doc_id(source_id)) or {}
    row = _source_status_row(spec, state, now_ms())
    history = list(state.get("history") or [])
    history.reverse()
    audit_doc = store.get(_AUDIT_ID) or {}
    audit = [e for e in (audit_doc.get("entries") or []) if e.get("id") == source_id]
    audit.reverse()
    public_state = {k: state.get(k) for k in (
        "last_fetched_ms", "last_observed_ms", "last_error",
        "error_count", "fetched_count")}
    return jsonify({
        "spec": spec,
        "status": row,
        "state": public_state,
        "history": history[:_POLL_HISTORY_MAX],
        "audit": audit[:50],
    })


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
    patch = {"source": source, "query": query,
             "enabled": bool(body.get("enabled", True)),
             "notify": bool(body.get("notify", True))}
    if interval is not None:
        patch["interval_s"] = interval
    overrides[sid] = patch
    _save_overrides(overrides)
    _audit("created", sid, f"{source} {query}", source=source, query=query,
           interval_s=interval, enabled=patch["enabled"], notify=patch["notify"])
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
    if "notify" in body:
        patch["notify"] = bool(body["notify"])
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


def _enqueue_poll(spec: dict, *, force: bool = False) -> dict:
    """Submit one source read to CTES; WOS never fetches inline."""
    source_id = spec["id"]
    state = store.get(_state_doc_id(source_id)) or {}
    since_ms = None if force else state.get("last_observed_ms")
    last = state.get("last_fetched_ms") or 0
    key = (f"wos:poll:{source_id}:manual:{now_ms() // 60000}" if force
           else f"wos:poll:{source_id}:{last}")
    self_url = os.environ.get(
        "WOS_SELF_URL",
        f"http://127.0.0.1:{os.environ.get('AUTOREGIA_PORT', '8088')}/wos",
    ).rstrip("/")
    return ctes_client.submit(
        "wos-poll",
        {"source_id": source_id, "source": spec.get("source"),
         "query": spec.get("query"), "since_ms": since_ms, "force": force},
        objective=f"Poll {source_id}",
        emitter="wos",
        labels={"job": "poll", "source_id": source_id, "source": spec.get("source")},
        idempotency_key=key,
        timeout_s=300,
        callback={"url": f"{self_url}/api/poll/result",
                  "events": ["completed", "failed"], "timeout_s": 10},
    )


@app.route("/api/sources/<source_id>/poll", methods=["POST"])
def poll_source(source_id):
    """Enqueue a source poll in CTES."""
    spec = _spec(source_id)
    if not spec:
        return jsonify({"error": "source not found", "id": source_id}), 404
    try:
        task = _enqueue_poll(spec, force=True)
    except ctes_client.CtesError as exc:
        return jsonify({"error": str(exc)}), 503
    return jsonify({"ok": True, "queued": True, "task": task}), 202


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


def _source_status_row(spec: dict, state: dict, now: int, default_intervals: dict | None = None) -> dict:
    """The per-spec status row shared by the table and the source detail view."""
    defaults = default_intervals if default_intervals is not None else {
        m.get("name"): m.get("default_interval_s") or 0 for m in SOURCE_META
    }
    errored = bool(state.get("last_error")) or (state.get("error_count") or 0) > 0
    last_fetched = state.get("last_fetched_ms") or 0
    if errored:
        health = "failing"
    elif not last_fetched:
        health = "pending"
    elif now - last_fetched > 24 * 3_600_000:
        health = "degraded"
    else:
        health = "healthy"
    interval_eff = int(spec.get("interval_s") or defaults.get(spec.get("source"), 0) or 0)
    return {
        "id": spec.get("id"),
        "source": spec.get("source"),
        "query": spec.get("query"),
        "enabled": spec.get("enabled", True),
        "notify": bool(spec.get("notify", True)),
        "interval_s": spec.get("interval_s", 0),
        "interval_effective_s": interval_eff,
        "next_due_ms": (last_fetched + interval_eff * 1000) if (last_fetched and interval_eff) else None,
        "last_fetched_ms": last_fetched or None,
        "last_observed_ms": state.get("last_observed_ms"),
        "last_error": state.get("last_error"),
        "error_count": state.get("error_count", 0),
        "health": health,
    }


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
    _ensure_rollups()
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
    default_intervals = {m.get("name"): m.get("default_interval_s") or 0 for m in SOURCE_META}
    tallies = {"healthy": 0, "degraded": 0, "failing": 0, "pending": 0}
    out = []
    for s in specs:
        row = _source_status_row(s, states.get(s.get("id", "")) or {}, now, default_intervals)
        tallies[row["health"]] += 1
        out.append(row)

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


def _reader_items(docs: list[dict]) -> list[dict]:
    """Copies with the reader-facing URL and derived projection fields."""
    items = ivs_projection.entries(store)
    out = []
    for d in docs:
        item = dict(d)
        item["open_url"] = open_url(item)
        out.append(item)
    out = ivs_projection.attach(out, items)
    return enrich_projection.attach(store, out)


# ── observations: read ───────────────────────────────────────────────────────
@app.route("/api/observations/<obs_id>", methods=["GET"])
def get_observation(obs_id):
    """One observation, projected exactly as the reader list projects it.

    The reading's ref chips can point at an observation outside the sheet's
    current page (or outside the window); the dialog must still open it.
    """
    doc = store.get(obs_id)
    if not doc or doc.get("doc_type") != "observation":
        return jsonify({"error": "observation not found"}), 404
    return jsonify(_reader_items([doc])[0])


@app.route("/api/observations", methods=["GET"])
def get_observations():
    source = request.args.get("source")
    cluster = request.args.get("cluster")
    since_ms = request.args.get("since_ms")
    q = request.args.get("q", "").lower().strip()
    sort = request.args.get("sort", "recent")
    try:
        limit = min(int(request.args.get("limit") or 200), 1000)
    except ValueError:
        limit = 200
    try:
        min_ivs = int(request.args.get("min_ivs")) if request.args.get("min_ivs") else None
    except ValueError:
        min_ivs = None
    ivs_band = request.args.get("ivs_band") or None
    if ivs_band and ivs_band not in BAND_BY_SLUG:
        return jsonify({"error": "unknown IVS band"}), 400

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
            docs = [d for d in docs if (_effective_ms(d)) >= cut]
        except ValueError:
            pass
    if q:
        docs = [d for d in docs
                if q in (d.get("title", "") + d.get("body", "")
                         + d.get("author", "")).lower()]
    items = ivs_projection.entries(store)
    if min_ivs is not None:
        docs = [d for d in docs
                if int((items.get(d.get("id") or "") or {}).get("ivs", -1)) >= min_ivs]
    if ivs_band:
        label = BAND_BY_SLUG[ivs_band]["label"]
        docs = [d for d in docs
                if (items.get(d.get("id") or "") or {}).get("band") == label]
    if sort == "ivs":
        docs.sort(key=lambda d: (int((items.get(d.get("id") or "") or {}).get("ivs", -1)),
                                 _effective_ms(d)), reverse=True)
    else:
        docs.sort(key=lambda d: _effective_ms(d), reverse=True)
    return jsonify(_reader_items(docs[:limit]))


# ── notifications: the observation stream as a seen/unread inbox ─────────────
@app.route("/api/notifications", methods=["GET"])
def get_notifications():
    try:
        limit = max(1, min(int(request.args.get("limit") or 10), 50))
    except ValueError:
        limit = 10
    try:
        offset = max(0, int(request.args.get("offset") or 0))
    except ValueError:
        offset = 0
    return jsonify(_notification_payload(limit, offset))


@app.route("/api/notifications/seen", methods=["POST"])
def mark_notifications_seen():
    body = request.get_json(force=True, silent=True) or {}
    state = _notification_state()
    if body.get("all") is True:
        newest = _notification_candidates(0, 1)
        state["last_seen_ms"] = _effective_ms(newest[0]) if newest else 0
        state["seen_ids"] = []
        state["seen_at"] = {}
    else:
        raw_ids = body.get("ids")
        if not isinstance(raw_ids, list) or not raw_ids:
            return jsonify({"error": "ids must be a non-empty list, or all=true"}), 400
        ids = []
        for value in raw_ids:
            if not isinstance(value, str):
                return jsonify({"error": "ids must contain strings"}), 400
            if value not in ids:
                ids.append(value)
        last_seen = state["last_seen_ms"]
        seen_at = dict(state.get("seen_at") or {})
        # One-time migration from the old id-only state: keep only docs that
        # still exist as observations, and learn their effective timestamps
        # so the unread count can be corrected without a corpus scan.
        for value in state["seen_ids"]:
            if value in seen_at:
                continue
            doc = store.get(value)
            if doc and doc.get("doc_type") == "observation":
                ms = _effective_ms(doc)
                if ms > last_seen:
                    seen_at[value] = ms
        for value in ids:
            doc = store.get(value)
            if doc and doc.get("doc_type") == "observation":
                ms = _effective_ms(doc)
                if ms > last_seen:
                    seen_at[value] = ms
        if len(seen_at) > _NOTIFY_SEEN_MAX:
            kept = sorted(seen_at.items(), key=lambda kv: kv[1], reverse=True)
            seen_at = dict(kept[:_NOTIFY_SEEN_MAX])
        state["seen_at"] = seen_at
        state["seen_ids"] = list(seen_at.keys())
    state["updated_at"] = now_iso()
    store.put(state)
    return jsonify(_notification_payload(10))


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
                                 _effective_ms(d)), reverse=True)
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
    docs = store.find(selector, limit=1000)
    if sort == "score":
        docs.sort(key=lambda d: (d.get("score") or 0,
                                 _effective_ms(d)), reverse=True)
    else:
        docs = sorted(docs,
                      key=lambda d: (scores.get(d["id"], 0),
                                     _effective_ms(d)),
                      reverse=True)
    return docs


def _query_docs(q, source, since, sort, cluster, min_ivs=None, ivs_band=None) -> list[dict]:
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
    if min_ivs is not None or ivs_band or sort == "ivs":
        items = ivs_projection.entries(store)
        if min_ivs is not None:
            docs = [d for d in docs
                    if int((items.get(d.get("id") or "") or {}).get("ivs", -1)) >= min_ivs]
        if ivs_band:
            label = BAND_BY_SLUG[ivs_band]["label"]
            docs = [d for d in docs
                    if (items.get(d.get("id") or "") or {}).get("band") == label]
        if sort == "ivs":
            docs.sort(key=lambda d: (int((items.get(d.get("id") or "") or {}).get("ivs", -1)),
                                     _effective_ms(d)), reverse=True)
    return docs


def _view_range(source: str | None, since):
    if source:
        return ([source, {}], [source, since or 0])
    return ([{}], [since or 0])


def _count_structured(source, since) -> int:
    startkey, endkey = _view_range(source, since)
    rows = store.query_view(_SEARCH_DDOC, "by_source" if source else "by_time",
                            startkey=startkey, endkey=endkey, descending=True,
                            reduce=True)
    return int((rows[0].get("value") if rows else 0) or 0)


def _page_structured(source, since, offset: int, limit: int) -> list[dict]:
    startkey, endkey = _view_range(source, since)
    rows = store.query_view(_SEARCH_DDOC, "by_source" if source else "by_time",
                            startkey=startkey, endkey=endkey, descending=True,
                            include_docs=True, skip=offset, limit=limit)
    return [r["doc"] for r in rows if r.get("doc")]


def _facets_exact(since) -> dict:
    names = {m.get("name") for m in SOURCE_META if m.get("name")}
    names |= {s.get("source") for s in _specs() if s.get("source")}
    counts = {}
    for name in sorted(names):
        n = _count_structured(name, since)
        if n:
            counts[name] = n
    return counts


@app.route("/api/search", methods=["GET"])
def api_search():
    """Search observations directly in CouchDB, paginated.

    Structured filters (source/since_ms) run as ddoc-view ranges; ``q``
    runs as token prefix lookups composed with Mango. Response envelope:
    ``{"items": [...], "has_more": bool, "offset": int, "page": int,
    "total": int, "newest_ms": int}`` — ``total`` is the size of the bounded
    query window, not a full-corpus count; ``newest_ms`` is the newest
    effective timestamp in that same result set, independent of paging. ``q`` terms shorter than 2 chars (or non-latin)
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
        min_ivs = int(request.args.get("min_ivs")) if request.args.get("min_ivs") else None
    except ValueError:
        min_ivs = None
    ivs_band = request.args.get("ivs_band") or None
    if ivs_band and ivs_band not in BAND_BY_SLUG:
        return jsonify({"error": "unknown IVS band"}), 400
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

    # The common case (recent, no q/cluster) is exact and server-paged: the
    # count comes from a reduced view and the page from the same view with
    # skip/limit. No arbitrary 1,000-item window, no false total.
    structured = (not _tokenize(q) and not cluster and sort not in ("score", "ivs")
                  and min_ivs is None and ivs_band is None)
    capped = False
    if structured:
        total = _count_structured(source, since)
        items = _reader_items(_page_structured(source, since, offset, limit))
        facets = None
        if request.args.get("facets"):
            facets = {"source": _facets_exact(since)}
    else:
        docs = _query_docs(q, source, since, sort, cluster, min_ivs=min_ivs, ivs_band=ivs_band)
        total = len(docs)
        capped = total >= 1000
        items = _reader_items(docs[offset:offset + limit])
        facets = None
        if request.args.get("facets"):
            base = docs if not source else _query_docs(q, None, since, sort, cluster, min_ivs=min_ivs, ivs_band=ivs_band)
            counts: dict[str, int] = {}
            for d in base:
                src = d.get("source")
                if src:
                    counts[src] = counts.get(src, 0) + 1
            facets = {"source": counts}

    if structured:
        newest_docs = _page_structured(source, since, 0, 1) if total else []
        newest_ms = _effective_ms(newest_docs[0]) if newest_docs else 0
    else:
        newest_ms = max((_effective_ms(d) for d in docs), default=0)

    payload = {
        "items": items,
        "has_more": (offset + len(items)) < total,
        "offset": offset,
        "page": (offset // limit) + 1 if limit else 1,
        "total": total,
        "newest_ms": newest_ms,
        "capped": capped,
    }
    if facets is not None:
        payload["facets"] = facets
    return jsonify(payload)


# ── highlights: a reader's flag on an observation ────────────────────────────
# The flag is a field on the observation document (not a separate doc): the
# record is immutable at intake — duplicates are rejected, never rewritten —
# so a later poll cannot clear the reader's mark. Absent/false = unhighlighted.
@app.route("/api/observations/<obs_id>/highlight", methods=["POST"])
def set_highlight(obs_id):
    """Set or clear the highlight flag on one observation.

    Body: ``{"highlighted": true|false}`` (defaults to true).
    """
    data = request.get_json(silent=True) or {}
    doc = store.get(obs_id)
    if not doc or doc.get("doc_type") != "observation":
        return jsonify({"error": "observation not found", "id": obs_id}), 404
    if bool(data.get("highlighted", True)):
        doc["highlighted"] = True
        doc["highlighted_at_ms"] = now_ms()
    else:
        doc.pop("highlighted", None)
        doc.pop("highlighted_at_ms", None)
    store.put(doc)
    return jsonify(store.get(obs_id))


@app.route("/api/enrich", methods=["GET"])
def api_enrich():
    return jsonify(enrich_projection.coverage(store))


@app.route("/api/ivs", methods=["GET"])
def api_ivs():
    """Coverage of the information-value projection (never computed here)."""
    return jsonify({**ivs_projection.coverage(store),
                    "bands": [{"slug": slug, **meta}
                              for slug, meta in BAND_BY_SLUG.items()]})


@app.route("/api/ivs/recompute", methods=["POST"])
def api_ivs_recompute():
    """Queue a full IVS rebuild in CTES; WOS does no scoring."""
    result = ivs_projection.enqueue(mode="rebuild", reason="manual")
    return jsonify(result), 202 if result.get("ok") else 503


@app.route("/api/highlights", methods=["GET"])
def get_highlights():
    """The reader's flagged observations, newest arrival first."""
    try:
        limit = min(int(request.args.get("limit") or 8), 200)
    except ValueError:
        limit = 8
    rows = store.query_view(_SEARCH_DDOC, "highlighted", include_docs=True,
                            startkey=[{}], endkey=[0], descending=True,
                            limit=limit)
    items = _reader_items([r["doc"] for r in rows if r.get("doc")])
    return jsonify({"items": items, "total": len(items)})


# ── observations: write (collector -> store) ─────────────────────────────────
@app.route("/api/ingest", methods=["POST"])
def ingest():
    data = request.get_json(silent=True) or {}
    observations = data.get("observations")
    if not isinstance(observations, list):
        return jsonify({"error": "body must contain an observations[] array"}), 400
    written, rejected, fresh_ids = _write_observations(observations)
    if fresh_ids:
        ivs_projection.enqueue_async(ids=fresh_ids, reason="ingest")
    return jsonify({"written": written, "rejected": rejected,
                    "ids": fresh_ids, "total": len(observations)}), 202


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
def _append_poll_history(state: dict, event: dict) -> None:
    history = state.get("history")
    if not isinstance(history, list):
        history = []
    history.append(event)
    state["history"] = history[-_POLL_HISTORY_MAX:]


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
    started = now_ms()
    try:
        observations = src.poll(spec.get("query") or "", since_ms)
    except Exception as exc:  # transport / parse error → record + back off
        message = str(exc)
        state["last_fetched_ms"] = cur_ms
        state["last_error"] = message
        state["error_count"] = (state.get("error_count") or 0) + 1
        _append_poll_history(state, {
            "at_ms": cur_ms, "status": "error", "fetched": 0,
            "written": 0, "rejected": 0,
            "duration_ms": max(0, now_ms() - started), "error": message,
        })
        store.put(state)
        return {"id": source_id, "source": spec.get("source"),
                "error": message}

    docs = [ob.to_doc() for ob in observations]
    written, rejected, fresh_ids = _write_observations(docs, source_id)
    if fresh_ids:
        ivs_projection.enqueue_async(ids=fresh_ids, reason=f"poll:{source_id}")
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
    _append_poll_history(state, {
        "at_ms": cur_ms, "status": "ok", "fetched": len(docs),
        "written": written, "rejected": rejected,
        "duration_ms": max(0, now_ms() - started), "error": None,
    })
    store.put(state)
    return {"id": source_id, "source": spec.get("source"),
            "fetched": len(docs), "written": written, "rejected": rejected}


@app.route("/api/poll", methods=["POST"])
def poll():
    """Enqueue one source poll in CTES. Body: ``{"id": "...", "force": false}``."""
    data = request.get_json(silent=True) or {}
    source_id = data.get("id")
    spec = _spec(source_id) if source_id else None
    if not spec:
        return jsonify({"error": "source not found", "id": source_id}), 404
    try:
        task = _enqueue_poll(spec, force=bool(data.get("force")))
    except ctes_client.CtesError as exc:
        return jsonify({"error": str(exc)}), 503
    return jsonify({"ok": True, "queued": True, "task": task}), 202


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
    """Queue a cluster rebuild in CTES; WOS no longer computes it in-process."""
    body = request.get_json(silent=True) or {}
    try:
        task = ctes_client.submit(
            "wos-cluster", {"k": body.get("k")},
            objective="Recompute WOS topic clusters",
            labels={"job": "cluster-recompute"},
            idempotency_key=f"wos:cluster:{body.get('k') or 'auto'}:{now_ms() // 60000}",
            timeout_s=1200)
    except ctes_client.CtesError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 503
    return jsonify({"ok": True, "queued": True, "task": task}), 202


# ── semantic embedding: the whole-corpus atlas ───────────────────────────────
# A separate batch from clustering: the atlas stores the 2-D projection and
# per-region hulls the Semantic Embedding view needs. Assignments are mirrored
# into CLUSTERS-current so clicking a region can filter Observations through
# the existing /api/search?cluster= path.
def _topic_labels() -> dict:
    """Optional human names for auto-labelled regions (``config/topic-labels.json``)."""
    path = os.path.join(os.path.dirname(__file__), "config", "topic-labels.json")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


@app.route("/api/semantic", methods=["GET"])
def get_semantic():
    try:
        hours = float(request.args.get("hours") or 0)
    except ValueError:
        hours = 0
    doc = store.get(embedding.SEMANTIC_DOC_ID) or {}
    return jsonify(embedding.semantic_window(doc, hours))


@app.route("/api/semantic/recompute", methods=["POST"])
def recompute_semantic():
    """Queue an atlas rebuild in CTES; the WOS web process stays thin."""
    try:
        task = ctes_client.submit(
            "wos-semantic", {},
            objective="Recompute the WOS semantic atlas",
            labels={"job": "semantic-recompute"},
            idempotency_key=f"wos:semantic:{now_ms() // 60000}",
            timeout_s=1800)
    except ctes_client.CtesError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 503
    return jsonify({"ok": True, "queued": True, "task": task}), 202


@app.route("/api/poll/result", methods=["POST"])
def poll_result():
    """Receive a CTES poll-task callback and update the source cursor/history."""
    raw = request.get_data() or b""
    body = request.get_json(silent=True) or {}
    secret = os.environ.get("CTES_CALLBACK_SECRET", "")
    if secret:
        supplied = request.headers.get("X-CTES-Signature", "")
        expected = "sha256=" + hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(supplied, expected):
            return jsonify({"error": "invalid callback signature"}), 401
    labels = body.get("labels") or {}
    source_id = str(body.get("source_id") or labels.get("source_id") or "").strip()
    task_id = str(body.get("task_id") or "").strip()
    if not source_id:
        return jsonify({"error": "source_id is required"}), 400
    if not _spec(source_id):
        return jsonify({"error": f"source '{source_id}' not found"}), 404
    doc_id = _state_doc_id(source_id)
    state = store.get(doc_id) or {
        "id": doc_id, "doc_type": "state", "source_id": source_id,
    }
    if task_id and state.get("last_poll_task_id") == task_id:
        return jsonify({"ok": True, "duplicate": True}), 202
    result = body.get("result") or {}
    error = body.get("error")
    ok = (body.get("state") == "completed") and not error
    now = now_ms()
    doc = state
    doc["last_fetched_ms"] = now
    if ok:
        last_observed = result.get("last_observed_ms")
        if last_observed:
            doc["last_observed_ms"] = max(int(doc.get("last_observed_ms") or 0),
                                           int(last_observed))
        doc["last_error"] = None
        doc["error_count"] = 0
        doc["fetched_count"] = (doc.get("fetched_count") or 0) + 1
    else:
        doc["last_error"] = error or f"task {body.get('state')}"
        doc["error_count"] = (doc.get("error_count") or 0) + 1
    if task_id:
        doc["last_poll_task_id"] = task_id
    _append_poll_history(doc, {
        "at_ms": now,
        "status": "ok" if ok else "error",
        "fetched": int(result.get("fetched") or 0),
        "written": int(result.get("written") or 0),
        "rejected": int(result.get("rejected") or 0),
        "duration_ms": body.get("duration_ms"),
        "error": None if ok else doc["last_error"],
        "task_id": task_id or None,
    })
    store.put(doc)
    return jsonify({"ok": True, "source_id": source_id}), 202


@app.route("/api/jobs/<task_id>", methods=["GET"])
def get_job(task_id):
    """Read one WOS-emitted CTES task (the UI polls this while a job runs)."""
    try:
        task = ctes_client.task(task_id)
    except ctes_client.CtesError as exc:
        return jsonify({"error": str(exc)}), 503
    if (task or {}).get("emitter") != "wos":
        return jsonify({"error": "task is not a WOS task"}), 404
    return jsonify(task)


# ── analytics: the sense-making blob ─────────────────────────────────────────
# One blob per (window, rollup revision): the dashboard asks for the same
# window several times per navigation (filters, resize, chart re-init).
_ANALYTICS_CACHE: dict = {}
_ROLLUP_QUEUE_AT = 0


def _rollups_ready() -> bool:
    doc = store.get(rollup.ALL_ID)
    return bool(doc and doc.get("v") == rollup.ROLL_VERSION)


def _queue_rollup_rebuild(force: bool = False) -> dict:
    """Submit the corpus-wide rollup rebuild to CTES; keep WOS request-thin."""
    return ctes_client.submit(
        "wos-rollup", {},
        objective="Rebuild WOS rollups",
        labels={"job": "rollup-rebuild"},
        idempotency_key="wos:rollup:rebuild",
        timeout_s=1800,
    )


def _ensure_rollups() -> bool:
    """Return readiness; queue a rebuild instead of scanning inside a request.

    If CTES is unavailable we keep a last-resort inline rebuild so a fresh
    single-process install still works. In normal operation the request path
    never scans the corpus.
    """
    global _ROLLUP_QUEUE_AT
    if _rollups_ready():
        return True
    now = now_ms()
    if now - _ROLLUP_QUEUE_AT > 60_000:
        _ROLLUP_QUEUE_AT = now
        try:
            _queue_rollup_rebuild()
        except ctes_client.CtesError:
            try:
                rollup.rebuild(store, VADER)
            except Exception:
                pass
    return _rollups_ready()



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
    _ensure_rollups()
    return jsonify(_analytics_blob(window_h))


@app.route("/api/rollups", methods=["GET"])
def get_rollups():
    doc = store.get(rollup.ALL_ID) or {}
    return jsonify({
        "ready": _rollups_ready(),
        "version": doc.get("v"),
        "observations": doc.get("n", 0),
        "updated_ms": (store.get(rollup.META_ID) or {}).get("updated_ms"),
    })


@app.route("/api/rollups/recompute", methods=["POST"])
def recompute_rollups():
    try:
        task = _queue_rollup_rebuild(force=True)
    except ctes_client.CtesError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 503
    return jsonify({"ok": True, "queued": True, "task": task}), 202


@app.route("/api/lexicon", methods=["GET"])
def get_lexicon():
    """Stopwords + VADER lexicon (single source of truth, served to the browser)."""
    return jsonify({"stopwords": STOPWORDS, "vader": VADER})


# ── dashboard ────────────────────────────────────────────────────────────────
@app.route("/api/dashboard/stats")
def stats():
    _ensure_rollups()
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


# ── self monitoring: the CTES projection ────────────────────────────────────
# WOS does not run heavy jobs and does not keep a second scheduler. This view
# projects the CTES queue for tasks emitted by WOS; CTES owns the lifecycle.
def _iso_ms(value: str | None) -> int | None:
    if not value:
        return None
    try:
        return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)
    except (ValueError, TypeError):
        return None


def _self_state(task: dict) -> str:
    state = (task.get("state") or "pending").lower()
    return {"pending": "Pending", "running": "Running", "completed": "Completed",
            "failed": "Failed", "cancelled": "Cancelled"}.get(state, state.capitalize())


def _self_tasks_blob() -> dict:
    rows = ctes_client.tasks(emitter="wos", limit=100)
    tasks = []
    counts: dict[str, int] = {}
    for t in rows:
        state = _self_state(t)
        counts[state] = counts.get(state, 0) + 1
        events = []
        for e in t.get("events") or []:
            es = str(e.get("state") or "").capitalize()
            events.append({"ts_ms": e.get("ts_ms") or _iso_ms(e.get("ts")),
                           "state": es, "note": e.get("note") or es})
        payload = t.get("payload")
        result = t.get("result")
        if isinstance(result, (dict, list)):
            result = json.dumps(result, ensure_ascii=False)[:400]
        tasks.append({
            "id": t.get("id"),
            "objective": t.get("objective") or t.get("handle_id"),
            "operation": t.get("handle_id"),
            "input": json.dumps(payload, ensure_ascii=False)[:240] if payload is not None else "",
            "expected_output": (t.get("labels") or {}).get("expected_output") or "",
            "state": state,
            "priority": t.get("priority") or "normal",
            "constraints": {"deadline_s": None},
            "dependencies": [],
            "target": "ctes",
            "submitted_at_ms": _iso_ms(t.get("submitted_at")),
            "started_at_ms": _iso_ms(t.get("started_at")),
            "finished_at_ms": _iso_ms(t.get("finished_at")),
            "duration_ms": ((_iso_ms(t.get("finished_at")) or 0) - (_iso_ms(t.get("started_at")) or 0))
                           if t.get("finished_at") and t.get("started_at") else None,
            "retries": max(0, int(t.get("attempts") or 1) - 1),
            "result": result,
            "error": t.get("error"),
            "events": events,
            "run_id": t.get("run_id"),
        })
    tasks.sort(key=lambda x: x.get("submitted_at_ms") or 0, reverse=True)
    return {
        "generated_at": now_iso(),
        "source": "ctes",
        "summary": {
            "total": len(tasks),
            "pending": counts.get("Pending", 0),
            "dispatched": 0,
            "running": counts.get("Running", 0),
            "completed": counts.get("Completed", 0),
            "failed": counts.get("Failed", 0),
            "cancelled": counts.get("Cancelled", 0),
        },
        "tasks": tasks,
    }


WOS_HANDLES = [
    ("wos-poll", "WosPoll"), ("wos-ivs", "WosIvs"),
    ("wos-enrich", "WosEnrich"), ("wos-cluster", "WosCluster"),
    ("wos-semantic", "WosSemantic"), ("wos-rollup", "WosRollup"),
]


def _readiness_state(ms, now: int, max_age_ms: int = 86_400_000) -> str:
    if not ms:
        return "pending"
    return "ok" if now - int(ms) <= max_age_ms else "warn"


def _self_execution_blob() -> dict:
    """WOS-facing projection of the CTES handles that do its work."""
    tasks_blob = _self_tasks_blob()
    ctes_handles = {h.get("id"): h for h in ctes_client.handles()}
    live: dict[str, dict] = {}
    for t in tasks_blob["tasks"]:
        hid = t.get("operation") or ""
        bucket = live.setdefault(hid, {"pending": 0, "running": 0,
                                       "completed": 0, "failed": 0, "cancelled": 0})
        state = str(t.get("state") or "").lower()
        if state in bucket:
            bucket[state] += 1

    now = now_ms()
    handles = []
    for hid, label in WOS_HANDLES:
        h = ctes_handles.get(hid) or {}
        stats = h.get("stats") or {}
        by_status = stats.get("by_status") or {}
        last = stats.get("last_run") or {}
        counts = live.get(hid) or {}
        done = int(by_status.get("completed") or 0)
        failed = int(by_status.get("failed") or 0)
        handles.append({
            "id": hid,
            "name": h.get("name") or label,
            "status": h.get("status") or "missing",
            "pending": counts.get("pending", 0),
            "running": counts.get("running", 0),
            "failed": failed,
            "completed": done,
            "total": int(stats.get("total") or 0),
            "success": round(done / (done + failed) * 100) if done + failed else None,
            "last_run_ms": _iso_ms(last.get("started_at")),
            "last_status": last.get("status"),
        })

    ivs = ivs_projection.coverage(store)
    enrich = enrich_projection.coverage(store)
    cd = _clusters_doc().get("meta") or {}
    sd = (store.get(embedding.SEMANTIC_DOC_ID) or {}).get("meta") or {}
    rd = store.get(rollup.META_ID) or {}
    specs = _specs()
    enabled = sum(1 for x in specs if x.get("enabled", True))
    disabled = len(specs) - enabled

    def age_note(ms):
        if not ms:
            return "never"
        mins = max(0, (now - int(ms)) // 60000)
        return f"{mins}m ago" if mins < 60 else f"{mins // 60}h ago"

    def coverage_entry(label, used, total, pending):
        return {
            "label": label,
            "value": f"{used:,} / {total:,}",
            "note": f"{pending:,} pending",
            "pct": round(used / total * 100) if total else 100,
            "state": "ok" if not pending else "warn",
        }

    specs_total = enabled + disabled
    readiness = [
        coverage_entry("IVS Coverage", ivs["scored"], ivs["observations"], ivs["pending"]),
        coverage_entry("Enrichment Coverage", enrich["enriched"], enrich["observations"], enrich["pending"]),
        {"label": "Cluster", "value": f"{int(cd.get('n') or 0):,} obs",
         "note": age_note(cd.get("updated_at_ms")), "state": _readiness_state(cd.get("updated_at_ms"), now)},
        {"label": "Semantic Atlas", "value": f"{int(sd.get('n') or 0):,} obs",
         "note": age_note(sd.get("updated_at_ms")), "state": _readiness_state(sd.get("updated_at_ms"), now)},
        {"label": "Rollup", "value": "Current",
         "note": age_note(rd.get("updated_ms")), "state": _readiness_state(rd.get("updated_ms"), now)},
        {"label": "Source", "value": f"{enabled:,} enabled",
         "note": f"{disabled:,} disabled",
         "pct": round(enabled / specs_total * 100) if specs_total else 100,
         "state": "ok" if not disabled else "warn"},
    ]

    return {
        "generated_at": now_iso(),
        "source": "ctes",
        "summary": {
            "handles": len(handles),
            "running": tasks_blob["summary"].get("running", 0),
            "pending": tasks_blob["summary"].get("pending", 0),
            "failed": sum(h["failed"] for h in handles),
            "ivs_pending": ivs["pending"],
            "enrich_pending": enrich["pending"],
        },
        "handles": handles,
        "readiness": readiness,
    }


@app.route("/api/self/tasks", methods=["GET"])
def get_self_tasks():
    """WOS's view of its own CTES queue — no generated fixtures."""
    try:
        return jsonify(_self_tasks_blob())
    except ctes_client.CtesError as exc:
        return jsonify({"error": str(exc), "source": "ctes"}), 503


@app.route("/api/self/execution", methods=["GET"])
def get_self_execution():
    """Handler projection + derived-data readiness for WOS's delegated work."""
    try:
        return jsonify(_self_execution_blob())
    except ctes_client.CtesError as exc:
        return jsonify({"error": str(exc), "source": "ctes"}), 503


# ── UI ───────────────────────────────────────────────────────────────────────
@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.route("/<path:path>")
def static_files(path):
    return send_from_directory(app.static_folder, path)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5010, debug=True)
