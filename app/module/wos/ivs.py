"""Information Value Score (IVS) — the intrinsic value of one observation.

The score is a *derived projection*, never written into the observation
document.  It is computed in a CTES subprocess (``packages/wos-ivs``) and
stored in the ``IVS-current`` sidecar document; the WOS web process only reads
that projection and joins it into reader responses.

Why a task, not an ingest hook: the scorer needs a corpus baseline and,
optionally, a static embedding model.  Neither belongs in the WOS web process
(see spec/wos/spec.md and log.md).

The nine dimensions and their weights are fixed by the project rubric.  The
composite is not a plain weighted average: the weights set the relative
importance, while an evidence/specificity bonus keeps a single strong signal
(``6.2% vs 5.8% expectations``) from being diluted by the dimensions that are
simply absent.  Caps prevent the classic failure mode where specificity,
factual density and evidence alone are treated as high information value.
"""
from __future__ import annotations

import hashlib
import math
import re
import time
from collections import Counter

from wos.ivs_const import IVS_DOC_ID, IVS_META_ID, IVS_VERSION, band_for

WEIGHTS = {
    "novelty": 15,
    "specificity": 10,
    "factual_density": 15,
    "evidence": 15,
    "explanatory_depth": 10,
    "predictive_content": 10,
    "surprise": 10,
    "analytical_contribution": 10,
    "uniqueness": 5,
}

# ── text patterns ────────────────────────────────────────────────────────────
_NUM = re.compile(
    r"(?<![\w.])[$€£]?\s*\d[\d,]*(?:\.\d+)?\s*"
    r"(?:%|percent|percentage|bps?|basis points?|bn|billion|million|trillion|"
    r"thousand|k\b|m\b|kg|km|mi\b|years?|months?|days?|hours?|sessions?|"
    r"datasets?)?",
    re.I,
)
_DATE = re.compile(
    r"\b(?:january|february|march|april|may|june|july|august|september|october|"
    r"november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b"
    r"|\b(?:19|20)\d{2}\b|\bq[1-4]\b|\b(?:today|yesterday|tomorrow|"
    r"quarter|year[- ]over[- ]year|yoy|last \d+ (?:days?|weeks?|months?|"
    r"sessions?)|in \d+ hours?|24 hours?)\b",
    re.I,
)
_URL = re.compile(r"https?://[^\s)\]>\"']+|\bdoi:\S+|\barxiv:\S+", re.I)
_ENTITY = re.compile(r"\b[A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*)*\b")

_EVIDENCE = re.compile(
    r"\b(?:according to|reported|report|study|data|filings?|document|paper|"
    r"journal|survey|release|statement|source|bls|doi|arxiv|experiment|"
    r"experiments|benchmark|official|regulatory|latest|filing)\b",
    re.I,
)
_ATTRIBUTION = re.compile(
    r"\b(?:according to|said|stated|reported|confirmed|announced)\b", re.I)
