"""Incremental corpus rollups — the analytics write path.

The corpus is append-mostly and the dashboard asks the same questions about it
every few seconds. Recomputing those answers by tokenising every document per
request does not scale past a few thousand items (10.9 s at 5.7k, measured), so
the aggregation happens **once per document, at write time**, into buckets:

``ROLL-H-2026-12-11T04``  one hour  (kept 48 h)
``ROLL-D-2026-12-11``     one day   (kept 90 d)
``ROLL-ALL``              lifetime totals

A bucket carries everything the analytics blob needs: counts per source and
type, tone (sum + pos/neu/neg), regions, term counts, bigram counts and
co-occurrence pairs. ``/api/analytics?hours=H`` then reads only the buckets in
the window — one ``_all_docs`` range per granularity — and merges counters.

Cost per ingest batch: one read + one write per touched bucket (1–3), not a
corpus scan. Cost per request: two range reads and a few counter merges.

The bucket format is versioned; ``ensure()`` rebuilds from the corpus when the
``ROLL-ALL`` document is missing or its ``v`` differs, which is also what the
``--rebuild`` CLI flag does explicitly.
"""
from __future__ import annotations

import os
import sys
import threading
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from wos import analytics

ROLL_VERSION = 2
HOUR_KEEP_MS = 48 * 3_600_000
DAY_KEEP_MS = 90 * 86_400_000
TERM_CAP = 2_500          # per bucket; the UI shows 100
BIGRAM_CAP = 1_200
PAIR_CAP = 1_500
# ROLL-ALL accumulates every day, so it gets looser caps — a CouchDB
# ``max_document_size`` of 8 MB is easy to hit with an uncapped lifetime map.
ALL_CAPS = (12_000, 5_000, 6_000)
# Hour buckets are read on every 7d/30d request just for "last 24h" figures, so
# they stay small: no pair graph (that comes from the day buckets), short term
# and bigram lists.
HOUR_CAPS = (1_200, 300, 0)
HOUR_LOOKBACK_MS = 26 * 3_600_000

ALL_ID = "ROLL-ALL"
META_ID = "ROLL-META"

# Ingest and rebuild must not interleave: a rebuild deletes the buckets, and an
# ingest landing in that window would be overwritten by the snapshot. The lock
# is per process, so run the CLI with poll generation paused (see the module doc).
_LOCK = threading.Lock()


def _dt(ms: int) -> datetime:
    return datetime.fromtimestamp((ms or 0) / 1000, tz=timezone.utc)


def hour_key(ms: int) -> str:
    return _dt(ms).strftime("%Y-%m-%dT%H")


def day_key(ms: int) -> str:
    return _dt(ms).strftime("%Y-%m-%d")


def hour_id(ms: int) -> str:
    return "ROLL-H-" + hour_key(ms)


def day_id(ms: int) -> str:
    return "ROLL-D-" + day_key(ms)


def _new_doc(doc_id: str, granularity: str, key: str) -> dict:
    doc = {"id": doc_id, "doc_type": "rollup", "granularity": granularity,
           "bucket": key, "v": ROLL_VERSION}
    doc.update(analytics.empty_bucket())
    return doc


def _caps(doc_id: str) -> tuple[int, int, int]:
    if doc_id == ALL_ID:
        return ALL_CAPS
    if doc_id.startswith("ROLL-H-"):
        return HOUR_CAPS
    return (TERM_CAP, BIGRAM_CAP, PAIR_CAP)


def _cap(mapping: dict, cap: int) -> None:
    if len(mapping) <= cap:
        return
    keep = sorted(mapping.items(), key=lambda kv: (-kv[1], kv[0]))[:cap]
    mapping.clear()
    mapping.update(keep)


def revision(store) -> int:
    """Monotonic counter bumped by every rollup write (cache key, cross-process)."""
    return int((store.get(META_ID) or {}).get("rev") or 0)


def _bump_meta(store, now_ms: int) -> None:
    meta = store.get(META_ID) or {"id": META_ID, "doc_type": "rollup_meta", "rev": 0}
    meta["rev"] = int(meta.get("rev") or 0) + 1
    meta["updated_ms"] = now_ms
    store.put(meta)


def apply_docs(docs, lexicon, store, now_ms: int = 0) -> int:
    """Fold newly written observations into their buckets.

    Returns the number of bucket documents written. Called from the ingest
    path, so a poll of 20 items costs 2–3 reads and 2–3 writes.
    """
    if not docs:
        return 0
    with _LOCK:
        return _apply_docs_locked(docs, lexicon, store, now_ms)


