"""ACMS — resource collectors.

Reads the state of the machine the monitor runs on: CPU, load, memory,
swap, disks, I/O rates, the container's cgroup footprint, and the
``autoregia`` process itself. Every reading is a plain number under a
stable metric key, so the engine can keep a series without knowing what
the number means.

Two scopes are recorded on purpose:

* ``host`` — ``/proc`` is not namespaced for memory or load, so inside a
  container ``virtual_memory()`` and ``getloadavg()`` describe the *host*.
* ``container`` — the cgroup files describe this process's own limit.

Nothing here raises: a collector that cannot read its source simply
omits its metric. A monitor that crashes because the thing it monitors is
broken is not a monitor.
"""
from __future__ import annotations

import os
import time

try:  # psutil is installed in the image (PKTS/PWTS depend on it) but not
    import psutil  # in every bare venv — degrade to the /proc-only readers.
except Exception:  # pragma: no cover - import environment
    psutil = None

CGROUP_ROOT = "/sys/fs/cgroup"


# ── metric catalogue ───────────────────────────────────────────────────────
# key, label, unit, group, and whether it is a series worth charting.
CATALOG = [
    {"key": "cpu.percent", "label": "CPU", "unit": "%", "group": "CPU", "precision": 1},
    {"key": "cpu.load1", "label": "Load 1m", "unit": "load", "group": "CPU", "precision": 2},
    {"key": "cpu.load5", "label": "Load 5m", "unit": "load", "group": "CPU", "precision": 2},
    {"key": "cpu.load15", "label": "Load 15m", "unit": "load", "group": "CPU", "precision": 2},
    {"key": "mem.percent", "label": "Memory", "unit": "%", "group": "Memory", "precision": 1},
    {"key": "mem.used_mb", "label": "Memory used", "unit": "MB", "group": "Memory", "precision": 0},
    {"key": "mem.available_mb", "label": "Memory free", "unit": "MB", "group": "Memory", "precision": 0},
    {"key": "mem.cached_mb", "label": "Cache", "unit": "MB", "group": "Memory", "precision": 0},
    {"key": "swap.percent", "label": "Swap", "unit": "%", "group": "Memory", "precision": 1},
    {"key": "disk.root.percent", "label": "Disk /", "unit": "%", "group": "Disk", "precision": 1},
    {"key": "disk.root.free_gb", "label": "Free /", "unit": "GB", "group": "Disk", "precision": 1},
    {"key": "disk.repo.percent", "label": "Disk repo", "unit": "%", "group": "Disk", "precision": 1},
    {"key": "disk.repo.free_gb", "label": "Free repo", "unit": "GB", "group": "Disk", "precision": 1},
    {"key": "disk.read_mbps", "label": "Disk read", "unit": "MB/s", "group": "I/O", "precision": 2},
    {"key": "disk.write_mbps", "label": "Disk write", "unit": "MB/s", "group": "I/O", "precision": 2},
    {"key": "net.rx_mbps", "label": "Net in", "unit": "MB/s", "group": "I/O", "precision": 2},
    {"key": "net.tx_mbps", "label": "Net out", "unit": "MB/s", "group": "I/O", "precision": 2},
    {"key": "container.mem.percent", "label": "Container memory", "unit": "%", "group": "Container", "precision": 1},
    {"key": "container.mem.used_mb", "label": "Container used", "unit": "MB", "group": "Container", "precision": 0},
    {"key": "sys.procs", "label": "Processes", "unit": "count", "group": "Container", "precision": 0},
    {"key": "proc.autoregia_rss_mb", "label": "autoregia RSS", "unit": "MB", "group": "Container", "precision": 0},
    {"key": "proc.autoregia_cpu", "label": "autoregia CPU", "unit": "%", "group": "Container", "precision": 1},
]

CATALOG_BY_KEY = {m["key"]: m for m in CATALOG}

# Delta state for counter-derived rates.
_STATE = {"ts": 0.0, "disk": None, "net": None}


def reset():
    """Prime psutil's CPU counter so the first sample is not a zero."""
    _STATE.update({"ts": 0.0, "disk": None, "net": None})
    if psutil:
        try:
            psutil.cpu_percent(interval=None)
            psutil.Process().cpu_percent(interval=None)
        except Exception:
            pass


