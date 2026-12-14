"""ACMS — probe kinds.

A probe answers one question about a target and returns a verdict shape::

    {"ok": bool, "degraded": bool, "latency_ms": int,
     "detail": {...}, "error": str | None}

``ok`` is reachability/function; ``degraded`` is a threshold breach on a
system that still answers (slow, near-full, queue backing up). The engine
turns that pair into the up/degraded/down status machine and the incident
lifecycle. Probes never raise: a failing probe is data, not a crash.
"""
from __future__ import annotations

import json
import os
import socket
import time

import requests

DEFAULT_TIMEOUT = 5


def _result(ok=False, degraded=False, started=None, detail=None, error=None,
            skip=False):
    latency = int((time.time() - started) * 1000) if started else 0
    return {
        "ok": bool(ok),
        "degraded": bool(degraded and ok),
        "skip": bool(skip),
        "latency_ms": latency,
        "detail": detail or {},
        "error": error,
    }


def _timeout(spec):
    try:
        return float(spec.get("timeout_s") or DEFAULT_TIMEOUT)
    except (TypeError, ValueError):
        return DEFAULT_TIMEOUT


def _absolute(url, ctx):
    if not url:
        return ""
    if url.startswith("/"):
        return (ctx.get("base_url") or "").rstrip("/") + url
    return url


def _pointer(document, pointer):
    """Minimal RFC 6901 resolution: ``/a/b/0`` → document["a"]["b"][0]."""
    if pointer in ("", "/"):
        return document
    node = document
    for raw in str(pointer).lstrip("/").split("/"):
        token = raw.replace("~1", "/").replace("~0", "~")
        if isinstance(node, list):
            try:
                node = node[int(token)]
            except (ValueError, IndexError):
                return None
        elif isinstance(node, dict):
            if token not in node:
                return None
            node = node[token]
        else:
            return None
    return node


LATENCY_WARN_MS = 1500


def probe_http(target, ctx):
    spec = target.get("spec") or {}
    url = _absolute(spec.get("url") or "/", ctx)
    started = time.time()
    try:
        resp = requests.get(url, timeout=_timeout(spec),
                            allow_redirects=spec.get("allow_redirects", True),
                            headers=spec.get("headers") or None)
    except requests.RequestException as exc:
        return _result(started=started, detail={"url": url},
                       error=f"{type(exc).__name__}: {exc}")

    expected = spec.get("expect_status", 200)
    expected = expected if isinstance(expected, list) else [expected]
    detail = {"url": url, "status": resp.status_code,
              "bytes": len(resp.content or b"")}
    if resp.status_code not in expected:
        return _result(started=started, detail=detail,
                       error=f"HTTP {resp.status_code}, expected {expected}")

    degraded, issues = False, []
    pointer = spec.get("expect_json")
    if pointer:
        try:
            document = resp.json()
        except ValueError:
            return _result(started=started, detail=detail,
                           error="response is not JSON")
        value = _pointer(document, spec.get("pointer") or "/")
        detail["value"] = value
        if "equals" in spec and value != spec["equals"]:
            degraded = True
            issues.append(f"{spec.get('pointer') or '/'} is {value!r}, "
                          f"expected {spec['equals']!r}")
        if value is None and "exists" in spec:
            degraded = True
            issues.append(f"{spec.get('pointer') or '/'} missing")
    if issues:
        detail["issues"] = issues

    warn = int((target.get("thresholds") or {}).get("warn_latency_ms") or LATENCY_WARN_MS)
    if not degraded and (time.time() - started) * 1000 > warn:
        degraded = True
        detail["issues"] = [f"slow: over {warn}ms"]

    return _result(ok=True, degraded=degraded, started=started, detail=detail)


def probe_tcp(target, ctx):
    spec = target.get("spec") or {}
    host = spec.get("host") or "127.0.0.1"
    port = int(spec.get("port") or 0)
    started = time.time()
    try:
        with socket.create_connection((host, port), timeout=_timeout(spec)):
            pass
    except OSError as exc:
        return _result(started=started, detail={"host": host, "port": port},
                       error=f"{type(exc).__name__}: {exc}")
    return _result(ok=True, started=started,
                   detail={"host": host, "port": port, "reachable": True})


