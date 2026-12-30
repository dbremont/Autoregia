"""WOS semantic embedding — the whole-corpus atlas, computed as a batch.

The semantic view needs one thing the rest of the subsystem does not: every
observation projected into a shared 2-D plane, with its cluster and label.
That is a batch job (expensive on first run: the embedding model downloads
once) and its result is stored as a single ``SEMANTIC-current`` document.

Pipeline:

1. Embed every observation with **Model2Vec** static embeddings
   (``minishlab/potion-base-8M`` — ~8M params, ~30 MB, CPU-only, no ONNX/torch)
   or, when that is unavailable, the lexical TF-IDF fallback.
2. Cluster in the *embedding* space (spherical k-means) — not in 2-D.
3. Project to 2-D with PCA (deterministic, numpy only). UMAP is opt-in via
   ``WOS_SEMANTIC_UMAP=1`` for hosts that can afford its dependency stack.
4. Per cluster: centroid, convex hull, top terms, and a human label.

This module deliberately imports :mod:`wos.clustering` for the k-means and
labelling primitives: one tokenizer, one set of labels.
"""
from __future__ import annotations

import math
import os
import sys
import time
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from wos import clustering  # noqa: E402
from wos.analytics import _text, tokenize, cluster_agg  # noqa: E402

SEMANTIC_DOC_ID = "SEMANTIC-current"
CLUSTERS_DOC_ID = "CLUSTERS-current"

# Geometry is normalised to [-1, 1] so the client never has to guess axes and
# every recompute looks like the same map.
_NORM = 1.0


def _numpy():
    try:
        import numpy as np
        return np
    except Exception:
        return None


def _pca(matrix, dims: int, np):
    """Deterministic PCA reduction via SVD (no sklearn needed)."""
    X = np.asarray(matrix, dtype=np.float64)
    X = X - X.mean(axis=0, keepdims=True)
    U, S, _Vt = np.linalg.svd(X, full_matrices=False)
    return U[:, :dims] * S[:dims]


def _normalise(coords, np):
    lo = coords.min(axis=0)
    span = coords.max(axis=0) - lo
    span[span == 0] = 1.0
    scaled = (coords - lo) / span
    return scaled * (2 * _NORM) - _NORM