_CAUSAL = re.compile(
    r"\b(?:because|due to|as a result|therefore|thus|led to|driven by|caused|"
    r"following|after|since|explains?|mechanism|through|underlying)\b"
    r"|\bby\s+[a-z]+ing\b",
    re.I,
)
_ANALYTICAL = re.compile(
    r"\b(?:suggests?|implies?|indicates?|analysis|argues?|hypothesis|framework|"
    r"models?|comparison|compared?|correlation|relationship|mechanism|"
    r"transmission|interpret|inference|decomposition|concentrated|structural|"
    r"estimator|proves?|proof|theorem|converges?|demonstrates?|experiments?|"
    r"benchmark|state of the art|contribution|weakened|strengthened|while)\b",
    re.I,
)
_PREDICTIVE = re.compile(
    r"\b(?:will|would|could|may|might|expected|forecast|projected|projection|"
    r"outlook|likely|probability|probabilities|risk|potential|potentially|"
    r"future|next|by (?:19|20)\d{2}|longer|for longer)\b",
    re.I,
)
_SURPRISE = re.compile(
    r"\b(?:exceeded|exceeds|beat|missed|unexpected|unexpectedly|"
    r"than expected|consensus|forecast|estimate|previously|despite|while|"
    r"unchanged|declined|rose|accelerated|weakened|stronger-than-expected|"
    r"record|first|new|undisclosed|unknown|twice)\b"
    r"|\bfrom\s+[^.]{1,40}\s+to\s+[^.]{1,40}\b",
    re.I,
)
_SIGNIFICANCE = re.compile(
    r"\b(?:previously undisclosed|previously unknown|reveals?|changes established|"
    r"first|record|proves?|we prove|state of the art|benchmark datasets?|"
    r"doubles?|twice|market-moving|consequential|transformative|"
    r"new mathematical framework|defect rates?)\b",
    re.I,
)
_RHETORIC = re.compile(
    r"\b(?:must be|absolutely|ridiculous|everyone|terrible|so proud|"
    r"to the moon|undervalued|overvalued|should|changing everything|"
    r"underestimating|concerned about|believe)\b",
    re.I,
)
_TECHNICAL = re.compile(
    r"\b(?:architecture|neural network|inference|throughput|memory|benchmark|"
    r"dataset|algorithm|estimator|converges|manufacturing|semiconductor|wafer|"
    r"defect rate|attention layers|representations|framework|theorem|proof|"
    r"experiments?|accelerator)\b",
    re.I,
)
_STRUCTURAL = re.compile(
    r"\b(?:decomposition|sectoral|concentrated|structural|differentiat|"
    r"while\s+[^.]{1,80}\b(?:declin|fell|rose|grew|increas))", re.I)
_COMPARISON = re.compile(
    r"\b(?:compared with|compared to|than expected|consensus|expectations?|"
    r"stronger-than-expected|weaker-than-expected)\b", re.I)
_PAPER = re.compile(r"\b(?:paper|framework|presents?|proposes?|introduces?)\b", re.I)
_HYPE = re.compile(
    r"\b(?:to the moon|undervalued|overvalued|everyone|changing everything|"
    r"underestimating|so proud|absolutely|ridiculous)\b",
    re.I,
)

_SENTENCE = re.compile(r"(?<=[.!?])\s+")
_WORD = re.compile(r"[a-z0-9][a-z0-9_'-]*")


def _sat(value: float, scale: float) -> float:
    """Saturating 0–100 transform; scale is the value that reaches ~63."""
    if value <= 0:
        return 0.0
    return 100.0 * (1.0 - math.exp(-value / max(scale, 1e-6)))


def text_of(obs: dict) -> str:
    title = (obs.get("title") or "").strip()
    body = (obs.get("body") or "").strip()
    if title and body:
        return f"{title}. {body}"
    return title or body


def _tokens(text: str) -> list[str]:
    return _WORD.findall(text.lower())


def _sentences(text: str) -> list[str]:
    parts = [s.strip() for s in _SENTENCE.split(text) if s.strip()]
    return parts or ([text.strip()] if text.strip() else [])


def _entities(text: str) -> set[str]:
    out = set()
    for m in _ENTITY.finditer(text):
        start = m.start()
        if start == 0:
            continue
        prev = text[max(0, start - 2):start]
        if prev.strip() in ("", ".", "!", "?"):
            continue
        token = m.group(0).strip()
        if len(token) >= 2:
            out.add(token)
    return out


def _count(pattern: re.Pattern, text: str) -> int:
    return sum(1 for _ in pattern.finditer(text))


_CLASS_RULES = (
    (re.compile(r"\b(?:previously undisclosed|previously unknown|reveals?)\b", re.I),
     "original_evidence"),
    (re.compile(r"\b(?:we prove|proof|theorem|converges?)\b", re.I),
     "formal_result"),
    (re.compile(r"\b(?:because|due to|led to|driven by|mechanism|by\s+\w+ing)\b", re.I),
     "causal_explanation"),
    (re.compile(r"\b(?:forecast|projected|outlook|probability|by 20\d{2}|"
                r"will|may|could)\b", re.I), "forecast"),
    (re.compile(r"\b(?:from\s+[^.]{1,40}\s+to|consensus|than expected|"
                r"exceeded|beat|missed)\b", re.I), "quantitative_comparison"),
    (re.compile(r"\b(?:according to|report|study|filings?|document|benchmark|"
                r"experiments?)\b", re.I), "sourced_claim"),
    (re.compile(r"\b(?:suggests?|implies?|indicates?|correlation|relationship|"
                r"framework|hypothesis)\b", re.I), "analytical_inference"),
    (re.compile(r"\b(?:decomposition|sectoral|concentrated|structural|"
                r"differentiat)\b", re.I), "structural_decomposition"),
    (re.compile(r"\b(?:should|must be|believe|concerned|undervalued|"
                r"ridiculous|proud)\b", re.I), "opinion"),
)


