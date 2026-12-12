"""wos-semantic — rebuild the WOS semantic atlas outside the WOS web process."""

import json
import os
import sys


def _setup():
    here = os.path.dirname(os.path.abspath(__file__))
    root = here
    for _ in range(10):
        if os.path.isdir(os.path.join(root, "app")) and os.path.isfile(
                os.path.join(root, "app", "module", "wos", "embedding.py")):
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


def _labels(root):
    path = os.path.join(root, "app", "module", "wos", "config", "topic-labels.json")
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def run(payload):
    root = _setup()
    from support.storage import Store
    from wos import embedding

    store = Store("wos")
    obs = [d for d in store.all() if d.get("doc_type") == "observation"]
    overrides = payload.get("overrides") or _labels(root)
    result = embedding.recompute(store, observations=obs, overrides=overrides)
    meta = result.get("meta") or {}
    if meta.get("backend") == "none":
        raise RuntimeError(meta.get("reason") or "no embedding backend")
    return {
        "ok": True,
        "backend": meta.get("backend"),
        "k": meta.get("k"),
        "n": meta.get("n"),
        "projection": meta.get("projection"),
        "observations": len(obs),
        "updated_at_ms": meta.get("updated_at_ms"),
    }