def available():
    return psutil is not None


def _read_int(path):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return int(fh.read().strip())
    except (OSError, ValueError):
        return None


def cgroup_memory():
    """Return (used_bytes, limit_bytes) for this container, or (None, None).

    Handles both cgroup v2 (``memory.current``/``memory.max``) and v1
    (``memory/memory.usage_in_bytes``/``memory.limit_in_bytes``). On a bare
    host neither is delegated, which is not an error.
    """
    used_v2 = _read_int(os.path.join(CGROUP_ROOT, "memory.current"))
    limit_v2 = _read_int(os.path.join(CGROUP_ROOT, "memory.max"))
    if used_v2 is not None:
        limit = limit_v2 if limit_v2 and limit_v2 < (1 << 60) else None
        return used_v2, limit
    used_v1 = _read_int(os.path.join(CGROUP_ROOT, "memory", "memory.usage_in_bytes"))
    limit_v1 = _read_int(os.path.join(CGROUP_ROOT, "memory", "memory.limit_in_bytes"))
    if used_v1 is not None:
        limit = limit_v1 if limit_v1 and limit_v1 < (1 << 60) else None
        return used_v1, limit
    return None, None


def _process_rows():
    """Container-visible processes, newest CPU reading included."""
    rows = []
    if not psutil:
        return rows
    for proc in psutil.process_iter(["pid", "name", "cmdline", "memory_info",
                                     "cpu_percent", "num_threads"]):
        try:
            info = proc.info
            mem = info.get("memory_info")
            cmd = " ".join(info.get("cmdline") or [])
            rows.append({
                "pid": info.get("pid"),
                "name": info.get("name") or "?",
                "cmd": cmd[:160],
                "rss_mb": round((mem.rss if mem else 0) / 1048576, 1),
                "cpu": round(info.get("cpu_percent") or 0.0, 1),
                "threads": info.get("num_threads") or 0,
            })
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    return rows


def sample(disk_paths=None):
    """One resource reading: ``{metric_key: value}``.

    ``disk_paths`` is a list of ``{"alias", "path"}``; each contributes a
    ``disk.<alias>.percent`` and ``disk.<alias>.free_gb`` series.
    """
    values = {}
    if not psutil:
        return values

    now = time.time()
    try:
        values["cpu.percent"] = round(psutil.cpu_percent(interval=None), 1)
    except Exception:
        pass
    try:
        load1, load5, load15 = os.getloadavg()
        values["cpu.load1"] = round(load1, 2)
        values["cpu.load5"] = round(load5, 2)
        values["cpu.load15"] = round(load15, 2)
    except OSError:
        pass

    try:
        mem = psutil.virtual_memory()
        values["mem.percent"] = round(mem.percent, 1)
        values["mem.used_mb"] = round(mem.used / 1048576)
        values["mem.available_mb"] = round(mem.available / 1048576)
        values["mem.cached_mb"] = round(getattr(mem, "cached", 0) / 1048576)
        swap = psutil.swap_memory()
        values["swap.percent"] = round(swap.percent, 1)
    except Exception:
        pass

    for entry in disk_paths or []:
        alias, path = entry.get("alias"), entry.get("path")
        if not alias or not path:
            continue
        try:
            usage = psutil.disk_usage(path)
        except OSError:
            continue
        values[f"disk.{alias}.percent"] = round(usage.percent, 1)
        values[f"disk.{alias}.free_gb"] = round(usage.free / 1073741824, 1)

    # Rates come from counter deltas; the first sample establishes the base.
    previous = _STATE["ts"]
    elapsed = max(now - previous, 1e-6) if previous else 0
    try:
        disk_io = psutil.disk_io_counters()
        if disk_io:
            if _STATE["disk"] and elapsed:
                read = disk_io.read_bytes - _STATE["disk"].read_bytes
                write = disk_io.write_bytes - _STATE["disk"].write_bytes
                values["disk.read_mbps"] = round(read / elapsed / 1048576, 2)
                values["disk.write_mbps"] = round(write / elapsed / 1048576, 2)
            _STATE["disk"] = disk_io
    except Exception:
        pass
    try:
        net_io = psutil.net_io_counters()
        if net_io:
            if _STATE["net"] and elapsed:
                rx = net_io.bytes_recv - _STATE["net"].bytes_recv
                tx = net_io.bytes_sent - _STATE["net"].bytes_sent
                values["net.rx_mbps"] = round(rx / elapsed / 1048576, 2)
                values["net.tx_mbps"] = round(tx / elapsed / 1048576, 2)
            _STATE["net"] = net_io
    except Exception:
        pass

    used, limit = cgroup_memory()
    if used is not None:
        values["container.mem.used_mb"] = round(used / 1048576)
        if limit:
            values["container.mem.percent"] = round(used / limit * 100, 1)

    rows = _process_rows()
    if rows:
        values["sys.procs"] = len(rows)
        own = [r for r in rows if "app/app.py" in r["cmd"] or "app.py" in r["cmd"]]
        if own:
            values["proc.autoregia_rss_mb"] = round(sum(r["rss_mb"] for r in own), 1)
            values["proc.autoregia_cpu"] = round(sum(r["cpu"] for r in own), 1)

    if previous:
        _STATE["ts"] = now
    else:
        _STATE["ts"] = now
    return values


