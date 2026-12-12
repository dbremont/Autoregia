#!/usr/bin/env python3
"""Fetch the optional IVS static embedding model with checksum verification.

Used by the Docker build and available on a host that wants the embedding
pass without relying on the Hugging Face cache:

    env/bin/python app/module/wos/bin/fetch_ivs_model.py
"""
from __future__ import annotations

import hashlib
import os
import sys
import urllib.request

FILES = {
    "model.safetensors": "f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2",
    "tokenizer.json": "e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50",
}
DEFAULT_MODEL = "minishlab/potion-base-8M"


def main() -> int:
    base = os.environ.get("WOS_IVS_EMBED_MODEL", DEFAULT_MODEL)
    out = os.environ.get("WOS_IVS_MODEL_DIR") or os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "data", "ivs-model")
    os.makedirs(out, exist_ok=True)
    for name, digest in FILES.items():
        dest = os.path.join(out, name)
        if os.path.isfile(dest):
            continue
        url = f"https://huggingface.co/{base}/resolve/main/{name}"
        print(f"[ivs] fetching {url}", flush=True)
        with urllib.request.urlopen(url, timeout=120) as res, open(dest, "wb") as fh:
            data = res.read()
            fh.write(data)
        got = hashlib.sha256(data).hexdigest()
        if got != digest:
            os.unlink(dest)
            print(f"[ivs] {name}: sha256 mismatch {got}", file=sys.stderr)
            return 1
    print(f"[ivs] model ready: {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
