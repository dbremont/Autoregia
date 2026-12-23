"""ACMS — the monitoring engine.

Three loops, one store:

* **sampler** — every ``sample_interval_s`` reads the resource collectors
  into an in-process ring buffer (fine detail, last hour) and folds the
  previous minute into one CouchDB rollup document per metric per hour.
* **checker** — runs each due target's probe, records the probe, folds it
  into that target's daily availability counter, and drives the status
  machine / incident lifecycle.
* **cluster** — every ``node_interval_s`` evaluates each declared node from
  three inputs (its container, its child checks, its dependencies), records a
  node probe and opens *one* node incident. While a node incident is open its
  children collapse under it (``caused_by``), so a container restart reads as
  one root cause instead of a dozen red cards.

Retention is deliberately asymmetric: raw probes are kept per entity for
detail, fine-grained series live only in memory, and history beyond an
hour comes from the one-document-per-metric-per-hour rollups. A monitor
sharing a disk it is monitoring must not be the reason the disk fills.

The store is injected, so the engine is testable without CouchDB.
"""
from __future__ import annotations

import sys
import threading
import time
import uuid
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import collectors
import nodes as node_lib
import probes

STATUSES = ("up", "degraded", "down", "unknown")
DEGRADED_STATUSES = ("degraded", "down")

DEFAULTS = {
    "sample_interval_s": 10,
    "node_interval_s": 20,
    "probe_history": 120,
    "rollup_days": 7,
    "series_minutes": 60,
    "log_retention_days": 3,
}

AVAILABILITY_FLUSH_S = 300
RETENTION_SWEEP_S = 3600
# Node documents are rewritten every node cycle, so keep their embedded
# recent-probe history compact (targets stay at the configurable limit).
NODE_PROBE_HISTORY = 20


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def now_ms():
    return int(time.time() * 1000)


def new_id(prefix):
    return f"{prefix}-{uuid.uuid4().hex[:10].upper()}"


def new_audit_id(stamp_ms=None):
    """Time-ordered audit id so a time-range scan sorts by primary key."""
    stamp = datetime.fromtimestamp((stamp_ms or now_ms()) / 1000, timezone.utc)
    return f"AUD-{stamp.strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:6].upper()}"


def utc_date(ts_ms=None):
    return datetime.fromtimestamp((ts_ms or now_ms()) / 1000, timezone.utc).strftime("%Y-%m-%d")


def utc_hour(ts_ms=None):
    return datetime.fromtimestamp((ts_ms or now_ms()) / 1000, timezone.utc).strftime("%Y%m%d%H")


def utc_minute(ts_ms=None):
    return datetime.fromtimestamp((ts_ms or now_ms()) / 1000, timezone.utc).strftime("%M")


def verdict(result):
    """Map a probe result to a status."""
    if result.get("skip"):
        return "unknown"
    if not result.get("ok"):
        return "down"
    return "degraded" if result.get("degraded") else "up"


def _issues(probe_doc):
    """A degraded probe's first threshold message, for the incident title line."""
    issues = (probe_doc.get("detail") or {}).get("issues") or []
    return issues[0] if issues else None


