"""ACMS — the Docker plane (read-only).

The cluster is a declared set of containers plus the services inside them.
This module is the minimal read-only window onto the Docker engine that makes
the container half of that declaration observable: is it running, is it
healthy, how many times has it restarted, and what is it consuming.

Two rules are structural, not stylistic:

* **Whitelisted fields only.** ``Config.Env`` carries the CouchDB password and
  the Google OAuth secret on this host. It is never read here and never
  crosses the API boundary.
* **No mutations.** The client is only ever asked to list and to read stats.
  There is no start, stop, restart, exec or remove call anywhere in ACMS.

Every failure path returns data instead of raising: a missing socket, a
removed container or a denied call is a verdict about the cluster, which is
exactly what a monitor is supposed to report.
"""
from __future__ import annotations

import os
import time

try:  # the Docker SDK is an optional dependency of the tool
    import docker
except Exception:  # pragma: no cover - import environment
    docker = None

DEFAULT_SOCKET = "/var/run/docker.sock"

# The fields ACMS is allowed to look at. ``Config.Env`` is deliberately absent.
CONTAINER_FIELDS = (
    "name", "id", "image", "image_id", "status", "running", "health",
    "restart_count", "started_at", "finished_at", "exit_code", "error",
)


def _describe(container):
    """Flatten one container's attrs down to the whitelist."""
    attrs = getattr(container, "attrs", None) or {}
    state = attrs.get("State") or {}
    config = attrs.get("Config") or {}
    health = (state.get("Health") or {}).get("Status") or ""
    image_id = attrs.get("Image") or ""
    return {
        "name": container.name,
        "id": (container.id or "")[:12],
        "image": config.get("Image") or "",
        "image_id": image_id[:19],
        "status": state.get("Status") or "unknown",
        "running": bool(state.get("Running")),
        "health": health,
        "restart_count": int(attrs.get("RestartCount") or 0),
        "started_at": state.get("StartedAt"),
        "finished_at": state.get("FinishedAt"),
        "exit_code": state.get("ExitCode"),
        "error": (state.get("Error") or "")[:200],
    }


def _cpu_percent(stats):
    """Docker's own CPU formula: usage delta over system delta × cores."""
    cpu = stats.get("cpu_stats") or {}
    previous = stats.get("precpu_stats") or {}
    cpu_usage = (cpu.get("cpu_usage") or {}).get("total_usage") or 0
    previous_usage = (previous.get("cpu_usage") or {}).get("total_usage") or 0
    system = cpu.get("system_cpu_usage") or 0
    previous_system = previous.get("system_cpu_usage") or 0
    online = cpu.get("online_cpus") or len(
        (cpu.get("cpu_usage") or {}).get("percpu_usage") or []) or 1
    delta_system = system - previous_system
    if delta_system <= 0 or cpu_usage < previous_usage:
        return None
    return round((cpu_usage - previous_usage) / delta_system * online * 100, 1)


def _describe_stats(stats):
    memory = stats.get("memory_stats") or {}
    cache = (memory.get("stats") or {}).get("cache") or 0
    used = max(0, int(memory.get("usage") or 0) - int(cache))
    limit = memory.get("limit")
    networks = stats.get("networks") or {}
    rx = sum(int(n.get("rx_bytes") or 0) for n in networks.values())
    tx = sum(int(n.get("tx_bytes") or 0) for n in networks.values())
    return {
        "cpu_percent": _cpu_percent(stats),
        "mem_used_mb": round(used / 1048576, 1),
        "mem_limit_mb": round(int(limit) / 1048576, 1) if limit else None,
        "mem_percent": round(used / int(limit) * 100, 1) if limit else None,
        "net_rx_mb": round(rx / 1048576, 1),
        "net_tx_mb": round(tx / 1048576, 1),
        "pids": (stats.get("pids_stats") or {}).get("current"),
    }


class DockerView:
    """A cached, read-only view of the declared containers."""

    def __init__(self, socket_path=None, list_ttl_s=5.0, stats_ttl_s=12.0):
        self.socket_path = socket_path or os.environ.get(
            "ACMS_DOCKER_SOCKET") or os.environ.get(
            "ACIMS_DOCKER_SOCKET") or DEFAULT_SOCKET
        self.list_ttl_s = list_ttl_s
        self.stats_ttl_s = stats_ttl_s
        self._client = None
        self._error = None
        self._containers = {}
        self._containers_ts = 0.0
        self._stats = {}
        self._stats_ts = {}

    # ── availability ───────────────────────────────────────────────────────
    def available(self):
        return docker is not None and os.path.exists(self.socket_path)

    def unavailable_reason(self):
        if docker is None:
            return "docker SDK not installed"
        if not os.path.exists(self.socket_path):
            return f"socket not present at {self.socket_path}"
        return self._error

    def error(self):
        return self._error

    def _connect(self):
        if self._client is not None:
            return self._client
        if docker is None:
            raise RuntimeError("docker SDK not installed")
        if not os.path.exists(self.socket_path):
            raise RuntimeError(f"socket not present at {self.socket_path}")
        self._client = docker.DockerClient(base_url=f"unix://{self.socket_path}",
                                           timeout=5)
        return self._client

    # ── containers ─────────────────────────────────────────────────────────
    def containers(self, force=False):
        """``{name: record}`` for every container, cached for a few seconds."""
        now = time.time()
        if not force and now - self._containers_ts < self.list_ttl_s:
            return self._containers
        try:
            client = self._connect()
            self._containers = {c.name: _describe(c)
                                for c in client.containers.list(all=True)}
            self._error = None
        except Exception as exc:  # the socket is a dependency of the monitor too
            self._error = f"{type(exc).__name__}: {exc}"
            self._containers = {}
        self._containers_ts = now
        return self._containers

    def container(self, name):
        if not name:
            return None
        return self.containers().get(name)

    # ── stats ──────────────────────────────────────────────────────────────
    def stats(self, name):
        """One non-streaming stats reading, cached briefly (the call costs ~1s)."""
        if not name:
            return None
        now = time.time()
        cached = self._stats.get(name)
        if cached is not None and now - self._stats_ts.get(name, 0) < self.stats_ttl_s:
            return cached
        try:
            client = self._connect()
            container = client.containers.get(name)
            if (container.attrs.get("State") or {}).get("Status") != "running":
                self._stats[name] = None
                self._stats_ts[name] = now
                return None
            self._stats[name] = _describe_stats(container.stats(stream=False))
            self._stats_ts[name] = now
        except Exception as exc:
            self._error = f"{type(exc).__name__}: {exc}"
            self._stats[name] = None
            self._stats_ts[name] = now
        return self._stats[name]

    def snapshot(self):
        """The plateau payload: every container ACMS is allowed to see."""
        return {
            "available": self.available(),
            "socket": self.socket_path,
            "reason": None if self.available() and not self._error
                      else (self._error or self.unavailable_reason()),
            "containers": list(self.containers().values()),
        }