def _couch_credentials(ctx):
    couch = ctx.get("couch") or {}
    return (couch.get("user") or "", couch.get("password") or "")


def probe_couchdb(target, ctx):
    """CouchDB reachability plus per-database size and document count."""
    spec = target.get("spec") or {}
    couch = ctx.get("couch") or {}
    base = (couch.get("url") or "http://127.0.0.1:5984").rstrip("/")
    auth = _couch_credentials(ctx)
    prefix = ctx.get("db_prefix") or ""
    timeout = _timeout(spec)
    started = time.time()
    try:
        up = requests.get(f"{base}/_up", auth=auth, timeout=timeout)
    except requests.RequestException as exc:
        return _result(started=started, detail={"url": base},
                       error=f"{type(exc).__name__}: {exc}")
    if up.status_code != 200:
        return _result(started=started, detail={"url": base, "status": up.status_code},
                       error=f"CouchDB _up returned {up.status_code}")

    databases, missing, total_docs, total_mb = [], [], 0, 0.0
    for name in spec.get("databases") or []:
        full = prefix + name
        try:
            resp = requests.get(f"{base}/{full}", auth=auth, timeout=timeout)
        except requests.RequestException as exc:
            missing.append({"db": full, "error": str(exc)})
            continue
        if resp.status_code != 200:
            missing.append({"db": full, "status": resp.status_code})
            continue
        try:
            info = resp.json()
        except ValueError:
            missing.append({"db": full, "error": "unreadable info"})
            continue
        docs = int(info.get("doc_count") or 0)
        size_mb = round(int(info.get("sizes", {}).get("file") or 0) / 1048576, 1)
        total_docs += docs
        total_mb += size_mb
        databases.append({"db": full, "docs": docs, "size_mb": size_mb})

    degraded = bool(missing)
    error = None
    if missing:
        error = "missing database(s): " + ", ".join(m.get("db", "?") for m in missing)
    return _result(ok=True, degraded=degraded, started=started, error=None if not degraded else error,
                   detail={"databases": databases, "missing": missing,
                           "total_docs": total_docs, "total_mb": round(total_mb, 1)})


def probe_redis(target, ctx):
    spec = target.get("spec") or {}
    started = time.time()
    try:
        import redis  # noqa: PLC0415 — optional dependency
    except Exception:
        return _result(started=started, error="redis client not installed")
    url = spec.get("url") or ctx.get("redis_url") or "redis://localhost:6379/0"
    try:
        client = redis.Redis.from_url(url, socket_timeout=_timeout(spec),
                                      socket_connect_timeout=_timeout(spec))
        info = client.info()
    except Exception as exc:
        return _result(started=started, detail={"url": url},
                       error=f"{type(exc).__name__}: {exc}")

    queues = {}
    for queue in spec.get("queues") or []:
        try:
            queues[queue] = int(client.llen(queue))
        except Exception:
            queues[queue] = None
    detail = {
        "url": url,
        "version": info.get("redis_version"),
        "used_mb": round(int(info.get("used_memory") or 0) / 1048576, 1),
        "clients": int(info.get("connected_clients") or 0),
        "queues": queues,
        "uptime_s": int(info.get("uptime_in_seconds") or 0),
    }
    degraded = False
    issues = []
    warn = int((target.get("thresholds") or {}).get("warn_queue") or 0)
    if warn and any(v is not None and v >= warn for v in queues.values()):
        degraded = True
        issues.append(f"queue depth at or above {warn}")
    if issues:
        detail["issues"] = issues
    return _result(ok=True, degraded=degraded, started=started, detail=detail)


