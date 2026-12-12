"""Optional static embeddings for the IVS projection.

This deliberately bypasses ``model2vec.StaticModel``: that wrapper keeps a
second Rust-side copy of the embedding matrix, which costs roughly 100 MB.
The model file itself is a plain table, so we load it directly with
``tokenizers`` + ``safetensors`` + numpy, mean-pool over non-special tokens and
L2-normalise.  On the same texts this reproduces ``StaticModel`` at cosine
1.0000 and costs about 60 MB instead of 110 MB for potion-base-8M.

Everything here is optional.  When the dependencies or model files are
missing, :func:`embed` returns ``None`` and the caller falls back to lexical
novelty.  Only the CTES ``wos-ivs`` subprocess imports this module; the WOS
web process never does.
"""
from __future__ import annotations

import glob
import os
import threading

DEFAULT_MODEL = os.environ.get("WOS_IVS_EMBED_MODEL", "minishlab/potion-base-8M")
_LOCK = threading.Lock()
_STATE = {"tried": False, "tokenizer": None, "weights": None, "np": None,
          "reason": ""}


def _enabled() -> bool:
    return os.environ.get("WOS_IVS_EMBED", "auto").strip().lower() != "off"


def _model_dir() -> str | None:
    explicit = os.environ.get("WOS_IVS_MODEL_DIR")
    if explicit:
        if os.path.isfile(os.path.join(explicit, "tokenizer.json")) and \
                os.path.isfile(os.path.join(explicit, "model.safetensors")):
            return explicit
        return None
    # ``models--org--name`` in the Hugging Face cache.
    name = DEFAULT_MODEL.replace("/", "--")
    patterns = [
        os.path.expanduser(f"~/.cache/huggingface/hub/models--{name}/snapshots/*"),
        os.path.expanduser(f"~/.cache/huggingface/hub/models--*{name.split('--')[-1]}*/snapshots/*"),
    ]
    for pattern in patterns:
        for path in glob.glob(pattern):
            if os.path.isfile(os.path.join(path, "tokenizer.json")) and \
                    os.path.isfile(os.path.join(path, "model.safetensors")):
                return path
    return None


def _load():
    """Load tokenizer + weights once.  Returns True when available."""
    if _STATE["tried"]:
        return _STATE["tokenizer"] is not None
    with _LOCK:
        if _STATE["tried"]:
            return _STATE["tokenizer"] is not None
        _STATE["tried"] = True
        if not _enabled():
            _STATE["reason"] = "disabled"
            return False
        path = _model_dir()
        if not path:
            _STATE["reason"] = "model files not found"
            return False
        try:
            import numpy as np
            from tokenizers import Tokenizer
            from safetensors.numpy import load_file

            tokenizer = Tokenizer.from_file(os.path.join(path, "tokenizer.json"))
            weights = load_file(os.path.join(path, "model.safetensors"))["embeddings"]
            _STATE.update({"tokenizer": tokenizer, "weights": weights, "np": np,
                           "reason": f"loaded:{os.path.basename(os.path.dirname(path))}"})
            return True
        except Exception as exc:  # missing optional deps / corrupt file
            _STATE["reason"] = f"{type(exc).__name__}: {exc}"
            return False


def available() -> bool:
    return _load()


def reason() -> str:
    _load()
    return _STATE["reason"]


def embed(texts: list[str]):
    """Return normalized vectors (numpy array) or ``None`` when unavailable."""
    if not _load():
        return None
    try:
        np = _STATE["np"]
        tokenizer = _STATE["tokenizer"]
        weights = _STATE["weights"]
        encoded = tokenizer.encode_batch([t[:4000] for t in texts])
        out = np.zeros((len(encoded), weights.shape[1]), dtype=np.float32)
        for i, enc in enumerate(encoded):
            ids = [tok for tok, special in zip(enc.ids, enc.special_tokens_mask)
                   if not special and tok < weights.shape[0]]
            if ids:
                out[i] = weights[ids].mean(axis=0)
        norms = np.linalg.norm(out, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return out / norms
    except Exception:
        return None
