"""Cluster-wide leader leases stored in CouchDB.

Every background loop in Autoregia (ACMS monitor, CTES worker lanes, CTES
retention, CSS scheduler) may be started by more than one process: the app
container, a dedicated worker container, or a developer's dev server on the
same CouchDB. A lease document in the subsystem's database makes exactly one
process the leader for each loop, so duplicate workers don't multiply
CouchDB load.

The lease is a normal document ``SYSLOCK-<name>`` with ``owner`` and
``lease_until_ms``. Acquiring/renewing is an optimistic revision-checked PUT:
two contenders read the same ``_rev``, CouchDB lets one write and rejects the
other with 409; the loser backs off and retries. No external coordinator is
needed.

A lazy daemon heartbeat renews the lease while it is held, so a leader that
is busy executing a long task or a retention purge does not lose leadership
mid-work. If renewal fails the lease is marked unheld and the owning loop
pauses until the next successful acquire.
"""
from __future__ import annotations

import os
import socket
import threading
import time
import uuid


def _now_ms():
    return int(time.time() * 1000)


class LeaderLease:
    """A renewable, CouchDB-backed single-leader lock.

    ``hold()`` returns True when this owner currently holds the lease. It is
    safe (and cheap) to call on every loop tick: renewal only touches CouchDB
    every ``renew_s`` seconds. If the DB is unreachable, ``hold()`` returns
    False so the loop pauses instead of blindly duplicating writes.
    """

    def __init__(self, store, name, *, owner=None, ttl_s=30.0,
                 renew_s=10.0, retry_s=5.0):
        self.store = store
        self.name = name
        self.doc_id = f"SYSLOCK-{name}"
        self.owner = owner or (
            f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}")
        self.ttl_s = float(ttl_s)
        self.renew_s = float(renew_s)
        self.retry_s = float(retry_s)
        self._lock = threading.Lock()
        self._held = False
        self._next_renew_ms = 0
        self._heartbeat_started = False

    def _start_heartbeat(self):
        with self._lock:
            if self._heartbeat_started:
                return
            self._heartbeat_started = True
        thread = threading.Thread(target=self._heartbeat, daemon=True,
                                  name=f"lease-{self.name}")
        thread.start()

    def _heartbeat(self):
        interval = max(0.25, min(self.renew_s, 5.0) / 2.0)
        while True:
            time.sleep(interval)
            with self._lock:
                held = self._held
            if held:
                self.hold()

    def hold(self):
        now = _now_ms()
        with self._lock:
            if self._held and now < self._next_renew_ms:
                return True
        try:
            db = self.store.db
            doc = db.get(self.doc_id)
            current_owner = (doc or {}).get("owner")
            until = int((doc or {}).get("lease_until_ms") or 0)
            if doc and current_owner != self.owner and until > now:
                with self._lock:
                    self._held = False
                return False
            if doc is None:
                doc = {
                    "id": self.doc_id,
                    "type": "lease",
                    "name": self.name,
                    "created_at": now,
                    "renewals": 0,
                }
            else:
                doc = dict(doc)
                # A doc read from CouchDB carries _id/_rev; __setitem__ will
                # mutate the dict with the new _rev on success.
                doc["renewals"] = int(doc.get("renewals") or 0) + 1
            doc["owner"] = self.owner
            doc["lease_until_ms"] = now + int(self.ttl_s * 1000)
            doc["renewed_at_ms"] = now
            db[self.doc_id] = doc
            with self._lock:
                self._held = True
                self._next_renew_ms = now + int(self.renew_s * 1000)
            self._start_heartbeat()
            return True
        except Exception:
            # Includes ResourceConflict (another process won the race) and
            # any CouchDB outage. Never claim leadership without a write.
            with self._lock:
                self._held = False
            return False

    def release(self):
        """Drop the lease if this owner still holds it (best effort)."""
        try:
            db = self.store.db
            doc = db.get(self.doc_id)
            if doc and doc.get("owner") == self.owner:
                db.delete(doc)
        except Exception:
            pass
        with self._lock:
            self._held = False

    @property
    def held(self):
        with self._lock:
            return self._held