def snapshot(disk_paths=None):
    """Detailed on-demand view for the Resources surface."""
    out = {"available": available(), "ts": int(time.time() * 1000)}
    if not psutil:
        return out
    try:
        out["cpu"] = {
            "percent": round(psutil.cpu_percent(interval=None), 1),
            "cores": psutil.cpu_count(logical=True),
            "physical": psutil.cpu_count(logical=False),
            "per_core": [round(v, 1) for v in psutil.cpu_percent(percpu=True, interval=None)],
            "freq_mhz": (lambda f: round(f.current, 0) if f else None)(psutil.cpu_freq()),
        }
        out["load"] = [round(v, 2) for v in os.getloadavg()]
    except Exception:
        out["cpu"], out["load"] = {}, []
    try:
        mem = psutil.virtual_memory()
        swap = psutil.swap_memory()
        out["memory"] = {
            "total_gb": round(mem.total / 1073741824, 1),
            "used_gb": round(mem.used / 1073741824, 1),
            "available_gb": round(mem.available / 1073741824, 1),
            "cached_gb": round(getattr(mem, "cached", 0) / 1073741824, 1),
            "percent": round(mem.percent, 1),
            "swap_total_gb": round(swap.total / 1073741824, 1),
            "swap_percent": round(swap.percent, 1),
        }
    except Exception:
        out["memory"] = {}

    disks = []
    for entry in disk_paths or []:
        try:
            usage = psutil.disk_usage(entry["path"])
            st = os.statvfs(entry["path"])
        except (OSError, KeyError):
            continue
        inode_total = st.f_files or 0
        inode_free = st.f_favail or 0
        disks.append({
            "alias": entry["alias"],
            "path": entry["path"],
            "total_gb": round(usage.total / 1073741824, 1),
            "used_gb": round(usage.used / 1073741824, 1),
            "free_gb": round(usage.free / 1073741824, 1),
            "percent": round(usage.percent, 1),
            "inode_percent": (round((inode_total - inode_free) / inode_total * 100, 1)
                              if inode_total else None),
        })
    out["disks"] = disks

    used, limit = cgroup_memory()
    out["container"] = {
        "used_mb": round(used / 1048576) if used is not None else None,
        "limit_mb": round(limit / 1048576) if limit else None,
        "percent": round(used / limit * 100, 1) if used and limit else None,
        "scope": "cgroup",
    }

    rows = _process_rows()
    out["processes"] = len(rows)
    out["top"] = sorted(rows, key=lambda r: r["rss_mb"], reverse=True)[:8]
    out["rates"] = {}
    try:
        out["boot_ts"] = int(psutil.boot_time() * 1000)
        out["uptime_s"] = int(time.time() - psutil.boot_time())
    except Exception:
        out["boot_ts"], out["uptime_s"] = None, None
    return out