def _apply_docs_locked(docs, lexicon, store, now_ms: int = 0) -> int:
    now = now_ms or int(datetime.now(timezone.utc).timestamp() * 1000)
    # A version bump must not be satisfied by an ingest that lands first and
    # writes a v2 ROLL-ALL containing only that one batch. If the stored
    # aggregate is an older schema, rebuild the whole corpus here (the new
    # documents are already in the store).
    all_doc = store.get(ALL_ID)
    if not all_doc or all_doc.get("v") != ROLL_VERSION:
        return _rebuild_locked(store, lexicon, now)["buckets"]
    hour_cut = now - HOUR_KEEP_MS
    touched: dict[str, dict] = {}
    meta: dict[str, tuple] = {}
    for o in docs:
        if o.get("doc_type") != "observation":
            continue
        pub = o.get("observed_at_ms") or 0
        cap = o.get("captured_at_ms") or 0
        ms = min(pub, cap) if (pub and cap) else (cap or pub or 0)
        if not ms:                       # undated items only count for the lifetime bucket
            targets = [(ALL_ID, "all", "all")]
        else:
            targets = [(day_id(ms), "day", day_key(ms)),
                       (ALL_ID, "all", "all")]
            if ms >= hour_cut:
                targets.append((hour_id(ms), "hour", hour_key(ms)))
        for doc_id, gran, key in targets:
            bucket = touched.get(doc_id)
            if bucket is None:
                bucket = analytics.empty_bucket()
                touched[doc_id] = bucket
                meta[doc_id] = (gran, key)
            analytics.acc_doc(bucket, o, lexicon)

    written = 0
    for doc_id, inc in touched.items():
        gran, key = meta[doc_id]
        doc = store.get(doc_id) or _new_doc(doc_id, gran, key)
        if doc.get("v") != ROLL_VERSION:
            doc = _new_doc(doc_id, gran, key)
        analytics.merge_into(doc, inc)
        tcap, bcap, pcap = _caps(doc_id)
        _cap(doc.get("terms") or {}, tcap)
        _cap(doc.get("bigrams") or {}, bcap)
        if pcap:
            _cap(doc.get("pairs") or {}, pcap)
        else:
            doc["pairs"] = {}
        doc["v"] = ROLL_VERSION
        store.put(doc)
        written += 1
    if written:
        _bump_meta(store, now)
    return written


def load_window(store, hours: float, now_ms: int = 0) -> dict:
    """Merge the buckets covering ``hours`` (0 = all time)."""
    now = now_ms or int(datetime.now(timezone.utc).timestamp() * 1000)
    if hours and hours <= 48:
        granularity = "hour"
    else:
        granularity = "day"

    hour_start = now - min(HOUR_KEEP_MS, max(hours * 3_600_000 if hours else 0,
                                             HOUR_LOOKBACK_MS))
    hour_docs = store.docs_range(hour_id(hour_start), hour_id(now) + "\uffff")
    if hours:
        day_docs = store.docs_range(day_id(now - min(hours, 90 * 24) * 3_600_000),
                                    day_id(now) + "\uffff")
    else:
        # all time: every day bucket that still exists (old ones are pruned;
        # ROLL-ALL keeps the exact lifetime totals either way)
        day_docs = store.docs_range("ROLL-D-", "ROLL-D-\uffff")

    hours_map = {d.get("bucket"): d for d in hour_docs
                 if d.get("doc_type") == "rollup" and d.get("granularity") == "hour"}
    days_map = {d.get("bucket"): d for d in day_docs
                if d.get("doc_type") == "rollup" and d.get("granularity") == "day"}

    if granularity == "hour":
        cutoff = now - (hours * 3_600_000 if hours else HOUR_KEEP_MS)
        hours_map = {k: v for k, v in hours_map.items()
                     if k >= hour_key(cutoff)}
    elif hours:
        cutoff = now - hours * 3_600_000
        days_map = {k: v for k, v in days_map.items() if k >= day_key(cutoff)}

    if hours:
        totals = analytics.empty_bucket()
        for bucket in (hours_map if granularity == "hour" else days_map).values():
            analytics.merge_into(totals, bucket)
    else:
        totals = store.get(ALL_ID) or analytics.empty_bucket()

    return analytics.make_window(
        {k: _clean_bucket(v) for k, v in hours_map.items()},
        {k: _clean_bucket(v) for k, v in days_map.items()},
        dict(totals), granularity)


