"""wos-cluster — recompute WOS topic clusters outside the WOS web process."""

import os
import sys


def _setup():
    here = os.path.dirname(os.path.abspath(__file__))
    root = here
    for _ in range(10):
        if os.path.isdir(os.path.join(root, "app")) and os.path.isfile(
                os.path.join(root, "app", "module", "wos", "clustering.py")):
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


def run(payload):
    _setup()
    from support.storage import Store
    from wos import analytics, clustering

    store = Store("wos")
    obs = [d for d in store.all() if d.get("doc_type") == "observation"]
    result = clustering.compute_clusters(obs, k=(payload or {}).get("k"))
    doc = {
        "id": "CLUSTERS-current",
        "doc_type": "clusters",
        "assignments": result["assignments"],
        "meta": result["meta"],
        "centroids": result.get("centroids", {}),
        "projection": result.get("projection", {}),
        "cluster_agg": analytics.cluster_agg(obs, result["assignments"]),
    }
    store.put(doc)
    return {
        "ok": True,
        "k": result["meta"].get("k"),
        "backend": result["meta"].get("backend"),
        "assigned": len(result["assignments"]),
        "observations": len(obs),
    }