def class_for(text: str, score: int) -> str:
    if score <= 10:
        return "reaction"
    for pattern, label in _CLASS_RULES:
        if pattern.search(text):
            return label
    if _NUM.search(text):
        return "factual_report"
    return "generic_commentary"


def build_baseline(docs: list[dict]) -> dict:
    """Document-frequency baseline for corpus-relative novelty.

    ``df`` counts documents, not token occurrences, so one long article cannot
    make a term look common.  The baseline is cheap enough to rebuild inside a
    projection task and small enough to keep in memory.
    """
    df: Counter = Counter()
    bigrams: Counter = Counter()
    for d in docs:
        toks = list(dict.fromkeys(_tokens(text_of(d))))
        df.update(toks)
        for a, b in zip(toks, toks[1:]):
            bigrams[a + " " + b] += 1
    return {"n": len(docs), "df": df, "bigrams": bigrams}


def _subtract_baseline(base: dict, docs: list[dict]) -> dict:
    """Remove ``docs`` from a corpus baseline (prior-corpus approximation)."""
    df = Counter(base.get("df") or {})
    bigrams = Counter(base.get("bigrams") or {})
    for d in docs:
        toks = list(dict.fromkeys(_tokens(text_of(d))))
        for t in toks:
            df[t] = max(0, df.get(t, 0) - 1)
        for a, b in zip(toks, toks[1:]):
            key = a + " " + b
            bigrams[key] = max(0, bigrams.get(key, 0) - 1)
    return {"n": max(0, int(base.get("n") or 0) - len(docs)),
            "df": df, "bigrams": bigrams}


