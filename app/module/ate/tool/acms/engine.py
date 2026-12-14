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
}


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def now_ms():
    return int(time.time() * 1000)


def new_id(prefix):
    return f"{prefix}-{uuid.uuid4().hex[:10].upper()}"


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
    def __init__(self, store, settings, *, context, logger=None, docker=None):
        self.store = store
        self.settings = settings or {}
        self.context = context or {}
        self.log = logger or (lambda msg: print(f"[acms] {msg}", file=sys.stderr, flush=True))
        self.docker = docker

        self.series = {}
        self.latest = {}
        self.node_series = {}
        self._minute = {"key": None, "values": {}}
        self._probe_counts = {}
        self._inflight = set()
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._threads = []
        self._executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="acms-probe")

        self.last_sample_ms = 0
        self.last_check_ms = 0
        self.last_node_check_ms = 0
        self.sample_count = 0
        self.check_count = 0
        self.node_check_count = 0
        self.last_error = None
        self._rollup_pruned_hour = None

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
            try:
                step()
            except Exception as exc:  # the monitor survives its own faults
                self.last_error = f"{name}: {type(exc).__name__}: {exc}"
                self.log(self.last_error)
            self._stop.wait(1.0)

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

    def _rollup_tick(self, stamp):
        """Fold each completed minute into its hourly CouchDB document."""
        minute = utc_minute(stamp)
        if self._minute["key"] is None:
            self._minute["key"] = minute
            return
        if minute == self._minute["key"]:
            return
        key, values = self._minute["key"], self._minute["values"]
        self._minute = {"key": minute, "values": {}}
        hour = utc_hour(stamp)
        for metric, samples in values.items():
            if not samples:
                continue
            doc_id = f"MR-{metric}-{hour}"
            doc = self.store.get(doc_id) or {
                "id": doc_id, "type": "metric_rollup", "metric": metric,
                "hour": hour, "bucket_ts": stamp - (stamp % 3_600_000),
                "minutes": {},
            }
            doc["minutes"][key] = [round(sum(samples) / len(samples), 2),
                                   round(min(samples), 2), round(max(samples), 2)]
            doc["updated_at"] = now()
            try:
                self.store.put(doc)
            except Exception as exc:
                self.log(f"rollup write failed: {type(exc).__name__}: {exc}")
        self._prune_rollups(stamp)

    def _prune_rollups(self, stamp):
        hour = utc_hour(stamp)
        if self._rollup_pruned_hour == hour:
            return
        self._rollup_pruned_hour = hour
        cutoff = stamp - int(self.setting("rollup_days") or 7) * 86400000
        try:
            stale = self.store.find({"type": "metric_rollup",
                                     "bucket_ts": {"$lt": cutoff}})
            for doc in stale:
                self.store.delete(doc["id"])
            availability_cutoff = utc_date(cutoff)
            stale = self.store.find({"type": "availability",
                                     "date": {"$lt": availability_cutoff}})
            for doc in stale:
                self.store.delete(doc["id"])
        except Exception as exc:
            self.log(f"prune failed: {type(exc).__name__}: {exc}")

    # ── checks ─────────────────────────────────────────────────────────────
    def check_once(self):
        stamp = now_ms()
        self.last_check_ms = stamp
        self.check_count += 1
        try:
            targets = [t for t in self.store.find({"type": "target"})
                       if t.get("enabled", True)]
        except Exception as exc:
            self.last_error = f"target read failed: {type(exc).__name__}: {exc}"
            return
        for target in targets:
            tid = target.get("id")
            if not tid or tid in self._inflight:
                continue
            interval = int(target.get("interval_s") or 60) * 1000
            if int(target.get("last_probe_ms") or 0) + interval > stamp:
                continue
            if int(target.get("lease_until_ms") or 0) > stamp:
                continue
            target["lease_until_ms"] = stamp + 60_000
            try:
                self.store.put(target)
            except Exception:
                continue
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
            nodes = [n for n in self.store.find({"type": "node"})
                     if n.get("enabled", True)]
        except Exception as exc:
            self.last_error = f"node read failed: {type(exc).__name__}: {exc}"
            return []
        if not nodes:
            return []

        docker_available = bool(self.docker and self.docker.available())
        containers = self.docker.containers() if docker_available else {}
        targets = self.store.find({"type": "target"})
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
        stored = dict(self.store.get(node["id"]) or node)
        stored["stats"] = stats or {}
        stored["container_state"] = detail.get("container")
        try:
            self.store.put(stored)
        except Exception:
            pass
        probe_doc = self.record(stored, result, triggered_by="cluster")
        # The persisted status is what the node reports; the incident lifecycle
        # follows the node's *own* health so a failing child check cannot keep
        # its own symptom suppressed forever.
        self._node_incident_step(stored["id"], own, probe_doc)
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
        ok_count = int(node.get("own_ok") or 0) + 1 if own == "up" else 0
        effective = own
        if own == "up" and previous in DEGRADED_STATUSES and ok_count < 2:
            effective = previous  # a single good reading is not a recovery
        node["own_status"] = effective
        node["own_ok"] = ok_count
        if effective != previous:
            node["own_status_since"] = probe_doc["ts"]
        try:
            self.store.put(node)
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
        nodes = [n for n in self.store.find({"type": "node"})]
        targets = self.store.find({"type": "target"})
        by_node = defaultdict(list)
        for target in targets:
            by_node[target.get("node")].append(target)
        nodes.sort(key=lambda n: ((n.get("role") or ""), (n.get("name") or "")))
        for node in nodes:
            children = by_node.get(node["id"], [])
            _, counts, failing, degraded = node_lib.service_verdict(children)
            node["checks"] = {"total": len(children),
                              "enabled": sum(1 for c in children if c.get("enabled", True)),
                              **counts}
            node["checks_failing"] = failing
            node["checks_degraded"] = degraded
        posture, counts = node_lib.posture(nodes)
        incidents = [i for i in self.store.find({"type": "incident"})
                     if i.get("state") == "open"]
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

    def record(self, target, result, triggered_by="manual"):
        """Persist one probe and advance the entity's status, incidents, audit.

        Works for a target and for a node: both are documents with an ``id``,
        a ``name`` and a status history. The difference is only in the audit
        vocabulary and the probe ``kind``.
        """
        stamp = now_ms()
        target = self.store.get(target["id"]) or target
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
        try:
            self.store.put(probe_doc)
        except Exception as exc:
            self.log(f"probe write failed: {type(exc).__name__}: {exc}")

        previous = target.get("status") or "unknown"
        target.update({
            "status": status,
            "raw_status": raw,
            "last_probe_ms": stamp,
            "last_probe_at": probe_doc["ts"],
            "last_latency_ms": result.get("latency_ms"),
            "last_error": result.get("error"),
            "last_detail": result.get("detail") or {},
            "lease_until_ms": 0,
            "updated_at": probe_doc["ts"],
        })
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
        except Exception as exc:
            self.log(f"target write failed: {type(exc).__name__}: {exc}")

        self._count_availability(target, status, result.get("latency_ms"), stamp)
        if not is_node:
            self._transition(target, previous, status, probe_doc, entity_type)
        self._maybe_prune_probes(target, stamp)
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
            return [i for i in self.store.find({"type": "incident", "target_id": target_id})
                    if i.get("state") == "open"]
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
        doc_id = f"AV-{target['id']}-{utc_date(stamp)}"
        try:
            doc = self.store.get(doc_id) or {
                "id": doc_id, "type": "availability", "target_id": target["id"],
                "date": utc_date(stamp), "up": 0, "degraded": 0, "down": 0,
                "unknown": 0, "latency_sum_ms": 0, "latency_n": 0,
            }
            doc[status] = int(doc.get(status) or 0) + 1
            if latency_ms:
                doc["latency_sum_ms"] = int(doc.get("latency_sum_ms") or 0) + int(latency_ms)
                doc["latency_n"] = int(doc.get("latency_n") or 0) + 1
            doc["updated_at"] = now()
            self.store.put(doc)
        except Exception as exc:
            self.log(f"availability write failed: {type(exc).__name__}: {exc}")

    def _maybe_prune_probes(self, target, stamp):
        keep = int(self.setting("probe_history") or 120)
        count = self._probe_counts.get(target["id"], 0) + 1
        self._probe_counts[target["id"]] = count
        if count % 25:
            return
        prefix = f"PRB-{target['id']}-"
        try:
            ids = self.store.ids_range(prefix, prefix + "\uffff")
            for probe_id in ids[:-keep] if keep else []:
                self.store.delete(probe_id)
        except Exception as exc:
            self.log(f"probe prune failed: {type(exc).__name__}: {exc}")

    # ── audit ──────────────────────────────────────────────────────────────
    def audit(self, action, entity_type, entity_id, summary, details=None):
        try:
            self.store.put({
                "id": new_id("AUD"), "type": "audit", "ts": now(),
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
        targets = self.store.find({"type": "target"})
        nodes = self.store.find({"type": "node"})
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
            docs = [d for d in self.store.find({"type": "availability"})
                    if d.get("date") == utc_date()]
        except Exception:
            return None
        up = sum(int(d.get("up") or 0) for d in docs)
        total = sum(int(d.get(s) or 0) for d in docs for s in STATUSES)
        if not total:
            return None
        return round(up / total * 100, 1)