def _static_matrix(items: list[tuple[str, str]], np):
    """Model2Vec static embeddings — small, fast, CPU-only."""
    from model2vec import StaticModel

    name = os.environ.get("WOS_EMBED_MODEL", "minishlab/potion-base-8M")
    model = StaticModel.from_pretrained(name)
    embs = np.asarray(model.encode([text for _id, text in items]), dtype=np.float32)
    norms = np.linalg.norm(embs, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    return embs / norms, f"model2vec:{name}", embs.shape[1]


def project(matrix, np) -> tuple[object, str]:
    """PCA 2-D by default; UMAP only when explicitly enabled on a beefy host."""
    if os.environ.get("WOS_SEMANTIC_UMAP") == "1":
        try:
            import umap

            reduced = _pca(matrix, min(50, matrix.shape[1]), np)
            reducer = umap.UMAP(
                n_components=2, metric="cosine", n_neighbors=15,
                min_dist=0.1, random_state=7, n_jobs=1, verbose=False,
            )
            return _normalise(np.asarray(reducer.fit_transform(reduced)), np), "umap"
        except Exception:
            pass
    coords = _pca(matrix, 2, np)
    return _normalise(coords, np), "pca"


def convex_hull(points: list[list[float]]) -> list[list[float]]:
    """Monotonic-chain hull, returned closed and rounded."""
    pts = sorted({(round(x, 4), round(y, 4)) for x, y in points})
    if len(pts) <= 2:
        return [list(p) for p in pts]

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    upper = []
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    hull = lower[:-1] + upper[:-1]
    return [list(p) for p in hull]


def _cluster_terms(obs_items: list[dict], indices: list[int], n: int = 8) -> list[str]:
    from collections import Counter

    c: Counter = Counter()
    for i in indices:
        for t in tokenize(obs_items[i]["text"]):
            c[t] += 1
    return [t for t, _ in c.most_common(n)]


def _empty(reason: str) -> dict:
    now = int(time.time() * 1000)
    return {
        "points": [], "clusters": [], "assignments": {},
        "meta": {"backend": "none", "projection": "none", "k": 0,
                 "n": 0, "reason": reason, "updated_at_ms": now},
    }


def compute_semantic(observations: list[dict], k: int | None = None,
                     overrides: dict | None = None) -> dict:
    """Build the atlas payload for a corpus snapshot.

    ``overrides`` maps a cluster id (``c1``, ``c2`` …) to
    ``{"label": str, "description": str}`` so a reader can name the regions
    the clustering only describes with its top terms.
    """
    np = _numpy()
    if np is None:
        return _empty("numpy is not installed")

    obs_items = [
        {"id": o.get("id") or o.get("_id") or "", "text": _text(o).strip(), "obs": o}
        for o in observations
        if (o.get("title") or o.get("body"))
    ]
    n = len(obs_items)
    if n < 6:
        return _empty(f"too few items ({n})")
    if k is None:
        k = max(2, min(12, int(math.sqrt(n / 2))))

    matrix, backend = None, None
    try:
        matrix, backend, _dim = _static_matrix(
            [(it["id"], it["text"]) for it in obs_items], np)
    except Exception:
        try:
            matrix, backend, _dim = clustering._lexical_matrix(
                [(it["id"], it["text"]) for it in obs_items])
        except Exception:
            matrix, backend = None, None
    if matrix is None:
        return _empty("no embedding backend available")

    labels = clustering._kmeans(matrix, k)
    coords, projection = project(matrix, np)

    by_cluster: dict[str, list[int]] = defaultdict(list)
    for i, lab in enumerate(labels):
        by_cluster[f"c{int(lab) + 1}"].append(i)

    overrides = overrides or {}
    clusters = []
    points = []
    assignments: dict[str, dict] = {}
    for cid, indices in by_cluster.items():
        pts = [[float(coords[i][0]), float(coords[i][1])] for i in indices]
        terms = _cluster_terms(obs_items, indices)
        ov = overrides.get(cid) or {}
        label = ov.get("label") or (", ".join(terms[:3]) or cid)
        description = ov.get("description") or (", ".join(terms[:6]) or "no terms yet")
        cx = sum(p[0] for p in pts) / len(pts)
        cy = sum(p[1] for p in pts) / len(pts)
        clusters.append({
            "cluster_id": cid,
            "label": label,
            "description": description,
            "terms": terms,
            "count": len(indices),
            "centroid": [round(cx, 4), round(cy, 4)],
            "hull": convex_hull(pts),
        })
        for i in indices:
            it = obs_items[i]
            o = it["obs"]
            assignments[it["id"]] = {"cluster_id": cid, "label": label}
            points.append({
                "id": it["id"],
                "x": round(float(coords[i][0]), 4),
                "y": round(float(coords[i][1]), 4),
                "c": cid,
                "s": o.get("source") or "?",
                "ms": o.get("observed_at_ms") or 0,
                "t": (o.get("title") or o.get("body") or "")[:100],
            })

    clusters.sort(key=lambda c: -c["count"])
    return {
        "points": points,
        "clusters": clusters,
        "assignments": assignments,
        "meta": {
            "backend": backend,
            "projection": projection,
            "k": len(clusters),
            "n": n,
            "updated_at_ms": int(time.time() * 1000),
        },
    }


def recompute(store, observations: list[dict] | None = None,
              overrides: dict | None = None) -> dict:
    """Compute the atlas and persist it, mirroring assignments for filtering.

    A failed/missing backend is *not* written: a thin container (no numpy)
    must never wipe a snapshot that was computed on the host.
    """
    obs = observations if observations is not None else [
        d for d in store.all() if d.get("doc_type") == "observation"]
    result = compute_semantic(obs, overrides=overrides)
    if (result.get("meta") or {}).get("backend") == "none":
        return result

    doc = {"id": SEMANTIC_DOC_ID, "doc_type": "semantic",
           "created_at_ms": int(time.time() * 1000), **result}
    store.put(doc)

    if result.get("assignments"):
        cl = store.get(CLUSTERS_DOC_ID) or {"id": CLUSTERS_DOC_ID, "doc_type": "clusters"}
        cl["assignments"] = result["assignments"]
        cl["meta"] = dict(result["meta"])
        cl["projection"] = {p["id"]: [p["x"], p["y"]] for p in result["points"]}
        try:
            cl["cluster_agg"] = cluster_agg(obs, result["assignments"])
        except Exception:
            pass
        store.put(cl)
    return result


# ── windowing: one snapshot, several ranges ─────────────────────────────────
def _day_key(ms: int) -> str:
    from datetime import datetime, timezone

    return datetime.fromtimestamp((ms or 0) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")


def _pct(cur: int, prev: int) -> float:
    if prev:
        # A short history produces five-digit ratios; cap the display so the
        # ranking stays readable ("+3205%" is not a useful number).
        return max(-999.9, min(999.9, round((cur - prev) / prev * 100, 1)))
    return 100.0 if cur else 0.0


def _sample_points(points: list[dict], cap: int) -> list[dict]:
    """Deterministic, region-aware sample for the scatter.

    Counts and evolution use every point; the map only needs a representative
    slice. Allocation is proportional to region size (with a floor so small
    regions still show), and the chosen index is an even stride across time.
    """
    if len(points) <= cap or cap <= 0:
        return points
    by: dict[str, list[dict]] = defaultdict(list)
    for p in points:
        by[p.get("c") or "?"].append(p)
    total = len(points)
    floor = max(6, min(25, cap // max(1, len(by) * 3)))
    alloc = {cid: max(floor, int(round(cap * len(ps) / total))) for cid, ps in by.items()}
    over = sum(alloc.values()) - cap
    for cid in sorted(alloc, key=lambda c: (-alloc[c], c)):
        if over <= 0:
            break
        take = min(over, max(0, alloc[cid] - floor))
        alloc[cid] -= take
        over -= take

    out = []
    for cid in sorted(by):
        ps = sorted(by[cid], key=lambda p: (p.get("ms") or 0, p.get("id") or ""))
        q = min(alloc.get(cid, 0), len(ps))
        if q >= len(ps):
            out.extend(ps)
        elif q > 1:
            step = (len(ps) - 1) / (q - 1)
            out.extend(ps[int(round(i * step))] for i in range(q))
        elif q == 1:
            out.append(ps[len(ps) // 2])
    return out


def semantic_window(doc: dict, hours: float = 0) -> dict:
    """Clip a stored atlas to ``hours`` and derive growth + evolution.

    ``hours = 0`` means all time. Growth compares the window with the equally
    long window immediately before it, so the percentages mean the same thing
    at every range. The anchor is the newest observation, not the wall clock:
    a quiet polling window must not make the whole map look empty.
    """
    points = doc.get("points") or []
    meta = {"k": 0, "backend": "none", "projection": "none", **(doc.get("meta") or {})}
    if not points:
        return {"meta": meta, "points": [], "clusters": [], "evolution": {"buckets": [], "series": []},
                "insights": [], "coverage": {"docs": 0, "first_ms": 0, "last_ms": 0}}

    times = [p.get("ms") or 0 for p in points if p.get("ms")]
    # Some feeds publish future-dated items. Anchor at the newest *non-future*
    # observation: clamp to the clock so one bogus 2027 timestamp cannot empty
    # the 7d/30d windows.
    now = int(time.time() * 1000)
    anchor = min(max(times), now) if times else int(doc.get("created_at_ms") or 0) or now
    span = int(hours * 3_600_000) if hours else 0
    cut = anchor - span if span else 0
    prev_cut = cut - span if span else 0

    if span:
        inwin = [p for p in points if cut <= (p.get("ms") or 0) <= anchor]
    else:
        inwin = list(points)
    prev = [p for p in points if span and prev_cut <= (p.get("ms") or 0) < cut]

    cur_counts: dict[str, int] = defaultdict(int)
    prev_counts: dict[str, int] = defaultdict(int)
    day_counts: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for p in inwin:
        cid = p.get("c") or "?"
        cur_counts[cid] += 1
        if p.get("ms"):
            day_counts[_day_key(p["ms"])][cid] += 1
    if span:
        for p in prev:
            prev_counts[p.get("c") or "?"] += 1

    buckets = sorted(day_counts)
    totals = [sum(day_counts[b].values()) for b in buckets]

    by_cluster: dict[str, list[dict]] = defaultdict(list)
    for p in inwin:
        by_cluster[p.get("c") or "?"].append(p)

    clusters = []
    for c in doc.get("clusters") or []:
        cid = c.get("cluster_id")
        cur = cur_counts.get(cid, 0)
        if not cur:
            continue
        # Hull from every in-window point; the sample would make the shape lie.
        hull = convex_hull([[p["x"], p["y"]] for p in by_cluster.get(cid, [])])
        clusters.append({
            **c,
            "hull": hull,
            "count": cur,
            "growth": _pct(cur, prev_counts.get(cid, 0)) if span else 0.0,
            "sparkline": [day_counts[b].get(cid, 0) for b in buckets],
        })
    clusters.sort(key=lambda c: -c["count"])

    series = [{
        "name": c["label"],
        "cluster_id": c["cluster_id"],
        "data": [round(day_counts[b].get(c["cluster_id"], 0) / totals[i] * 100, 1) if totals[i] else 0
                 for i, b in enumerate(buckets)],
    } for c in clusters]

    insights = _insights(clusters)
    try:
        cap = int(os.environ.get("WOS_SEMANTIC_SAMPLE", "1500"))
    except ValueError:
        cap = 1500
    sample = _sample_points(inwin, cap)
    return {
        "meta": {**meta, "window_hours": hours,
                 "points_total": len(inwin), "points_shown": len(sample)},
        "points": sample,
        "clusters": clusters,
        "evolution": {"buckets": buckets, "series": series},
        "insights": insights,
        "coverage": {
            "docs": len(inwin),
            "first_ms": min((p.get("ms") or 0) for p in inwin) if inwin else 0,
            "last_ms": max((p.get("ms") or 0) for p in inwin) if inwin else 0,
            "anchor_ms": anchor,
        },
    }


def _insights(clusters: list[dict]) -> list[dict]:
    if not clusters:
        return []
    out = []
    by_count = sorted(clusters, key=lambda c: -c["count"])
    core = by_count[0]
    out.append({
        "icon": "circle-dot",
        "title": "Stable core",
        "text": f"{core['label']} is the largest region with {core['count']} observations.",
    })
    rising = [c for c in clusters if c["count"] >= 3]
    if rising:
        top = max(rising, key=lambda c: c["growth"])
        if top["growth"] > 0:
            out.append({
                "icon": "trending-up",
                "title": "Topic shift detected",
                "text": f"{top['label']} is up {top['growth']:g}% against the preceding window.",
            })
    if len(clusters) > 1:
        second = by_count[1]
        out.append({
            "icon": "layers",
            "title": "Secondary region",
            "text": f"{second['label']} follows with {second['count']} observations.",
        })
    return out[:3]