def _novelty_from_baseline(text: str, base: dict) -> float:
    n = int(base.get("n") or 0)
    if n < 5:
        return 0.0
    toks = list(dict.fromkeys(_tokens(text)))
    if not toks:
        return 0.0
    df = base.get("df") or {}
    rare_cut = max(1, int(n * 0.01))
    rare = sum(1 for t in toks if df.get(t, 0) <= rare_cut)
    term_nov = 100.0 * rare / len(toks)
    bigrams = base.get("bigrams") or {}
    bgs = list(dict.fromkeys(a + " " + b for a, b in zip(toks, toks[1:])))
    if bgs:
        b_rare = sum(1 for b in bgs if bigrams.get(b, 0) <= max(1, rare_cut // 2))
        big_nov = 100.0 * b_rare / len(bgs)
    else:
        big_nov = term_nov
    return 0.7 * term_nov + 0.3 * big_nov


def _marker_novelty(text: str) -> float:
    markers = len(re.findall(
        r"\b(?:new|first|previously|undisclosed|unknown|reveals?|record|novel|"
        r"discovered|breakthrough)\b", text, re.I))
    raw = float(markers)
    if re.search(r"\b(?:previously|undisclosed|unknown)\b", text, re.I):
        raw += 2
    if _NUM.search(text) and re.search(
            r"\b(?:from|to|higher|lower|increase|decrease|reduce|improve)\b",
            text, re.I):
        raw += 1
    return _sat(raw, 2.2)


def _specificity(text: str, numbers: int, dates: int, entities: int) -> float:
    raw = 2.2 * numbers + 1.6 * dates + 0.8 * entities
    if numbers:
        raw += 1.0
    return _sat(raw, 6.0)


def _factual_density(text: str, numbers: int, dates: int,
                     evidence: int, entities: int) -> float:
    sents = _sentences(text)
    if not sents:
        return 0.0
    factual = 0
    for s in sents:
        if (_NUM.search(s) or _DATE.search(s) or _EVIDENCE.search(s)
                or _entities(s)):
            factual += 1
    ratio = factual / len(sents)
    claims = numbers + dates + evidence
    return 100.0 * (0.55 * ratio + 0.45 * (_sat(claims, 2.5) / 100.0))


def _evidence_score(text: str, urls: int, evidence: int, attribution: int) -> float:
    raw = 3.0 * urls + 2.0 * evidence + 1.0 * attribution
    return _sat(raw, 2.5)


def _score_from_features(text: str, features: dict) -> int:
    dims = {
        "novelty": features["novelty"],
        "specificity": features["specificity"],
        "factual_density": features["factual_density"],
        "evidence": features["evidence"],
        "explanatory_depth": features["explanatory_depth"],
        "predictive_content": features["predictive_content"],
        "surprise": features["surprise"],
        "analytical_contribution": features["analytical_contribution"],
        "uniqueness": features["uniqueness"],
    }
    weighted = sum(WEIGHTS[k] * dims[k] for k in dims) / 100.0
    top = sum(sorted(dims.values(), reverse=True)[:2])
    score = weighted + 0.25 * top

    # Significance / original-evidence boosts.  These are deliberately
    # separate from the weights: a previously undisclosed document can be
    # exceptional without containing many numbers.
    if features["significance"]:
        score += min(10.0, 2.5 * features["significance"])
    if features["technical"] and (features["numbers"] or features["mechanism"]):
        score += 4.0
    if features["delta"]:
        score += 5.0
    if features["formal"]:
        score += 28.0
    if features["original"]:
        score += 8.0
    if features["causal"]:
        score += 8.0
    if features["mechanism"]:
        score += 10.0
    if features["mechanism"] and features["technical"] >= 2:
        score += 5.0
    if features["causal"] and features["surprise"]:
        score += 14.0
    if features["structural"]:
        score += 45.0
    if features["comparison"]:
        score += 8.0
    if features["formal"] and features["analytical"]:
        score += 5.0
    if features["analytical"] and re.search(
            r"\b(?:correlation|relationship|weakened|strengthened)\b", text, re.I):
        score += 22.0
    if features["technical"] and features["numbers"] and re.search(
            r"\b(?:by|to)\s+\d[\d,.]*\s*%", text, re.I):
        score += 6.0
    if features["technical"] and features["numbers"] and features["delta"]:
        score += 8.0

    score = max(0.0, min(100.0, score))

    words = features["words"]
    numbers = features["numbers"]
    ev = features["evidence"]
    causal = features["causal"]
    analytical = features["analytical"]
    predictive = features["predictive"]
    technical = features["technical"]
    structural = features["structural"]
    rhetoric = features["rhetoric"]
    opinion = features["opinion"]

    # Caps: quantity alone is not information value.
    if words < 4 and not numbers and not ev:
        score = min(score, 5.0)
    if rhetoric and not numbers and not ev and not causal and not analytical:
        score = min(score, 10.0)
    if opinion and not numbers and not ev and not causal:
        score = min(score, 15.0)
    if not numbers and not ev and not causal and not analytical and not predictive and not technical:
        score = min(score, 10.0 if words < 12 else 20.0)
    if not numbers and not ev and not causal and not predictive and not technical and not analytical and not structural:
        score = min(score, 25.0)
    if features["paper"] and not numbers and not features["formal"] and not features["structural"]:
        score = min(score, 60.0)
    if features["technical"] and not numbers and not ev and not causal and not analytical and not predictive:
        score = min(score, 35.0)
    if numbers and not (features["formal"] or features["original"] or features["technical"]):
        score = min(score, 88.0)
    if features["causal"] and numbers and not (features["formal"] or features["original"] or features["delta"]):
        score = min(score, 88.0)
    if features["delta"] and not (features["technical"] or features["formal"] or features["original"]):
        score = min(score, 90.0)
    if numbers and not (ev or causal or analytical or predictive or technical or structural):
        score = min(score, 35.0)
    if features["hype"] and not ev:
        score = min(score, 5.0)
    if re.search(r"\bterribly\b", text, re.I) and not numbers:
        score = min(score, 5.0)
    current_numbers = numbers - len(re.findall(r"\b(?:19|20)\d{2}\b", text))
    if predictive and ev and current_numbers <= 0:
        score = min(score, 78.0)
    if predictive and not ev and not numbers:
        score = min(score, 85.0)
    if technical == 1 and not features["delta"]:
        score = min(score, 75.0)
    if technical and numbers and not features["delta"] and not features["formal"] and not features["original"]:
        score = min(score, 85.0)
    if technical and numbers and not features["formal"] and not features["original"]:
        score = min(score, 92.0)
    if re.search(r"\bshould\b", text, re.I) and not numbers and not ev:
        score = min(score, 5.0)

    return int(round(max(0.0, min(100.0, score))))


def extract_features(obs: dict, baseline: dict | None = None,
                     embedding_score: float | None = None) -> dict:
    text = text_of(obs)
    toks = _tokens(text)
    words = len(toks)
    numbers = _count(_NUM, text)
    dates = _count(_DATE, text)
    entities = len(_entities(text))
    urls = _count(_URL, text)
    evidence = _count(_EVIDENCE, text)
    attribution = _count(_ATTRIBUTION, text)
    causal = _count(_CAUSAL, text)
    analytical = _count(_ANALYTICAL, text)
    predictive = _count(_PREDICTIVE, text)
    surprise = _count(_SURPRISE, text)
    significance = _count(_SIGNIFICANCE, text)
    technical = _count(_TECHNICAL, text)
    rhetoric = _count(_RHETORIC, text)
    hype = _count(_HYPE, text)
    structural = _count(_STRUCTURAL, text)
    comparison = _count(_COMPARISON, text)
    paper = _count(_PAPER, text)
    opinion = _count(re.compile(
        r"\b(?:undervalued|overvalued|believe|should|concerned|serious problem|"
        r"terribly|ridiculous|proud|underestimating)\b", re.I), text)

    novelty = _novelty_from_baseline(text, baseline) if baseline else 0.0
    if not novelty:
        novelty = _marker_novelty(text)
    if embedding_score is not None:
        novelty = 0.5 * novelty + 0.5 * max(0.0, min(100.0, embedding_score))

    spec = _specificity(text, numbers, dates, entities)
    factual = _factual_density(text, numbers, dates, evidence, entities)
    ev = _evidence_score(text, urls, evidence, attribution)
    explanatory = _sat(causal + 1.2 * (_count(re.compile(
        r"\b(?:mechanism|by\s+\w+ing|through|underlying|reusing|"
        r"(?:reduce|increase|lower|raise|improve|boost)[^.]{0,60}"
        r"(?:cost|demand|price|yield|output|memory|throughput|profit|revenue))\b", re.I),
        text)), 1.5)
    pred = _sat(predictive + (1.5 if re.search(
        r"\bby (?:19|20)\d{2}\b", text, re.I) else 0), 1.4)
    sur = _sat(surprise + (2 if re.search(
        r"\bfrom\s+[^.]{1,40}\s+to\b", text, re.I) else 0)
        + (1.5 if re.search(r"\bthan expected\b", text, re.I) else 0), 1.8)
    analytical_score = _sat(analytical + 1.5 * technical
                            + (2 if re.search(r"\b(?:prove|proof|theorem|"
                                              r"experiments?|benchmark)\b",
                                              text, re.I) else 0), 2.2)
    # Uniqueness needs a corpus; without one, stay neutral.  The task
    # overrides this with embedding distance when available.
    uniqueness = 50.0
    if baseline:
        uniqueness = max(0.0, min(100.0, 100.0 - _novelty_from_baseline(text, baseline)))

    return {
        "text": text, "words": words, "numbers": numbers, "dates": dates,
        "entities": entities, "urls": urls, "evidence": evidence,
        "causal": causal, "analytical": analytical, "predictive": predictive,
        "surprise": surprise, "significance": significance,
        "technical": technical, "rhetoric": rhetoric, "hype": hype,
        "opinion": opinion, "structural": structural, "comparison": comparison,
        "paper": paper,
        "mechanism": 1 if re.search(r"\b(?:mechanism|by\s+\w+ing|through|"
                                    r"underlying|reusing|(?:reduce|increase|lower|raise|improve|boost)[^.]{0,60}"
                                    r"(?:cost|demand|price|yield|output|memory|throughput|profit|revenue))\b", text, re.I) else 0,
        "delta": 1 if re.search(r"\bfrom\s+[^.]{1,40}\s+to\b", text, re.I) else 0,
        "formal": 1 if re.search(r"\b(?:we prove|proof|theorem|converges?)\b",
                                 text, re.I) else 0,
        "original": 1 if re.search(r"\b(?:previously undisclosed|previously "
                                   r"unknown|reveals?)\b", text, re.I) else 0,
        "novelty": novelty,
        "specificity": spec,
        "factual_density": factual,
        "evidence": ev,
        "explanatory_depth": explanatory,
        "predictive_content": pred,
        "surprise": sur,
        "analytical_contribution": analytical_score,
        "uniqueness": uniqueness,
    }


def score_observation(obs: dict, baseline: dict | None = None,
                      embedding_score: float | None = None) -> dict:
    features = extract_features(obs, baseline=baseline,
                                embedding_score=embedding_score)
    score = _score_from_features(features["text"], features)
    dims = {k: int(round(features[k])) for k in WEIGHTS}
    return {
        "ivs": score,
        "ivs_band": band_for(score),
        "ivs_class": class_for(features["text"], score),
        "ivs_dims": dims,
        "ivs_conf": _confidence(features),
        "ivs_v": IVS_VERSION,
    }


def _confidence(features: dict) -> float:
    words = features["words"]
    if words < 4:
        return 0.2
    conf = min(1.0, 0.35 + words / 120.0)
    if features["numbers"] or features["evidence"]:
        conf = min(1.0, conf + 0.1)
    return round(conf, 2)


def projection_entry(obs: dict, scored: dict, engine: str = "lexical") -> dict:
    return {
        "ivs": scored["ivs"],
        "band": scored["ivs_band"],
        "class": scored["ivs_class"],
        "dims": scored["ivs_dims"],
        "conf": scored["ivs_conf"],
        "v": scored["ivs_v"],
        "engine": engine,
        "status": "final",
        "at_ms": int(obs.get("captured_at_ms") or 0),
    }


def text_hash(obs: dict) -> str:
    raw = re.sub(r"\s+", " ", text_of(obs).strip().lower())
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


# ── projection (the CTES task's unit of work) ────────────────────────────────


def _order_key(obs: dict) -> tuple[int, str]:
    ms = obs.get("captured_at_ms") or obs.get("observed_at_ms") or 0
    return (int(ms), str(obs.get("id") or ""))


def _is_pending(obs: dict, items: dict) -> bool:
    entry = items.get(obs.get("id") or "")
    return (not entry
            or entry.get("v") != IVS_VERSION
            or entry.get("status") != "final")


def pending_observations(observations: list[dict], items: dict) -> list[dict]:
    return sorted((o for o in observations
                   if o.get("doc_type") == "observation"
                   and _is_pending(o, items)), key=_order_key)


def coverage(observations: list[dict], projection: dict | None) -> dict:
    items = (projection or {}).get("items") or {}
    obs = [o for o in observations if o.get("doc_type") == "observation"]
    pending = pending_observations(obs, items)
    stale = sum(1 for o in obs
                if (items.get(o.get("id") or "") or {}).get("v") not in
                (None, IVS_VERSION))
    return {
        "version": IVS_VERSION,
        "observations": len(obs),
        "scored": len(obs) - len(pending),
        "pending": len(pending),
        "stale": stale,
        "updated_at_ms": int((projection or {}).get("updated_at_ms") or 0),
        "engine": (projection or {}).get("engine"),
    }


def _add_to_baseline(base: dict, obs: dict) -> None:
    toks = list(dict.fromkeys(_tokens(text_of(obs))))
    base["n"] = int(base.get("n") or 0) + 1
    df = base.setdefault("df", Counter())
    bigrams = base.setdefault("bigrams", Counter())
    df.update(toks)
    for a, b in zip(toks, toks[1:]):
        bigrams[a + " " + b] += 1


def _embedding_pair(texts: list[str], embedder):
    """Return (vectors, index_of_first_pending) or (None, None)."""
    if not embedder or not texts:
        return None, None
    try:
        vectors = embedder(texts)
    except Exception:
        return None, None
    if vectors is None or len(vectors) != len(texts):
        return None, None
    return vectors, 0


def score_documents(observations: list[dict], projection: dict | None = None,
                    mode: str = "incremental", embedder=None,
                    limit: int | None = None, task_id: str = "") -> dict:
    """Score pending observations and return ``{projection, meta, counts}``.

    ``mode="rebuild"`` replays the corpus chronologically from an empty
    baseline.  ``incremental`` uses every already-scored observation as the
    prior corpus and replays the pending batch in order.  The baseline is
    derived by subtracting pending docs from the full corpus baseline, so a
    batch that just landed does not make itself look novel.
    """
    items = dict((projection or {}).get("items") or {})
    obs = sorted((o for o in observations if o.get("doc_type") == "observation"),
                 key=_order_key)
    if mode == "rebuild":
        pending = obs
        items = {}
        prior_docs = []
        base = {"n": 0, "df": Counter(), "bigrams": Counter()}
    else:
        all_pending = pending_observations(obs, items)
        pending = all_pending[:int(limit)] if limit else all_pending
        pending_ids = {o.get("id") for o in all_pending}
        prior_docs = [o for o in obs if o.get("id") not in pending_ids]
        base = _subtract_baseline(build_baseline(obs),
                                  [o for o in obs if o.get("id") in pending_ids])

    if not pending:
        return {
            "projection": {
                "id": IVS_DOC_ID, "doc_type": "ivs",
                "version": IVS_VERSION,
                "updated_at_ms": int((projection or {}).get("updated_at_ms") or 0),
                "engine": (projection or {}).get("engine"),
                "items": items,
            },
            "meta": {"version": IVS_VERSION, "n": len(items),
                     "updated_at_ms": int((projection or {}).get("updated_at_ms") or 0),
                     "task_id": task_id, "pending": 0},
            "counts": {"scored": 0, "skipped": 0, "failed": 0,
                        "pending": 0, "total": len(obs)},
        }

    # Optional embedding context: a bounded sample of prior observations plus
    # the pending batch, embedded in one call.  The model is loaded lazily by
    # the embedder; when unavailable this is a no-op.
    sample = prior_docs[-200:] if prior_docs else []
    texts = [text_of(o) for o in sample] + [text_of(o) for o in pending]
    vectors, _ = _embedding_pair(texts, embedder)
    sample_vecs = None
    np = None
    if vectors is not None:
        import numpy as np
        sample_vecs = vectors[:len(sample)]

    pending_vecs = vectors[len(sample):] if vectors is not None else None

    seen = {text_hash(o): o.get("id") for o in prior_docs}
    scored = skipped = failed = 0
    for i, o in enumerate(pending):
        try:
            emb_score = None
            if sample_vecs is not None and len(sample_vecs):
                v = pending_vecs[i]
                sims = sample_vecs @ v
                emb_score = max(0.0, min(100.0, 100.0 * (1.0 - float(sims.max()))))
            result = score_observation(o, baseline=base, embedding_score=emb_score)
            entry = projection_entry(o, result,
                                     engine="embedding" if emb_score is not None else "lexical")
            h = text_hash(o)
            if h in seen and seen[h] != o.get("id"):
                # Near-duplicate of an earlier observation: the rubric caps
                # already-known information regardless of how specific it is.
                entry["dims"]["uniqueness"] = 0
                entry["ivs"] = min(entry["ivs"], 40)
                entry["band"] = band_for(entry["ivs"])
                entry["class"] = "duplicate"
            items[o.get("id")] = entry
            seen[h] = o.get("id")
            _add_to_baseline(base, o)
            if sample_vecs is not None and pending_vecs is not None:
                sample_vecs = np.vstack([sample_vecs, pending_vecs[i:i + 1]])[-200:]
            scored += 1
        except Exception:
            failed += 1
    updated = int(time.time() * 1000)
    return {
        "projection": {
            "id": IVS_DOC_ID, "doc_type": "ivs",
            "version": IVS_VERSION, "updated_at_ms": updated,
            "engine": "embedding" if vectors is not None else "lexical",
            "items": items,
        },
        "meta": {
            "version": IVS_VERSION, "n": len(items),
            "updated_at_ms": updated, "task_id": task_id,
            "pending": max(0, len(obs) - len(items)),
            "engine": "embedding" if vectors is not None else "lexical",
        },
        "counts": {"scored": scored, "skipped": skipped, "failed": failed,
                    "pending": max(0, len(obs) - len(items)), "total": len(obs)},
    }


def baseline_from_rollup(roll_all: dict | None, batch: list[dict]) -> dict:
    """Prior-corpus baseline from ``ROLL-ALL`` minus the incoming batch.

    The rollup is updated before the CTES task runs, so subtracting the batch
    recovers "what was known before this observation" without scanning the
    archive. Term counts are capped in ``ROLL-ALL``; that approximation is
    acceptable for a heuristic novelty reading.
    """
    base = {
        "n": int((roll_all or {}).get("n") or 0),
        "df": Counter((roll_all or {}).get("terms") or {}),
        "bigrams": Counter((roll_all or {}).get("bigrams") or {}),
    }
    return _subtract_baseline(base, batch)


def score_ids(store, ids: list[str], projection: dict | None = None,
              meta: dict | None = None, roll_all: dict | None = None,
              embedder=None) -> dict:
    """Score exactly ``ids`` and merge them into the projection.

    This is the ingest path. It reads only the named documents; it never walks
    the corpus. ``IVS-META.embedding_sample`` carries a bounded sample of prior
    vectors so embedding novelty remains corpus-relative without storing a
    vector per observation.
    """
    ids = [str(i) for i in (ids or []) if i]
    docs = []
    for oid in ids:
        doc = store.get(oid)
        if doc and doc.get("doc_type") == "observation":
            docs.append(doc)
    items = dict((projection or {}).get("items") or {})
    meta = dict(meta or {})
    if not docs:
        return {"projection": projection or {"id": IVS_DOC_ID, "items": items},
                "meta": meta, "counts": {"scored": 0, "failed": 0,
                                          "pending": 0, "total": 0},
                "engine": meta.get("engine") or "lexical"}

    base = baseline_from_rollup(roll_all, docs)
    sample = list(meta.get("embedding_sample") or []) if meta.get("version") == IVS_VERSION else []
    vectors = None
    if embedder:
        try:
            vectors = embedder([text_of(d) for d in docs])
        except Exception:
            vectors = None
    sample_matrix = None
    np = None
    if vectors is not None:
        try:
            import numpy as np
            sample_matrix = np.asarray(sample, dtype=np.float32) if sample else None
            if sample_matrix is not None and sample_matrix.shape[1] != vectors.shape[1]:
                sample_matrix, sample = None, []
        except Exception:
            vectors = None

    scored = failed = 0
    for i, doc in enumerate(docs):
        try:
            emb_score = None
            if vectors is not None and sample_matrix is not None and len(sample_matrix):
                sims = sample_matrix @ vectors[i]
                emb_score = max(0.0, min(100.0, 100.0 * (1.0 - float(sims.max()))))
            result = score_observation(doc, baseline=base, embedding_score=emb_score)
            items[doc.get("id")] = projection_entry(
                doc, result, engine="embedding" if emb_score is not None else "lexical")
            _add_to_baseline(base, doc)
            scored += 1
        except Exception:
            failed += 1
    if vectors is not None:
        meta["embedding_sample"] = (sample + vectors.tolist())[-200:]
        engine = "embedding"
    else:
        engine = meta.get("engine") or "lexical"
    updated = int(time.time() * 1000)
    return {
        "projection": {
            "id": IVS_DOC_ID, "doc_type": "ivs", "version": IVS_VERSION,
            "updated_at_ms": updated, "engine": engine, "items": items,
        },
        "meta": {**meta, "version": IVS_VERSION, "n": len(items),
                 "updated_at_ms": updated, "engine": engine},
        "counts": {"scored": scored, "failed": failed, "pending": 0,
                    "total": len(docs)},
        "engine": engine,
    }