class Monitor:
    def __init__(self, store, settings, *, context, logger=None, docker=None,
                 lease=None):
        self.store = store
        self.settings = settings or {}
        self.context = context or {}
        self.log = logger or (lambda msg: print(f"[acms] {msg}", file=sys.stderr, flush=True))
        self.docker = docker
        self.lease = lease

        self.series = {}
        self.latest = {}
        self.node_series = {}
        self._minute = {"key": None, "values": {}}
        self._inflight = set()
        self._scheduled_until = {}
        self._cache = {}
        self._cache_lock = threading.Lock()
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._threads = []
        self._executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="acms-probe")

        self._availability_pending = {}
        self._availability_lock = threading.Lock()
        self._availability_last_flush_ms = 0
        self._retention_hour = None
        self._retention_lock = threading.Lock()
        self._legacy_probes_checked = False

        self.last_sample_ms = 0
        self.last_check_ms = 0
        self.last_node_check_ms = 0
        self.sample_count = 0
        self.check_count = 0
        self.node_check_count = 0
        self.last_error = None

    # ── lifecycle ──────────────────────────────────────────────────────────
    def start(self):
        if self._threads and any(t.is_alive() for t in self._threads):
            return
        self._stop.clear()
        # Seed the readings before the first check, so gauge targets bind to a
        # real number instead of reporting a missing metric.
        try:
            self.sample_once()
        except Exception as exc:
            self.log(f"initial sample failed: {type(exc).__name__}: {exc}")
        sampler = threading.Thread(target=self._loop, args=(self.sample_once, "sampler"),
                                   name="acms-sampler", daemon=True)
        checker = threading.Thread(target=self._loop, args=(self.check_once, "checker"),
                                   name="acms-checker", daemon=True)
        cluster = threading.Thread(target=self._loop, args=(self.check_nodes, "cluster"),
                                   name="acms-cluster", daemon=True)
        self._threads = [sampler, checker, cluster]
        for thread in self._threads:
            thread.start()

    def stop(self):
        self._stop.set()

    def running(self):
        return bool(self._threads) and any(t.is_alive() for t in self._threads)

    def _loop(self, step, name):
        # Under the Werkzeug reloader the parent process imports this module
        # before spawning the child and exiting. A short settle delay means the
        # parent's threads never get to write a reading (and never record a
        # spurious "connection refused" at startup).
        self._stop.wait(2.5)
        while not self._stop.is_set():
            if self.lease is not None and not self.lease.hold():
                self._stop.wait(self.lease.retry_s)
                continue
            try:
                step()
            except Exception as exc:  # the monitor survives its own faults
                self.last_error = f"{name}: {type(exc).__name__}: {exc}"
                self.log(self.last_error)
            if name == "sampler":
                self._housekeeping()
            self._stop.wait(1.0)

    # ── entity cache ───────────────────────────────────────────────────────
    def _cached_find(self, doc_type, ttl_s=30.0):
        """Short-lived read cache; writes update it via ``_cache_update``.

        The monitor loops tick every second, so a 5s TTL turned every idle
        second into a Mango query and a wave of index updates. API mutations
        invalidate the matching cache explicitly (``invalidate_cache``).
        """
        now = now_ms()
        with self._cache_lock:
            entry = self._cache.get(doc_type)
            if entry and now - entry["at"] < ttl_s * 1000:
                return [dict(d) for d in entry["docs"]]
        docs = self.store.find({"type": doc_type})
        with self._cache_lock:
            self._cache[doc_type] = {"at": now, "docs": docs}
        return [dict(d) for d in docs]

    def _cache_update(self, doc):
        if not doc or not doc.get("id"):
            return
        doc_type = doc.get("type")
        with self._cache_lock:
            entry = self._cache.get(doc_type)
            if not entry:
                return
            docs = entry["docs"]
            for i, current in enumerate(docs):
                if current.get("id") == doc["id"]:
                    docs[i] = dict(doc)
                    return
            docs.append(dict(doc))

    def invalidate_cache(self, doc_type=None):
        with self._cache_lock:
            if doc_type:
                self._cache.pop(doc_type, None)
            else:
                self._cache.clear()
        self._scheduled_until.clear()

    def _housekeeping(self):
        stamp = now_ms()
        try:
            self._maybe_flush_availability(stamp)
        except Exception as exc:
            self.log(f"availability flush failed: {type(exc).__name__}: {exc}")
        hour = utc_hour(stamp)
        if self._retention_hour == hour:
            return
        if not self._retention_lock.acquire(blocking=False):
            return
        try:
            if self._retention_hour != hour:
                self._retention_hour = hour
                self.run_retention(stamp)
        finally:
            self._retention_lock.release()

    def setting(self, key):
        try:
            value = self.settings.get(key)
            return value if value is not None else DEFAULTS.get(key)
        except Exception:
            return DEFAULTS.get(key)

    @property
    def disk_paths(self):
        paths = (self.settings or {}).get("disk_paths")
        return paths if isinstance(paths, list) and paths else [
            {"alias": "root", "path": "/"}]

    # ── sampling ───────────────────────────────────────────────────────────
    def sample_once(self):
        interval = float(self.setting("sample_interval_s") or 10)
        if self.last_sample_ms and now_ms() - self.last_sample_ms < interval * 1000:
            return
        values = collectors.sample(self.disk_paths)
        if not values:
            return
        stamp = now_ms()
        maxlen = int(self.setting("series_minutes") or 60) * 60 // max(int(interval), 1) + 5
        with self._lock:
            for key, value in values.items():
                if not isinstance(value, (int, float)):
                    continue
                series = self.series.setdefault(key, deque(maxlen=maxlen))
                series.append([stamp, round(float(value), 2)])
                self.latest[key] = [stamp, round(float(value), 2)]
                self._minute["values"].setdefault(key, []).append(float(value))
        self.last_sample_ms = stamp
        self.sample_count += 1
        self.context["metrics"] = {k: v[1] for k, v in self.latest.items()}
        self._rollup_tick(stamp)

    def _bulk_put(self, docs):
        if hasattr(self.store, "bulk_put"):
            return self.store.bulk_put(docs)
        for doc in docs:
            self.store.put(doc)
        return len(docs)

    def _get_many(self, ids):
        if hasattr(self.store, "get_many"):
            return self.store.get_many(ids)
        out = {}
        for doc_id in ids:
            doc = self.store.get(doc_id)
            if doc:
                out[doc_id] = doc
        return out

    def _find_ids(self, selector, limit=500):
        if hasattr(self.store, "find_ids"):
            return self.store.find_ids(selector, limit=limit)
        return [d["id"] for d in self.store.find(selector)[:limit]
                if d.get("id")]

    def _purge_many(self, ids):
        if hasattr(self.store, "purge_many"):
            return self.store.purge_many(ids)
        return sum(1 for doc_id in ids if self.store.delete(doc_id))

    def _rollup_tick(self, stamp):
        """Fold each completed minute into its hourly CouchDB documents."""
        minute = utc_minute(stamp)
        if self._minute["key"] is None:
            self._minute["key"] = minute
            return
        if minute == self._minute["key"]:
            return
        key, values = self._minute["key"], self._minute["values"]
        self._minute = {"key": minute, "values": {}}
        hour = utc_hour(stamp)
        docs = {}
        for metric, samples in values.items():
            if not samples:
                continue
            doc_id = f"MR-{metric}-{hour}"
            doc = docs.get(doc_id) or {
                "id": doc_id, "type": "metric_rollup", "metric": metric,
                "hour": hour, "bucket_ts": stamp - (stamp % 3_600_000),
                "minutes": {},
            }
            doc["minutes"][key] = [round(sum(samples) / len(samples), 2),
                                   round(min(samples), 2), round(max(samples), 2)]
            doc["updated_at"] = now()
            docs[doc_id] = doc
        if not docs:
            return
        # A minute belongs to an hourly rollup document that may already exist
        # from earlier minutes in the same hour: load those in one batched read
        # and merge their minute buckets before the bulk upsert.
        existing = self._get_many(list(docs))
        payload = []
        for doc_id, doc in docs.items():
            prior = existing.get(doc_id)
            if prior:
                merged = dict(prior.get("minutes") or {})
                merged.update(doc.get("minutes") or {})
                doc["minutes"] = merged
                doc["updated_at"] = now()
            payload.append(doc)
        try:
            self._bulk_put(payload)
        except Exception as exc:
            self.log(f"rollup write failed: {type(exc).__name__}: {exc}")

    def _purge_selector(self, selector, batch=500):
        purged = 0
        for _ in range(10_000):
            try:
                ids = self._find_ids(selector, limit=batch)
            except Exception as exc:
                self.log(f"retention query failed: {type(exc).__name__}: {exc}")
                break
            if not ids:
                break
            try:
                purged += self._purge_many(ids) if hasattr(self.store, "purge_many") \
                    else self._delete_many(ids)
            except Exception as exc:
                self.log(f"retention purge failed: {type(exc).__name__}: {exc}")
                break
            if len(ids) < batch:
                break
        return purged

    def _delete_many(self, ids):
        return sum(1 for doc_id in ids if self.store.delete(doc_id))

    def _purge_legacy_probes(self, batch=500):
        if self._legacy_probes_checked:
            return 0
        purged = 0
        for _ in range(10_000):
            try:
                ids = self.store.ids_range("PRB-", "PRB-\uffff")
            except Exception as exc:
                self.log(f"probe retention query failed: {type(exc).__name__}: {exc}")
                return purged
            ids = ids[:batch]
            if not ids:
                self._legacy_probes_checked = True
                break
            try:
                if hasattr(self.store, "purge_many"):
                    purged += self.store.purge_many(ids)
                else:
                    purged += self._delete_many(ids)
            except Exception as exc:
                self.log(f"probe retention purge failed: {type(exc).__name__}: {exc}")
                break
            if len(ids) < batch:
                self._legacy_probes_checked = True
                break
        return purged

    def run_retention(self, stamp=None):
        """Prune logs older than ``log_retention_days`` (default 3 days).

        Covers audit entries, metric rollups, resolved incidents, legacy
        ``PRB-*`` probe documents, daily availability counters beyond
        ``rollup_days``, and embedded ``recent`` probe histories on entities.
        Open incidents and current entity documents are never touched.
        """
        stamp = int(stamp or now_ms())
        days = max(1, int(self.setting("log_retention_days") or 3))
        cutoff_ms = stamp - days * 86400000
        cutoff_iso = datetime.fromtimestamp(
            cutoff_ms / 1000, timezone.utc).isoformat(timespec="seconds"
        ).replace("+00:00", "Z")
        counts = {"audit": 0, "metric_rollup": 0, "incident": 0,
                  "probes": 0, "availability": 0, "recent_trimmed": 0}
        steps = [
            ("audit", {"type": "audit", "ts": {"$lt": cutoff_iso}}),
            ("metric_rollup", {"type": "metric_rollup",
                               "bucket_ts": {"$lt": cutoff_ms}}),
            ("incident", {"type": "incident", "state": "resolved",
                          "resolved_at": {"$lt": cutoff_iso}}),
        ]
        for name, selector in steps:
            counts[name] = self._purge_selector(selector)
        counts["probes"] = self._purge_legacy_probes()
        rollup_days = max(1, int(self.setting("rollup_days") or 7))
        availability_cutoff = utc_date(stamp - rollup_days * 86400000)
        counts["availability"] = self._purge_selector(
            {"type": "availability", "date": {"$lt": availability_cutoff}})
        # Trim embedded recent probe histories (they are bounded on write;
        # this catches entities that stopped probing before the cutoff).
        keep = max(1, int(self.setting("probe_history") or 120))
        try:
            entities = (self.store.find({"type": "target"})
                        + self.store.find({"type": "node"}))
        except Exception:
            entities = []
        changed = []
        for entity in entities:
            recent = list(entity.get("recent") or [])
            kept = [p for p in recent
                    if int(p.get("ts_ms") or 0) >= cutoff_ms][:keep]
            if len(kept) != len(recent):
                counts["recent_trimmed"] += len(recent) - len(kept)
                entity["recent"] = kept
                changed.append(entity)
        if changed:
            try:
                self._bulk_put(changed)
            except Exception as exc:
                self.log(f"recent trim failed: {type(exc).__name__}: {exc}")
        self.invalidate_cache()
        return counts

    # ── checks ─────────────────────────────────────────────────────────────
    def check_once(self):
        stamp = now_ms()
        self.last_check_ms = stamp
        self.check_count += 1
        try:
            targets = [t for t in self._cached_find("target")
                       if t.get("enabled", True)]
        except Exception as exc:
            self.last_error = f"target read failed: {type(exc).__name__}: {exc}"
            return
        for target in targets:
            tid = target.get("id")
            if not tid or tid in self._inflight:
                continue
            interval = int(target.get("interval_s") or 60) * 1000
            if self._scheduled_until.get(tid, 0) > stamp:
                continue
            if int(target.get("last_probe_ms") or 0) + interval > stamp:
                continue
            self._scheduled_until[tid] = stamp + interval
            self._inflight.add(tid)
            try:
                self._executor.submit(self._probe_target, target)
            except RuntimeError:  # interpreter shutting down
                self._inflight.discard(tid)
                return

    def _probe_target(self, target):
        try:
            result = probes.run(target, self.context)
            self.record(target, result, triggered_by="monitor")
        except Exception as exc:
            self.log(f"probe crashed: {type(exc).__name__}: {exc}")
        finally:
            self._inflight.discard(target.get("id"))

    # ── cluster ────────────────────────────────────────────────────────────
    def check_nodes(self, force=False):
        """Evaluate every declared node: container + child checks + dependencies."""
        stamp = now_ms()
        interval = float(self.setting("node_interval_s") or 20)
        if (not force and self.last_node_check_ms
                and stamp - self.last_node_check_ms < interval * 1000):
            return []
        self.last_node_check_ms = stamp
        self.node_check_count += 1
        try:
            nodes = [n for n in self._cached_find("node")
                     if n.get("enabled", True)]
        except Exception as exc:
            self.last_error = f"node read failed: {type(exc).__name__}: {exc}"
            return []
        if not nodes:
            return []

        docker_available = bool(self.docker and self.docker.available())
        containers = self.docker.containers() if docker_available else {}
        targets = self._cached_find("target")
        by_node = defaultdict(list)
        for target in targets:
            by_node[target.get("node")].append(target)

        # First pass: the container half, so dependencies can read each other.
        readings = {}
        for node in nodes:
            readings[node["id"]] = self._container_reading(node, containers,
                                                           docker_available)
        results = []
        required = {n["id"]: n.get("required", True) for n in nodes}
        for node in nodes:
            container_status, detail, stats = readings[node["id"]]
            # An optional member going down must not degrade the nodes that
            # merely share the host with it (app Redis is optional by design).
            dependency_map = {node_id: readings.get(node_id, ("unknown",))[0]
                              for node_id in node.get("depends_on") or []
                              if required.get(node_id, True)}
            dependency_status, dependency_detail = node_lib.dependency_verdict(
                {k: v for k, v in dependency_map.items() if k in readings})
            service_status, counts, failing, degraded = node_lib.service_verdict(
                by_node.get(node["id"], []))
            own = node_lib.own_verdict(container_status, dependency_status,
                                       has_container=bool(node.get("container")))
            final = node_lib.node_verdict(container_status, service_status,
                                          dependency_status,
                                          has_container=bool(node.get("container")))
            detail.update({
                "own_status": own,
                "service": counts,
                "checks_failing": failing,
                "checks_degraded": degraded,
                "dependencies": dependency_detail,
            })
            results.append((node, final, own, detail, stats))

        for node, final, own, detail, stats in results:
            self._record_node(node, final, own, detail, stats)
        return results

    def _container_reading(self, node, containers, docker_available):
        """``(status, detail, stats)`` for the container half of a node."""
        container = node.get("container") or ""
        record = containers.get(container) if container else None
        detail = {
            "container": record,
            "docker_available": docker_available,
            "container_reason": None,
        }
        if not container:
            return None, detail, None
        if not docker_available:
            reason = (self.docker.unavailable_reason() if self.docker
                      else "docker view not configured")
            detail["container_reason"] = reason
            return "unknown", detail, None
        status, reason = node_lib.container_verdict(record, docker_available=True)
        detail["container_reason"] = reason
        stats = None
        if record and record.get("running"):
            stats = self.docker.stats(container)
        return status, detail, stats

    def _record_node(self, node, status, own, detail, stats):
        errors = []
        if detail.get("container_reason"):
            errors.append(detail["container_reason"])
        if detail.get("checks_failing"):
            errors.append("checks failing: " + ", ".join(detail["checks_failing"][:4]))
        if (detail.get("dependencies") or {}).get("down"):
            errors.append("dependency down: " + ", ".join(detail["dependencies"]["down"]))
        result = {
            "ok": status in ("up", "degraded"),
            "degraded": status == "degraded",
            "skip": status == "unknown",
            "latency_ms": None,
            "detail": detail,
            "error": "; ".join(errors) or None,
        }
        probe_doc = self.record(node, result, triggered_by="cluster", extra_fields={
            "stats": stats or {},
            "container_state": detail.get("container"),
        })
        # The persisted status is what the node reports; the incident lifecycle
        # follows the node's *own* health so a failing child check cannot keep
        # its own symptom suppressed forever.
        self._node_incident_step(node["id"], own, probe_doc)
        if stats:
            with self._lock:
                series = self.node_series.setdefault(node["id"], deque(maxlen=360))
                series.append({
                    "ts": now_ms(),
                    "cpu": stats.get("cpu_percent"),
                    "mem": stats.get("mem_used_mb"),
                    "mem_percent": stats.get("mem_percent"),
                })

    def _node_incident_step(self, node_id, own, probe_doc):
        node = self.store.get(node_id)
        if not node:
            return
        previous = node.get("own_status") or "unknown"
        raw_ok = int(node.get("own_ok") or 0)
        ok_count = min(raw_ok + 1, 2) if own == "up" else 0
        effective = own
        if own == "up" and previous in DEGRADED_STATUSES and ok_count < 2:
            effective = previous  # a single good reading is not a recovery
        changed = (effective != previous or ok_count != raw_ok
                   or not node.get("own_status"))
        node["own_status"] = effective
        node["own_ok"] = ok_count
        if effective != previous:
            node["own_status_since"] = probe_doc["ts"]
        if changed:
            try:
                self.store.put(node)
                self._cache_update(node)
            except Exception:
                pass

        if effective in DEGRADED_STATUSES:
            incident = self._open_incident(node, effective, probe_doc, "node")
            if incident:
                self._suppress_children(node, incident)
            if effective != previous:
                self.audit("node.degraded" if effective == "degraded" else "node.down",
                           "node", node_id,
                           f"{node.get('name') or node_id} is {effective}",
                           {"error": probe_doc.get("error"), "previous": previous,
                            "own_status": effective})
        elif effective == "up" and previous in DEGRADED_STATUSES:
            self._resolve_incidents(node, probe_doc, "node")
            self._release_children(node_id)
            self.audit("node.recovered", "node", node_id,
                       f"{node.get('name') or node_id} recovered",
                       {"previous": previous})

    def node_history(self, node_id):
        with self._lock:
            return list(self.node_series.get(node_id, []))

    def cluster_payload(self):
        nodes = [dict(n) for n in self._cached_find("node")]
        targets = self._cached_find("target")
        by_node = defaultdict(list)
        for target in targets:
            by_node[target.get("node")].append(target)
        nodes.sort(key=lambda n: ((n.get("role") or ""), (n.get("name") or "")))
        for node in nodes:
            node.pop("recent", None)
            children = by_node.get(node["id"], [])
            _, counts, failing, degraded = node_lib.service_verdict(children)
            node["checks"] = {"total": len(children),
                              "enabled": sum(1 for c in children if c.get("enabled", True)),
                              **counts}
            node["checks_failing"] = failing
            node["checks_degraded"] = degraded
        posture, counts = node_lib.posture(nodes)
        incidents = [i for i in self.store.find({"type": "incident", "state": "open"})]
        attention = [i for i in incidents if not i.get("suppressed")]
        attention.sort(key=lambda i: (0 if i.get("severity") == "down" else 1,
                                      i.get("opened_at") or ""))
        return {
            "posture": posture,
            "nodes": nodes,
            "counts": counts,
            "attention": attention,
            "suppressed": len(incidents) - len(attention),
            "dependencies": [{"id": n["id"], "name": n.get("name"),
                              "depends_on": n.get("depends_on") or []} for n in nodes],
            "docker": self.docker.snapshot() if self.docker else
                      {"available": False, "reason": "docker view not configured"},
            "checked_ms": self.last_node_check_ms,
        }

    def record(self, target, result, triggered_by="manual", extra_fields=None):
        """Record one probe on the entity and advance status/incidents/audit.

        Works for a target and for a node: both are documents with an ``id``,
        a ``name`` and a status history. The difference is only in the audit
        vocabulary and the probe ``kind``. The probe is embedded in the
        entity's bounded ``recent`` array (newest first) — one in-place write
        instead of a per-probe document create/delete cycle.
        """
        stamp = now_ms()
        target = self.store.get(target["id"]) or dict(target)
        if extra_fields:
            target.update(extra_fields)
        entity_type = "node" if target.get("type") == "node" else "target"
        is_node = entity_type == "node"
        raw = verdict(result)
        status = self._stable_status(target, raw)

        probe_doc = {
            "id": f"PRB-{target['id']}-{stamp}",
            "type": "probe",
            "target_id": target["id"],
            "target_name": target.get("name") or target["id"],
            "entity_type": entity_type,
            "kind": "docker" if is_node else (target.get("kind") or "http"),
            "status": status,
            "raw_status": raw,
            "triggered_by": triggered_by,
            "ts_ms": stamp,
            "ts": now(),
            "latency_ms": result.get("latency_ms"),
            "ok": result.get("ok"),
            "degraded": result.get("degraded"),
            "error": result.get("error"),
            "detail": result.get("detail") or {},
        }

        previous = target.get("status") or "unknown"
        retention_days = max(1, int(self.setting("log_retention_days") or 3))
        cutoff_ms = stamp - retention_days * 86400000
        keep = max(1, int(self.setting("probe_history") or 120))
        if is_node:
            keep = min(keep, NODE_PROBE_HISTORY)
        recent = [p for p in (target.get("recent") or [])
                  if int(p.get("ts_ms") or 0) >= cutoff_ms]
        recent.insert(0, probe_doc)
        target.update({
            "status": status,
            "raw_status": raw,
            "last_probe_ms": stamp,
            "last_probe_at": probe_doc["ts"],
            "last_latency_ms": result.get("latency_ms"),
            "last_error": result.get("error"),
            "last_detail": result.get("detail") or {},
            "recent": recent[:keep],
            "updated_at": probe_doc["ts"],
        })
        target.pop("lease_until_ms", None)
        if status != previous:
            target["status_since"] = probe_doc["ts"]
        try:
            if raw == "down":
                target["consecutive_failures"] = int(target.get("consecutive_failures") or 0) + 1
                target["consecutive_ok"] = 0
            elif raw in ("up", "degraded"):
                target["consecutive_failures"] = 0
                target["consecutive_ok"] = int(target.get("consecutive_ok") or 0) + 1
            self.store.put(target)
            self._cache_update(target)
        except Exception as exc:
            self.log(f"target write failed: {type(exc).__name__}: {exc}")

        self._count_availability(target, status, result.get("latency_ms"), stamp)
        if not is_node:
            self._transition(target, previous, status, probe_doc, entity_type)
        return probe_doc

    def _stable_status(self, target, raw):
        """Damp flapping: failures and recoveries need consecutive readings."""
        previous = target.get("status") or "unknown"
        failures = int(target.get("consecutive_failures") or 0)
        oks = int(target.get("consecutive_ok") or 0)
        failure_threshold = max(1, int(target.get("failure_threshold") or 1))
        recovery_threshold = max(1, int(target.get("recovery_threshold") or 2))
        if raw == "unknown":
            # No reading (e.g. a gauge the sampler has not produced yet): hold
            # the last verdict rather than inventing a failure.
            return "unknown" if previous == "unknown" else previous
        if raw == "degraded":
            return "degraded"
        if raw == "down":
            return "down" if failures + 1 >= failure_threshold or previous not in ("up", "degraded") else previous
        # raw up
        if previous in DEGRADED_STATUSES and oks + 1 < recovery_threshold:
            return previous
        return "up"

    def _transition(self, target, previous, status, probe_doc, entity_type="target"):
        if status == previous:
            if status in DEGRADED_STATUSES:
                self._touch_incident(target, status, probe_doc)
            return
        if status in DEGRADED_STATUSES:
            incident = self._open_incident(target, status, probe_doc, entity_type)
            if entity_type == "node" and incident:
                self._suppress_children(target, incident)
            self.audit(f"{entity_type}.degraded" if status == "degraded"
                       else f"{entity_type}.down",
                       entity_type, target["id"],
                       f"{target.get('name') or target['id']} is {status}",
                       {"error": probe_doc.get("error"), "previous": previous})
        elif status == "up" and previous in DEGRADED_STATUSES:
            self._resolve_incidents(target, probe_doc, entity_type)
            if entity_type == "node":
                self._release_children(target["id"])
            self.audit(f"{entity_type}.recovered", entity_type, target["id"],
                       f"{target.get('name') or target['id']} recovered",
                       {"previous": previous})

    # ── incidents ──────────────────────────────────────────────────────────
    def _open_incidents(self, target_id):
        try:
            return self.store.find({"type": "incident", "target_id": target_id,
                                    "state": "open"})
        except Exception as exc:
            self.log(f"incident read failed: {type(exc).__name__}: {exc}")
            return []

    def _open_incident(self, target, status, probe_doc, entity_type="target"):
        open_incidents = self._open_incidents(target["id"])
        same = [i for i in open_incidents if i.get("severity") == status]
        if same:
            incident = same[0]
            incident["occurrences"] = int(incident.get("occurrences") or 1) + 1
            incident["last_seen"] = probe_doc["ts"]
            incident["last_error"] = probe_doc.get("error") or _issues(probe_doc)
            incident["error"] = (probe_doc.get("error") or _issues(probe_doc)
                                 or incident.get("error"))
            incident["detail"] = probe_doc.get("detail") or incident.get("detail") or {}
            try:
                self.store.put(incident)
            except Exception:
                pass
            return incident
        for stale in open_incidents:
            self._resolve_incident(stale, probe_doc["ts"], "severity changed")
        incident = {
            "id": new_id("INC"), "type": "incident", "state": "open",
            "entity_type": entity_type,
            "target_id": target["id"],
            "target_name": target.get("name") or target["id"],
            "group": target.get("group"),
            "severity": status,
            "opened_at": probe_doc["ts"], "last_seen": probe_doc["ts"],
            "occurrences": 1,
            "title": f"{target.get('name') or target['id']} is {status}",
            "error": probe_doc.get("error") or _issues(probe_doc) or None,
            "detail": probe_doc.get("detail") or {},
            "acked_at": None, "acked_by": None,
            "resolved_at": None, "duration_ms": None,
        }
        if entity_type == "target":
            parent = self._node_incident_for(target)
            if parent:
                # The cluster already knows why this check is failing: collapse
                # it under the node incident instead of raising a second alarm.
                incident["caused_by"] = parent["id"]
                incident["caused_by_node"] = parent.get("target_id")
                incident["suppressed"] = True
        try:
            self.store.put(incident)
        except Exception as exc:
            self.log(f"incident write failed: {type(exc).__name__}: {exc}")
        return incident

    def _node_incident_for(self, target):
        """The open node incident covering a target, if any."""
        node_id = target.get("node")
        if not node_id:
            return None
        for incident in self._open_incidents(node_id):
            if incident.get("entity_type") == "node":
                return incident
        return None

    def _suppress_children(self, node, incident):
        """Collapse a node's already-open child incidents under it."""
        try:
            targets = [t for t in self.store.find({"type": "target"})
                       if t.get("node") == node["id"]]
        except Exception:
            return
        for target in targets:
            for child in self._open_incidents(target["id"]):
                child["caused_by"] = incident["id"]
                child["caused_by_node"] = node["id"]
                child["suppressed"] = True
                try:
                    self.store.put(child)
                except Exception:
                    pass

    def _release_children(self, node_id):
        """Re-surface child incidents after the node recovers."""
        try:
            incidents = self.store.find({"type": "incident", "caused_by_node": node_id})
        except Exception:
            return
        for incident in incidents:
            if incident.get("state") != "open":
                continue
            incident["suppressed"] = False
            incident.pop("caused_by", None)
            incident.pop("caused_by_node", None)
            try:
                self.store.put(incident)
            except Exception:
                pass

    def _touch_incident(self, target, status, probe_doc):
        for incident in self._open_incidents(target["id"]):
            if incident.get("severity") != status:
                continue
            incident["last_seen"] = probe_doc["ts"]
            incident["occurrences"] = int(incident.get("occurrences") or 1) + 1
            # Keep the reported cause current: the first reading is a snapshot,
            # the register should show what is true now.
            incident["error"] = probe_doc.get("error") or _issues(probe_doc) or incident.get("error")
            incident["detail"] = probe_doc.get("detail") or incident.get("detail") or {}
            try:
                self.store.put(incident)
            except Exception:
                pass
            return

    def _resolve_incident(self, incident, ts, reason):
        opened = incident.get("opened_at")
        incident["state"] = "resolved"
        incident["resolved_at"] = ts
        incident["resolution"] = reason
        try:
            incident["duration_ms"] = max(0, now_ms() - int(
                datetime.fromisoformat(opened.replace("Z", "+00:00")).timestamp() * 1000))
        except (TypeError, ValueError, AttributeError):
            incident["duration_ms"] = None
        try:
            self.store.put(incident)
        except Exception:
            pass
        self.audit("incident.resolved", "incident", incident["id"],
                   f"resolved: {incident.get('title')}", {"reason": reason})

    def _resolve_incidents(self, target, probe_doc, entity_type="target"):
        for incident in self._open_incidents(target["id"]):
            self._resolve_incident(incident, probe_doc["ts"], "recovered")

    def ack_incident(self, incident_id, actor="operator"):
        incident = self.store.get(incident_id)
        if not incident or incident.get("type") != "incident":
            return None
        incident["acked_at"] = now()
        incident["acked_by"] = actor
        self.store.put(incident)
        self.audit("incident.acknowledged", "incident", incident_id,
                   f"acknowledged: {incident.get('title')}", {})
        return incident

    def resolve_target_incidents(self, target_id, reason="target disabled"):
        """Close a target's open incidents when it stops being observed."""
        for incident in self._open_incidents(target_id):
            self._resolve_incident(incident, now(), reason)

    def _count_availability(self, target, status, latency_ms, stamp):
        """Accumulate in memory; flush batched every ~5 minutes.

        Per-probe CouchDB reads/writes for availability were a major part of
        the monitor's write amplification. The pending counters are merged
        into the daily ``AV-*`` document on flush (and included in reads).
        """
        doc_id = f"AV-{target['id']}-{utc_date(stamp)}"
        date = utc_date(stamp)
        with self._availability_lock:
            doc = self._availability_pending.get(doc_id)
            if not doc:
                doc = {
                    "id": doc_id, "type": "availability",
                    "target_id": target["id"], "date": date,
                    "up": 0, "degraded": 0, "down": 0, "unknown": 0,
                    "latency_sum_ms": 0, "latency_n": 0,
                }
                self._availability_pending[doc_id] = doc
            doc[status] = int(doc.get(status) or 0) + 1
            if latency_ms:
                doc["latency_sum_ms"] = int(doc.get("latency_sum_ms") or 0) + int(latency_ms)
                doc["latency_n"] = int(doc.get("latency_n") or 0) + 1
            doc["updated_at"] = now()

    def availability_pending(self):
        """Snapshot of unflushed availability counters (for API reads)."""
        with self._availability_lock:
            return [dict(d) for d in self._availability_pending.values()]

    def _maybe_flush_availability(self, stamp):
        if not self.availability_pending():
            return 0
        if (self._availability_last_flush_ms
                and stamp - self._availability_last_flush_ms < AVAILABILITY_FLUSH_S * 1000):
            return 0
        return self.flush_availability(force=True, stamp=stamp)

    def flush_availability(self, force=False, stamp=None):
        stamp = int(stamp or now_ms())
        with self._availability_lock:
            if not self._availability_pending:
                self._availability_last_flush_ms = stamp
                return 0
            pending = self._availability_pending
            self._availability_pending = {}
        try:
            existing = self._get_many(list(pending))
            payload = []
            for doc_id, add in pending.items():
                doc = dict(existing.get(doc_id) or {})
                if not doc:
                    doc = {
                        "id": doc_id, "type": "availability",
                        "target_id": add["target_id"], "date": add["date"],
                        "up": 0, "degraded": 0, "down": 0, "unknown": 0,
                        "latency_sum_ms": 0, "latency_n": 0,
                    }
                for s in STATUSES:
                    doc[s] = int(doc.get(s) or 0) + int(add.get(s) or 0)
                doc["latency_sum_ms"] = (int(doc.get("latency_sum_ms") or 0)
                                         + int(add.get("latency_sum_ms") or 0))
                doc["latency_n"] = int(doc.get("latency_n") or 0) + int(add.get("latency_n") or 0)
                doc["updated_at"] = add.get("updated_at") or now()
                payload.append(doc)
            self._bulk_put(payload)
            self._availability_last_flush_ms = stamp
            return len(payload)
        except Exception as exc:
            self.log(f"availability flush failed: {type(exc).__name__}: {exc}")
            with self._availability_lock:
                for doc_id, add in pending.items():
                    current = self._availability_pending.get(doc_id)
                    if not current:
                        self._availability_pending[doc_id] = add
                    else:
                        for s in STATUSES:
                            current[s] = int(current.get(s) or 0) + int(add.get(s) or 0)
                        current["latency_sum_ms"] = (int(current.get("latency_sum_ms") or 0)
                                                     + int(add.get("latency_sum_ms") or 0))
                        current["latency_n"] = int(current.get("latency_n") or 0) + int(add.get("latency_n") or 0)
            return 0

    # ── audit ──────────────────────────────────────────────────────────────
    def audit(self, action, entity_type, entity_id, summary, details=None):
        try:
            self.store.put({
                "id": new_audit_id(), "type": "audit", "ts": now(),
                "action": action, "entity_type": entity_type,
                "entity_id": entity_id, "actor": "monitor",
                "summary": summary, "details": details or {},
            })
        except Exception as exc:
            self.log(f"audit write failed: {type(exc).__name__}: {exc}")

    # ── read models ────────────────────────────────────────────────────────
    def series_payload(self, limit=180):
        with self._lock:
            payload = {}
            for key, series in self.series.items():
                points = list(series)
                step = max(1, len(points) // limit)
                payload[key] = points[::step][-limit:]
        return payload

    def latest_payload(self):
        with self._lock:
            return {key: pair[1] for key, pair in self.latest.items()}

    def history(self, metric, range_="1h", limit=240):
        """Series for a chart: in-memory within the hour, rollups beyond."""
        if range_ in ("1h", ""):
            return self.series_payload().get(metric, [])
        days = 7 if range_ == "7d" else 1
        cutoff = now_ms() - days * 86400000
        prefix = f"MR-{metric}-"
        try:
            docs = self.store.docs_range(prefix, prefix + "\uffff")
        except Exception as exc:
            self.log(f"rollup read failed: {type(exc).__name__}: {exc}")
            return []
        points = []
        for doc in docs:
            hour = doc.get("hour") or ""
            try:
                base = datetime.strptime(hour, "%Y%m%d%H").replace(tzinfo=timezone.utc)
            except ValueError:
                continue
            for minute, bucket in sorted((doc.get("minutes") or {}).items()):
                try:
                    stamp = int(base.timestamp() * 1000) + int(minute) * 60_000
                except (TypeError, ValueError):
                    continue
                if stamp < cutoff:
                    continue
                points.append([stamp, bucket[0] if isinstance(bucket, list) else bucket])
        step = max(1, len(points) // limit)
        return points[::step][-limit:]

    def self_payload(self):
        targets = self._cached_find("target")
        nodes = self._cached_find("node")
        counts = {status: 0 for status in STATUSES}
        for target in targets:
            counts[target.get("status") or "unknown"] = counts.get(target.get("status") or "unknown", 0) + 1
        incidents = self.store.find({"type": "incident"})
        open_incidents = [i for i in incidents if i.get("state") == "open"]
        posture, cluster_counts = node_lib.posture(nodes)
        availability = self._availability_today()
        with self._lock:
            sample_count = len(next(iter(self.series.values()))) if self.series else 0
        return {
            "system": "ACMS",
            "monitor": self.running(),
            "sample_interval_s": self.setting("sample_interval_s"),
            "node_interval_s": self.setting("node_interval_s"),
            "probe_history": self.setting("probe_history"),
            "rollup_days": self.setting("rollup_days"),
            "log_retention_days": self.setting("log_retention_days"),
            "last_sample_ms": self.last_sample_ms,
            "last_check_ms": self.last_check_ms,
            "last_node_check_ms": self.last_node_check_ms,
            "sample_count": self.sample_count,
            "check_count": self.check_count,
            "node_check_count": self.node_check_count,
            "series_points": sample_count,
            "last_error": self.last_error,
            "targets": {"total": len(targets), "enabled": sum(
                1 for t in targets if t.get("enabled", True)), **counts},
            "nodes": {"total": len(nodes),
                      "required": sum(1 for n in nodes if n.get("required", True)),
                      "posture": posture, **cluster_counts["all"]},
            "incidents": {"open": len(open_incidents),
                          "open_unacked": sum(1 for i in open_incidents if not i.get("acked_at")),
                          "suppressed": sum(1 for i in open_incidents if i.get("suppressed")),
                          "total": len(incidents)},
            "availability_today": availability,
            "latest": {k: v[1] for k, v in self.latest.items()},
        }

    def _availability_today(self):
        """Share of today's probes that were up, across all targets."""
        try:
            docs = self.store.find({"type": "availability", "date": utc_date()})
        except Exception:
            return None
        docs = list(docs) + self.availability_pending()
        up = sum(int(d.get("up") or 0) for d in docs)
        total = sum(int(d.get(s) or 0) for d in docs for s in STATUSES)
        if not total:
            return None
        return round(up / total * 100, 1)
