"""wos-poll — execute one WOS source read as a CTES task."""

import os
import sys


def _setup():
    here = os.path.dirname(os.path.abspath(__file__))
    root = here
    for _ in range(10):
        if os.path.isdir(os.path.join(root, "app")) and os.path.isfile(
                os.path.join(root, "app", "module", "wos", "sources", "__init__.py")):
            break
        parent = os.path.dirname(root)
        if parent == root:
            break
        root = parent
    sys.path.insert(0, os.path.join(root, "app", "module"))
    sys.path.insert(0, os.path.join(root, "app"))
    try:
        from dotenv import load_dotenv
        load_dotenv(os.path.join(root, ".env"))
    except Exception:
        pass
    return root


def _wos_base(payload):
    """Ingest base URL reachable from both host and CTES worker containers."""
    explicit = str((payload or {}).get("wos_base_url") or "").strip()
    if explicit:
        return explicit.rstrip("/")
    env = (os.environ.get("WOS_BASE_URL") or os.environ.get("WOS_SELF_URL") or "").strip()
    if env:
        return env.rstrip("/")
    port = os.environ.get("AUTOREGIA_PORT") or "8088"
    return f"http://127.0.0.1:{port}/wos"


def run(payload):
    _setup()
    from wos.sources import SOURCE_REGISTRY
    from wos.sources.http_util import post_json

    payload = payload or {}
    source_id = str(payload.get("source_id") or "").strip()
    source_name = str(payload.get("source") or "").strip()
    query = str(payload.get("query") or "").strip()
    since_ms = payload.get("since_ms")
    if not source_name or not query:
        raise ValueError("source and query are required")
    src = SOURCE_REGISTRY.get(source_name)
    if src is None:
        raise ValueError(f"unknown source '{source_name}'")

    observations = src.poll(query, since_ms)
    docs = [o.to_doc() for o in observations]
    written = rejected = 0
    if docs:
        wos_base = _wos_base(payload)
        res = post_json(f"{wos_base}/api/ingest", {"observations": docs}, timeout=120)
        written = int(res.get("written") or 0)
        rejected = int(res.get("rejected") or 0)
    last_observed = max((d.get("observed_at_ms") or 0 for d in docs), default=0)
    return {
        "source_id": source_id,
        "source": source_name,
        "query": query,
        "fetched": len(docs),
        "written": written,
        "rejected": rejected,
        "last_observed_ms": last_observed or None,
    }
