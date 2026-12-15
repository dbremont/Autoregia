"""CTES execution backends — run a handle in a self-contained environment.

Two backends share one contract (``runner.py``: JSON payload on stdin, one
JSON envelope on stdout, exit code carries success):

- ``subprocess`` — the venv's own python runs the shim directly. Fast, no
  isolation; the default for tests and development.
- ``docker`` — ``docker run --rm -i --network none`` with the handle package
  and the shim mounted read-only: each run executes in a disposable,
  network-less container — the self-contained execution environment.
  Requires the docker CLI on the host; unavailable inside the deployed
  ``autoregia`` container (which has no docker socket).

Selection: ``CTES_EXEC_BACKEND`` (``docker`` | ``subprocess`` | ``auto`` —
default ``auto`` = docker when the CLI is present, else subprocess).
"""
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
RUNNER = os.path.join(HERE, "runner.py")

DOCKER_IMAGE = os.environ.get("CTES_DOCKER_IMAGE", "python:3.12-alpine")
DOCKER_MEM = os.environ.get("CTES_DOCKER_MEM", "256m")
DOCKER_CPUS = os.environ.get("CTES_DOCKER_CPUS", "1")


def docker_available():
    """True when the docker CLI exists on this host."""
    return shutil.which("docker") is not None


def docker_image_ready(image=None):
    """True when *image* exists locally (no pull is ever attempted)."""
    if not docker_available():
        return False
    proc = subprocess.run(["docker", "image", "inspect", image or DOCKER_IMAGE],
                          capture_output=True)
    return proc.returncode == 0


def default_backend():
    chosen = os.environ.get("CTES_EXEC_BACKEND", "auto").strip().lower()
    if chosen in ("docker", "subprocess"):
        return chosen
    return "docker" if docker_available() else "subprocess"


def backend_info():
    return {
        "default": default_backend(),
        "docker_cli": docker_available(),
        "docker_image": DOCKER_IMAGE,
        "docker_image_ready": docker_image_ready(),
    }


def _profiles():
    """Runtime profiles from ``CTES_RUNTIME_PROFILES`` (JSON object).

    A profile is ``{"mode": "subprocess" | "docker" | "http", ...}``. ``http``
    points at a warm runtime agent (``runtime_agent.py``); it keeps heavy
    dependencies loaded across tasks. Invalid JSON is ignored: the light path
    must never fail because an optional profile is misconfigured.
    """
    raw = os.environ.get("CTES_RUNTIME_PROFILES", "").strip()
    if not raw:
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        return {}
    if not isinstance(data, dict):
        return {}
    profiles = {}
    for name, config in data.items():
        if not isinstance(config, dict):
            continue
        mode = str(config.get("mode") or "").strip().lower()
        if mode not in ("subprocess", "docker", "http"):
            continue
        clean = dict(config)
        clean["mode"] = mode
        profiles[str(name)] = clean
    return profiles


def profile_info():
    """Public profile registry: no tokens or credentials."""
    out = {}
    for name, config in _profiles().items():
        out[name] = {
            "mode": config["mode"],
            "url": config.get("url"),
            "image": config.get("image"),
            "network": bool(config.get("network", False)),
        }
    return out


def _http_execute(profile, config, pkg_dir, entry_point, payload, timeout_s):
    """Send one task to a warm runtime agent; return a normal outcome dict."""
    url = str(config.get("url") or "").strip()
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError(f"runtime profile {profile!r} has no valid http url")
    body = json.dumps({
        "handle_id": os.path.basename(os.path.normpath(pkg_dir)),
        "entry_point": entry_point,
        "payload": payload if payload is not None else {},
        "timeout_s": timeout_s,
        "network": bool(config.get("network", False)),
    }).encode("utf-8")
    headers = {"Content-Type": "application/json", "User-Agent": "CTES-runtime/1"}
    token = os.environ.get("CTES_RUNTIME_TOKEN") or config.get("token")
    if token:
        headers["X-CTES-Runtime-Token"] = str(token)
    started = time.monotonic()
    try:
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=timeout_s + 15) as res:
            raw = res.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        return {
            "status": "failed", "exit_code": exc.code, "stdout": "", "stderr": raw,
            "result": None, "error": f"runtime {profile} HTTP {exc.code}",
            "backend": f"runtime:{profile}",
            "duration_ms": int((time.monotonic() - started) * 1000),
        }
    except Exception as exc:
        return {
            "status": "failed", "exit_code": -1, "stdout": "", "stderr": "",
            "result": None,
            "error": f"runtime {profile} failed: {type(exc).__name__}: {exc}",
            "backend": f"runtime:{profile}",
            "duration_ms": int((time.monotonic() - started) * 1000),
        }
    try:
        result = json.loads(raw)
    except ValueError:
        result = None
    if not isinstance(result, dict) or "status" not in result:
        return {
            "status": "failed", "exit_code": -1, "stdout": "", "stderr": raw[:2000],
            "result": None, "error": f"runtime {profile} returned no outcome",
            "backend": f"runtime:{profile}",
            "duration_ms": int((time.monotonic() - started) * 1000),
        }
    result["backend"] = f"runtime:{profile}"
    result.setdefault("duration_ms", int((time.monotonic() - started) * 1000))
    return result


