#!/usr/bin/env python3
"""Evaluate or rebuild the WOS Information Value Score projection.

Evaluation is deliberately separate from the web process and from CTES: it
uses the same scorer against the committed benchmark and prints the metrics
that decide whether a change is acceptable.

    make ivs-eval
    env/bin/python app/module/wos/ivs_cli.py --eval
    env/bin/python app/module/wos/ivs_cli.py --recompute --mode flush
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time

_HERE = os.path.dirname(os.path.abspath(__file__))
_APP = os.path.dirname(os.path.dirname(_HERE))
_REPO = os.path.dirname(_APP)
sys.path.insert(0, os.path.dirname(_HERE))
sys.path.insert(0, _APP)

from wos import ivs  # noqa: E402

BENCH = os.path.join(_HERE, "data", "ivs-benchmark.json")


def _spearman(xs: list[float], ys: list[float]) -> float:
    def ranks(vals):
        order = sorted(range(len(vals)), key=lambda i: vals[i])
        out = [0.0] * len(vals)
        i = 0
        while i < len(order):
            j = i
            while j + 1 < len(order) and vals[order[j + 1]] == vals[order[i]]:
                j += 1
            rank = (i + j) / 2.0 + 1.0
            for k in range(i, j + 1):
                out[order[k]] = rank
            i = j + 1
        return out

    rx, ry = ranks(xs), ranks(ys)
    n = len(xs)
    mx, my = sum(rx) / n, sum(ry) / n
    num = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    den = math.sqrt(sum((a - mx) ** 2 for a in rx) * sum((b - my) ** 2 for b in ry))
    return num / den if den else 0.0


def evaluate() -> dict:
    rows = json.load(open(BENCH, encoding="utf-8"))
    got, expected = [], []
    false_high = []
    errors = []
    for row in rows:
        scored = ivs.score_observation({"title": row["content"]})
        got.append(scored["ivs"])
        expected.append(row["expected_score"])
        errors.append(abs(scored["ivs"] - row["expected_score"]))
        if row["expected_score"] <= 25 and scored["ivs"] > 40:
            false_high.append(row["id"])
    pairs = [("T06", "T07"), ("T07", "T09"), ("T13", "T14"), ("T14", "T15"),
             ("T22", "T23"), ("T23", "T24"), ("T29", "T30"),
             ("T31", "T32"), ("T32", "T33")]
    by_id = {r["id"]: s for r, s in zip(rows, got)}
    mono = sum(1 for a, b in pairs if by_id[a] < by_id[b])
    return {
        "n": len(rows),
        "mae": round(sum(errors) / len(errors), 2),
        "max_error": max(errors),
        "spearman": round(_spearman(got, expected), 3),
        "false_high": false_high,
        "monotonic": f"{mono}/{len(pairs)}",
        "predicted": by_id,
    }


def print_eval(result: dict) -> None:
    print(f"n={result['n']}  MAE={result['mae']}  max={result['max_error']}  "
          f"spearman={result['spearman']}  monotonic={result['monotonic']}")
    if result["false_high"]:
        print("false-high:", ", ".join(result["false_high"]))
    for rid, score in sorted(result["predicted"].items()):
        print(f"  {rid}: {score}")


def recompute(mode: str, limit: int) -> dict:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(_REPO, ".env"))
    from support.storage import Store
    from wos import ivs_embed
    from wos.ivs_const import IVS_DOC_ID, IVS_META_ID

    store = Store("wos")
    obs = [d for d in store.all() if d.get("doc_type") == "observation"]
    projection = store.get(IVS_DOC_ID) or {}
    started = time.time()
    result = ivs.score_documents(obs, projection, mode=mode,
                                 embedder=ivs_embed.embed, limit=limit)
    if result["counts"]["scored"] or mode == "rebuild":
        store.put(result["projection"])
    meta = store.get(IVS_META_ID) or {"id": IVS_META_ID, "doc_type": "ivs_meta"}
    meta.update(result["meta"])
    meta["last_error"] = None
    meta["last_run_ms"] = int(time.time() * 1000)
    store.put(meta)
    return {**result["counts"], "engine": result["projection"].get("engine"),
            "seconds": round(time.time() - started, 2)}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--eval", action="store_true")
    parser.add_argument("--recompute", action="store_true")
    parser.add_argument("--mode", choices=("incremental", "rebuild"),
                        default="incremental")
    parser.add_argument("--limit", type=int, default=10000)
    parser.add_argument("--strict", action="store_true",
                        help="exit nonzero when the benchmark misses its gates")
    args = parser.parse_args(argv)
    if args.eval:
        result = evaluate()
        print_eval(result)
        if args.strict and (result["mae"] > 10 or result["max_error"] > 20
                            or result["false_high"]
                            or result["monotonic"].split("/")[0]
                            != result["monotonic"].split("/")[1]):
            return 1
        return 0
    if args.recompute:
        print(recompute(args.mode, args.limit))
        return 0
    parser.print_help()
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