def _clean_bucket(doc: dict) -> dict:
    """Strip the document meta so the bucket shape is uniform."""
    out = dict(doc)
    for k in ("id", "doc_type", "granularity", "bucket", "v", "_id", "_rev"):
        out.pop(k, None)
    return out


def prune(store, now_ms: int = 0) -> int:
    """Drop buckets past their retention window (hour 48 h, day 90 d)."""
    now = now_ms or int(datetime.now(timezone.utc).timestamp() * 1000)
    removed = 0
    for doc in store.docs_range("ROLL-H-", "ROLL-H-\uffff"):
        key = doc.get("bucket") or ""
        if key and key < hour_key(now - HOUR_KEEP_MS):
            store.delete(doc["id"])
            removed += 1
    for doc in store.docs_range("ROLL-D-", "ROLL-D-\uffff"):
        key = doc.get("bucket") or ""
        if key and key < day_key(now - DAY_KEEP_MS):
            store.delete(doc["id"])
            removed += 1
    if removed:
        _bump_meta(store, now)
    return removed


def rebuild(store, lexicon, now_ms: int = 0) -> dict:
    """Recompute every bucket from the corpus (one-off / version bump).

    Hours are only rebuilt for the retention window; older items go to their
    day bucket, so a 90-day corpus does not create 2,000 hour documents.
    """
    now = now_ms or int(datetime.now(timezone.utc).timestamp() * 1000)
    with _LOCK:
        return _rebuild_locked(store, lexicon, now)


def _rebuild_locked(store, lexicon, now: int) -> dict:
    for doc in store.docs_range("ROLL-", "ROLL-\uffff"):
        store.delete(doc["id"])

    obs = [d for d in store.all() if d.get("doc_type") == "observation"]
    hours: dict[str, dict] = {}
    days: dict[str, dict] = {}
    alltime = analytics.empty_bucket()
    hour_cut = now - HOUR_KEEP_MS
    for o in obs:
        pub = o.get("observed_at_ms") or 0
        cap = o.get("captured_at_ms") or 0
        ms = min(pub, cap) if (pub and cap) else (cap or pub or 0)
        analytics.acc_doc(alltime, o, lexicon)
        if not ms:
            continue
        # Only the retention window gets day buckets; anything older is
        # already counted exactly in ROLL-ALL, so a backfilled 2014 paper does
        # not create a decade of empty buckets.
        if ms >= now - DAY_KEEP_MS:
            analytics.acc_doc(days.setdefault(day_key(ms), analytics.empty_bucket()), o, lexicon)
        if ms >= hour_cut:
            analytics.acc_doc(hours.setdefault(hour_key(ms), analytics.empty_bucket()), o, lexicon)

    written = 0
    for key, bucket in hours.items():
        doc = _new_doc("ROLL-H-" + key, "hour", key)
        analytics.merge_into(doc, bucket)
        tcap, bcap, pcap = _caps(doc["id"])
        _cap(doc["terms"], tcap)
        _cap(doc["bigrams"], bcap)
        if pcap:
            _cap(doc["pairs"], pcap)
        else:
            doc["pairs"] = {}
        store.put(doc)
        written += 1
    for key, bucket in days.items():
        doc = _new_doc("ROLL-D-" + key, "day", key)
        analytics.merge_into(doc, bucket)
        store.put(doc)
        written += 1
    _bump_meta(store, now)
    all_doc = _new_doc(ALL_ID, "all", "all")
    analytics.merge_into(all_doc, alltime)
    tcap, bcap, pcap = _caps(ALL_ID)
    _cap(all_doc["terms"], tcap)
    _cap(all_doc["bigrams"], bcap)
    _cap(all_doc["pairs"], pcap)
    store.put(all_doc)
    written += 1
    return {"docs": len(obs), "buckets": written,
            "hours": len(hours), "days": len(days)}


def ensure(store, lexicon) -> bool:
    """Build the rollups once if they are missing or from another version."""
    doc = store.get(ALL_ID)
    if doc and doc.get("v") == ROLL_VERSION:
        return False
    result = rebuild(store, lexicon)
    print(f"[wos] rollups rebuilt: {result}")
    return True
