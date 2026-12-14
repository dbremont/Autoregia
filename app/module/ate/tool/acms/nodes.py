"""ACMS — node verdicts: the cluster's status arithmetic.

A node is a declared cluster member: an optional container, the checks that
belong to it, and the nodes it depends on. This module turns those three
inputs into one verdict. It is pure arithmetic over dicts so the whole
cluster model is testable without Docker, CouchDB or a network.
"""
from __future__ import annotations

RANK = {"up": 0, "unknown": 1, "degraded": 2, "down": 3}
STATUSES = ("up", "degraded", "down", "unknown")

# Container states that mean "this node is not doing its job".
DEAD_STATES = ("exited", "dead", "removing", "restarting")


def worst(statuses):
    """The most severe status, ignoring ``None`` entries."""
    present = [s for s in statuses if s in RANK]
    if not present:
        return "unknown"
    return max(present, key=lambda s: RANK[s])


def container_verdict(record, docker_available=True):
    """Verdict for the container half of a node.

    Returns ``(status, reason)``. ``record`` is ``None`` when the container is
    absent from the engine — a missing declared container is a failure when
    the engine is reachable, and ignorance when it is not.
    """
    if record is None:
        if docker_available:
            return "down", "container not found"
        return "unknown", "container view unavailable"

    status = record.get("status") or "unknown"
    health = record.get("health") or ""
    if status == "running":
        if health == "unhealthy":
            return "down", "healthcheck failing"
        if health == "starting":
            return "degraded", "healthcheck starting"
        return "up", None
    if status in DEAD_STATES:
        return "down", f"container {status}"
    if status in ("created", "paused"):
        return "unknown", f"container {status}"
    return "unknown", f"container {status}"


def service_verdict(child_targets):
    """Worst verdict among a node's enabled child checks, plus the failures."""
    enabled = [t for t in child_targets if t.get("enabled", True)]
    if not enabled:
        return "unknown", {"up": 0, "degraded": 0, "down": 0, "unknown": 0}, [], []
    counts = {status: 0 for status in STATUSES}
    failing, degraded = [], []
    for target in enabled:
        status = target.get("status") or "unknown"
        counts[status] = counts.get(status, 0) + 1
        if status == "down":
            failing.append(target.get("name") or target.get("id"))
        elif status == "degraded":
            degraded.append(target.get("name") or target.get("id"))
    return worst([t.get("status") for t in enabled]), counts, failing, degraded


def dependency_verdict(dependency_statuses):
    """A down dependency degrades its dependents; it never fails them."""
    down = [node for node, status in dependency_statuses.items() if status == "down"]
    degraded = [node for node, status in dependency_statuses.items()
                if status == "degraded"]
    if down:
        return "degraded", {"down": down, "degraded": degraded}
    if degraded:
        return "degraded", {"down": [], "degraded": degraded}
    return "up", {"down": [], "degraded": []}


def own_verdict(container_status, dependency_status, has_container=True):
    """The node's *own* health: its container and the nodes it depends on.

    Child checks deliberately do not enter here. They describe the services
    the node runs, not the node's integrity — otherwise a single failing check
    would keep the node incident open and permanently suppress its own symptom,
    which is exactly backwards.
    """
    parts = []
    if has_container:
        parts.append(container_status)
    parts.append(dependency_status)
    return worst(parts)


def node_verdict(container_status, service_status, dependency_status, has_container=True):
    """The node's reported status: its own health, or worse if a check fails.

    A node with no enabled checks has an ``unknown`` service half; that is
    ignorance, not a fault, so it does not drag the node down.
    """
    own = own_verdict(container_status, dependency_status, has_container)
    if service_status in (None, "unknown"):
        return own
    return worst([own, service_status])


def posture(nodes):
    """Cluster posture over the required, enabled nodes.

    ``healthy`` only when every required node is up. Any down required node
    makes the cluster ``down``; anything else short of up is ``degraded``.
    Returns ``(posture, counts)``.
    """
    required = [n for n in nodes
                if n.get("required", True) and n.get("enabled", True)]
    counts = {status: 0 for status in STATUSES}
    for node in nodes:
        status = node.get("status") or "unknown"
        counts[status] = counts.get(status, 0) + 1
    required_counts = {status: 0 for status in STATUSES}
    for node in required:
        status = node.get("status") or "unknown"
        required_counts[status] = required_counts.get(status, 0) + 1
    if not required:
        return "unknown", {"all": counts, "required": required_counts}
    if required_counts["down"]:
        return "down", {"all": counts, "required": required_counts}
    if required_counts["degraded"] or required_counts["unknown"]:
        return "degraded", {"all": counts, "required": required_counts}
    return "healthy", {"all": counts, "required": required_counts}