def probe_filesystem(target, ctx):
    spec = target.get("spec") or {}
    path = spec.get("path") or "."
    started = time.time()
    if not os.path.exists(path):
        return _result(started=started, detail={"path": path}, error="path does not exist")
    try:
        st = os.statvfs(path)
    except OSError as exc:
        return _result(started=started, detail={"path": path},
                       error=f"{type(exc).__name__}: {exc}")

    total = st.f_blocks * st.f_frsize
    free = st.f_bavail * st.f_frsize
    free_gb = round(free / 1073741824, 1)
    free_percent = round(free / total * 100, 1) if total else 0.0
    thresholds = target.get("thresholds") or {}
    issues, degraded = [], False
    if spec.get("warn_free_gb") and free_gb < spec["warn_free_gb"]:
        degraded, issues = True, [f"only {free_gb} GB free"]
    if spec.get("warn_free_percent") and free_percent < spec["warn_free_percent"]:
        degraded = True
        issues.append(f"only {free_percent}% free")
    if spec.get("writable"):
        try:
            probe = os.path.join(path, ".acms-write-test")
            with open(probe, "w", encoding="utf-8") as fh:
                fh.write("ok")
            os.unlink(probe)
        except OSError as exc:
            return _result(started=started, detail={"path": path},
                           error=f"not writable: {exc}")

    detail = {"path": path, "free_gb": free_gb, "free_percent": free_percent,
              "issues": issues, "thresholds": thresholds}
    return _result(ok=True, degraded=degraded, started=started, detail=detail)


def probe_system(target, ctx):
    """An HTTP probe plus declared expectations on the JSON body.

    Used for the sibling systems' own ``/api/self`` readings: the check
    answers "is this system healthy", not merely "does the route exist".
    """
    result = probe_http(target, ctx)
    if not result["ok"]:
        return result
    spec = target.get("spec") or {}
    checks = spec.get("checks") or []
    if not checks:
        return result
    url = _absolute(spec.get("url") or "/", ctx)
    try:
        document = requests.get(url, timeout=_timeout(spec),
                                allow_redirects=True).json()
    except (requests.RequestException, ValueError) as exc:
        result["ok"] = False
        result["error"] = f"unreadable JSON: {exc}"
        return result

    issues = []
    for check in checks:
        pointer = check.get("pointer")
        value = _pointer(document, pointer)
        result["detail"].setdefault("values", {})[pointer] = value
        if "equals" in check and value != check["equals"]:
            issues.append(f"{pointer} is {value!r}, expected {check['equals']!r}")
        if "min" in check and (value is None or value < check["min"]):
            issues.append(f"{pointer} is {value!r}, below {check['min']}")
        if "max" in check and (value is None or value > check["max"]):
            issues.append(f"{pointer} is {value!r}, above {check['max']}")
    if issues:
        result["degraded"] = True
        result["detail"]["issues"] = issues
    return result


def probe_gauge(target, ctx):
    """Bound an engine gauge to the status machine (disk, RAM, load, CPU)."""
    spec = target.get("spec") or {}
    key = spec.get("metric")
    value = (ctx.get("metrics") or {}).get(key)
    started = time.time()
    if value is None:
        # Not a failure: the sampler has not produced a reading yet (startup,
        # restart), so the honest status is unknown, not down.
        return _result(started=started, skip=True, detail={"metric": key},
                       error=f"no reading for metric '{key}' yet")
    thresholds = target.get("thresholds") or {}
    direction = spec.get("direction") or "above"
    warn = thresholds.get("warn")
    alert = thresholds.get("alert")
    detail = {"metric": key, "value": value, "warn": warn, "alert": alert}
    breached = lambda limit: (value >= limit if direction == "above" else value <= limit)  # noqa: E731
    if alert is not None and breached(alert):
        return _result(started=started, detail=detail,
                       error=f"{key} at {value} beyond alert {alert}")
    if warn is not None and breached(warn):
        detail["issues"] = [f"{key} at {value} beyond warn {warn}"]
        return _result(ok=True, degraded=True, started=started, detail=detail)
    return _result(ok=True, started=started, detail=detail)


KINDS = {
    "http": probe_http,
    "tcp": probe_tcp,
    "couchdb": probe_couchdb,
    "redis": probe_redis,
    "filesystem": probe_filesystem,
    "system": probe_system,
    "gauge": probe_gauge,
}


def run(target, ctx):
    """Run one target's probe; unknown kinds are a configuration error."""
    kind = target.get("kind") or "http"
    probe = KINDS.get(kind)
    if not probe:
        return _result(error=f"unknown probe kind '{kind}'")
    try:
        return probe(target, ctx)
    except Exception as exc:  # defensive: probes must not take the engine down
        return _result(error=f"{type(exc).__name__}: {exc}")