def _docker_cmd(pkg_dir, entry_point, image, network, name):
    cmd = ["docker", "run", "--rm", "-i", "--name", name]
    if not network:
        cmd += ["--network", "none"]
    if DOCKER_MEM:
        cmd += ["--memory", DOCKER_MEM]
    if DOCKER_CPUS:
        cmd += ["--cpus", DOCKER_CPUS]
    cmd += ["-v", f"{pkg_dir}:/handle:ro",
            "-v", f"{RUNNER}:/ctes_runner.py:ro",
            "-w", "/handle"]
    cmd += [image, "python", "/ctes_runner.py", "/handle", entry_point]
    return cmd


def _docker_kill(name):
    """Best-effort removal of a timed-out container."""
    subprocess.run(["docker", "rm", "-f", name], capture_output=True)


def _as_text(data):
    if data is None:
        return ""
    return data.decode("utf-8", "replace") if isinstance(data, bytes) else data


def _parse_envelope(stdout):
    """Return the result envelope from process stdout, or None.

    The shim writes the envelope as the only stdout line, but scan from the
    end anyway so stray fd-1 output can never masquerade as a result.
    """
    for line in reversed(stdout.splitlines()):
        line = line.strip()
        if not line:
            continue
        try:
            env = json.loads(line)
        except ValueError:
            continue
        if isinstance(env, dict) and "ok" in env:
            return env
    return None


def execute(pkg_dir, entry_point, payload, timeout_s, *, image=None,
            network=False, backend=None, runtime=None, run_id="run"):
    """Execute a handle; returns a raw outcome dict (no run-record policy).

    ``runtime`` selects an optional profile. An unconfigured profile falls
    back to the handle/default backend, so the light path keeps working when
    a heavy runtime is not deployed. status: completed | failed | timed_out.
    ``result``/``error`` come from the envelope; ``stdout``/``stderr`` are
    the raw process streams (stdout is the envelope channel, stderr is the
    handle's log + tracebacks).
    """
    profile = (runtime or "").strip().lower()
    config = _profiles().get(profile) if profile not in ("", "light", "local") else None
    if config:
        mode = config["mode"]
        if mode == "http":
            try:
                return _http_execute(profile, config, pkg_dir, entry_point,
                                     payload, timeout_s)
            except Exception as exc:
                return {
                    "status": "failed", "exit_code": -1, "stdout": "", "stderr": "",
                    "result": None,
                    "error": f"runtime {profile} failed: {type(exc).__name__}: {exc}",
                    "backend": f"runtime:{profile}", "duration_ms": 0,
                }
        if mode == "docker":
            backend = "docker"
            image = config.get("image") or image
            network = bool(config.get("network", network))
        elif mode == "subprocess":
            backend = "subprocess"

    backend = (backend or default_backend()).strip().lower()
    if backend not in ("docker", "subprocess"):
        backend = default_backend()
    image = image or DOCKER_IMAGE
    stdin_text = json.dumps(payload if payload is not None else {})

    if backend == "docker":
        cmd = _docker_cmd(pkg_dir, entry_point, image, network, f"ctes-{run_id}")
    else:
        backend = "subprocess"  # normalize e.g. "auto" callers
        cmd = [sys.executable, RUNNER, pkg_dir, entry_point]

    started = time.monotonic()
    try:
        proc = subprocess.run(cmd, input=stdin_text, capture_output=True,
                              text=True, timeout=timeout_s, cwd=pkg_dir)
    except subprocess.TimeoutExpired as exc:
        if backend == "docker":
            _docker_kill(f"ctes-{run_id}")
        return {
            "status": "timed_out", "exit_code": None,
            "stdout": _as_text(exc.stdout), "stderr": _as_text(exc.stderr),
            "result": None,
            "error": f"timed out after {timeout_s}s",
            "backend": backend,
            "duration_ms": int((time.monotonic() - started) * 1000),
        }
    except OSError as exc:
        return {
            "status": "failed", "exit_code": -1, "stdout": "", "stderr": "",
            "result": None, "error": f"{backend} backend failed: {exc}",
            "backend": backend,
            "duration_ms": int((time.monotonic() - started) * 1000),
        }

    duration_ms = int((time.monotonic() - started) * 1000)
    stdout, stderr = proc.stdout or "", proc.stderr or ""
    env = _parse_envelope(stdout)
    if env is None:
        status, result = "failed", None
        error = (f"no result envelope (exit {proc.returncode}); "
                 f"stdout={stdout[:200]!r}")
    elif env.get("ok"):
        status, result, error = "completed", env.get("result"), None
    else:
        status, result = "failed", None
        error = env.get("error") or "handle error"
    return {
        "status": status, "exit_code": proc.returncode,
        "stdout": stdout, "stderr": stderr,
        "result": result, "error": error, "backend": backend,
        "duration_ms": duration_ms,
    }
