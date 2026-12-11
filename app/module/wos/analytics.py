"""WOS analytics — pure aggregation functions over the observation corpus.

Every function here takes a plain list of observation dicts (the shape written
by :mod:`wos.server`) and returns JSON-serialisable structures for the
``/api/analytics`` endpoint. Nothing touches CouchDB directly; the server loads
``store.all()`` once, filters to observations, and calls :func:`compute`.

Computations are deliberately stdlib-only and O(n) (or O(n·k) for small k) —
the whole corpus for a personal tool is tens of thousands of items.
"""
from __future__ import annotations

import html
import json
import math
import os
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Optional

_HERE = os.path.dirname(os.path.abspath(__file__))
_STOPWORDS_PATH = os.path.join(_HERE, "data", "stopwords-en.json")

with open(_STOPWORDS_PATH, "r", encoding="utf-8") as _fh:
    STOPWORDS = set(json.load(_fh))

# Token noise common to web-scraped text: URL/domain fragments, Reddit/HN/Mastodon chrome.
_NOISE = {
    "https", "http", "www", "com", "org", "net", "io", "co", "html", "php", "asp",
    "github", "gitlab", "reddit", "subreddit", "thread", "threads", "permalink",
    "comments", "comment", "reply", "replies", "share", "report", "save", "hide",
    "submitted", "deleted", "removed", "points", "score", "karma", "ago", "edited",
    "amp", "quot", "nbsp", "lt", "gt", "apos", "mdash", "ndash",
    "link", "links", "will", "just", "also", "via",
}
STOPWORDS |= _NOISE

# Function words the English list never had — the corpus carries Spanish and
# Catalan posts (and quoted French/German/Italian), so "que", "los", "per" and
# "any" used to rank as if they were topics.
_MULTI = {
    # es / pt
    "que", "los", "las", "del", "una", "uno", "unos", "unas", "por", "para",
    "con", "sin", "sobre", "como", "mas", "pero", "sus", "este", "esta",
    "estos", "estas", "esos", "esas", "hay", "muy", "tambien", "porque",
    "cuando", "donde", "desde", "hasta", "entre", "todo", "toda", "todos",
    "todas", "otro", "otra", "otros", "otras", "ser", "son", "fue", "han",
    "esta", "este", "puede", "hace", "sino", "aunque", "mientras", "nada",
    "nao", "uma", "dos", "das", "com", "pela", "pelo", "mais", "isso",
    # ca
    "els", "les", "des", "dels", "amb", "per", "any", "aquest", "aquesta",
    "aquests", "aquestes", "com", "mes", "seva", "seu", "seus", "seves",
    "tambe", "pero", "perque", "quan", "on", "entre", "tot", "tota", "tots",
    "totes", "altre", "altra", "altres", "ser", "son", "ha", "han", "pot",
    "fa", "sino", "encara", "mentre", "res", "molt", "molts", "moltes",
    # fr / de / it
    "les", "des", "une", "aux", "pour", "avec", "sans", "dans", "sur",
    "plus", "mais", "ces", "cet", "cette", "qui", "quoi", "dont", "comme",
    "und", "oder", "aber", "mit", "von", "zur", "zum", "der", "die", "das",
    "den", "dem", "des", "ein", "eine", "einer", "eines", "nicht", "auch",
    "sich", "wird", "werden", "sind", "hat", "haben", "nach", "bei",
    "che", "del", "della", "delle", "dei", "degli", "una", "uno", "per",
    "con", "senza", "sul", "sulla", "come", "anche", "sono", "essere",
}
STOPWORDS |= _MULTI

# High-frequency web English that is grammar, not content. Kept explicit (not
# derived from document frequency) so a topic is never dropped because it got
# popular in this corpus.
_GENERIC = {
    "time", "times", "people", "work", "works", "world", "show", "shows",
    "based", "first", "second", "last", "next", "new", "old", "good", "great",
    "many", "much", "more", "most", "some", "any", "every", "each", "other",
    "another", "such", "than", "then", "once", "both", "few", "still", "even",
    "back", "way", "ways", "thing", "things", "part", "parts", "going",
    "get", "gets", "got", "getting", "make", "makes", "made", "take",
    "takes", "took", "know", "knows", "think", "thinks", "want", "wants",
    "need", "needs", "see", "seen", "say", "says", "said", "look", "looks",
    "come", "comes", "came", "use", "uses", "used", "here", "there",
    "where", "when", "who", "why", "now", "again", "also", "just", "only",
    "very", "really", "too", "own", "same", "while", "about", "after",
    "before", "over", "under", "into", "from", "with", "without", "this",
    "that", "these", "those", "they", "them", "their", "your", "yours",
    "our", "ours", "its", "his", "her", "hers", "you", "him", "she",
    "video", "videos", "photo", "photos", "image", "images", "read", "reads",
    "post", "posts", "posted", "reply", "replies", "thread", "threads",
    "week", "weeks", "day", "days", "month", "months", "today", "yesterday",
    "tomorrow", "hour", "hours", "minute", "minutes", "year", "years",
    "percent", "lot", "lots", "kind", "kinds", "type", "types", "case",
    "cases", "point", "points", "number", "numbers", "half", "whole",
    "everyone", "someone", "anyone", "nobody", "something", "anything",
    "nothing", "everything", "lot", "share", "shares", "shared",
    "open", "based", "new", "latest", "recent", "currently", "current",
    # contraction stems the tokenizer leaves behind ("don't" → "don" + "t")
    "don", "doesn", "didn", "isn", "wasn", "aren", "weren", "won", "can",
    "couldn", "shouldn", "wouldn", "hasn", "haven", "ain", "let", "isn",
    # publisher boilerplate that rides along in Crossref/RSS abstracts
    "doi", "published", "online", "copyright", "reserved", "rights",
    "elsevier", "springer", "wiley", "taylor", "francis", "journal",
    "volume", "issue", "pages", "issn", "abstract", "keywords", "received",
    "accepted", "revised", "available", "author", "authors", "et", "al",
    "january", "february", "march", "april", "june", "july", "august",
    "september", "october", "november", "december", "jan", "feb", "mar",
    "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
}
STOPWORDS |= _GENERIC

# Conservative English singularisation. It runs on tokens *after* the stopword
# filter, so "models"/"model", "years"/"year" and "agents"/"agent" stop
# splitting one concept across two rows of the word cloud.
_IRREGULAR = {
    "analyses": "analysis", "hypotheses": "hypothesis", "theses": "thesis",
    "indices": "index", "matrices": "matrix", "vertices": "vertex",
    "criteria": "criterion", "phenomena": "phenomenon", "data": "data",
    "media": "media", "species": "species", "series": "series",
    "children": "child", "people": "people", "men": "man", "women": "woman",
}
_VOWELS = set("aeiou")


def singular(t: str) -> str:
    """Fold a plural to its singular, conservatively (never invents words)."""
    if len(t) < 4:
        return t
    if t in _IRREGULAR:
        return _IRREGULAR[t]
    if t.endswith("ies") and len(t) > 4:
        return t[:-3] + "y"
    if t.endswith("ses") or t.endswith("xes") or t.endswith("ches") or t.endswith("shes"):
        return t[:-2]
    if t.endswith("s") and not t.endswith(("ss", "us", "is", "as", "os")):
        # "models" → "model", "agents" → "agent"; "news"/"physics" stay put
        return t[:-1]
    return t

_TOKEN_RE = re.compile(r"[^\W_]+", re.UNICODE)
_HANDLE_RE = re.compile(r"(?<![\w@])@[A-Za-z0-9_]{2,}")
_URL_RE = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
_HEXENT_RE = re.compile(r"&#x[0-9a-fA-F]+;|&#[0-9]+;|&[a-zA-Z]+;")


# ── tokenization ─────────────────────────────────────────────────────────────
def _clean_text(text: str) -> str:
    """Strip URLs, decode HTML entities (so ``x2f``/``&amp;`` don't pollute)."""
    if not text:
        return ""
    text = _URL_RE.sub(" ", text)
    text = html.unescape(text)              # &#x2f; → /, &amp; → &
    text = _HEXENT_RE.sub(" ", text)        # any leftovers
    text = _HANDLE_RE.sub(" ", text)        # @someone is an author, not a topic
    return text


def tokenize(text: str, keep_stopwords: bool = False) -> list[str]:
    """Lowercase letter-runs of length >= 3, minus noise, stopwords, plurals.

    Filtering happens in three passes: drop non-words (numbers, bare years,
    handles), drop function words in the languages this corpus actually
    carries, then fold plurals so one concept is one row.
    """
    if not text:
        return []
    toks = [t for t in _TOKEN_RE.findall(_clean_text(text).lower())
            if len(t) >= 3 and not t.isdigit()]
    if keep_stopwords:
        return toks
    out = []
    for t in toks:
        if t in STOPWORDS:
            continue
        stem = singular(t)                 # "years" → "year", which is a stopword
        if stem not in STOPWORDS:
            out.append(stem)
    return out


def _text(obs: dict) -> str:
    return (obs.get("title", "") or "") + " " + (obs.get("body", "") or "")


def _dt(ms: int) -> datetime:
    return datetime.fromtimestamp((ms or 0) / 1000, tz=timezone.utc)


def _day_key(ms: int) -> str:
    return _dt(ms).strftime("%Y-%m-%d") if ms else ""


def _hour_key(ms: int) -> str:
    return _dt(ms).strftime("%Y-%m-%dT%H:00") if ms else ""


# ── volume over time (the orienting backbone) ────────────────────────────────
def volume_series(obs: list[dict], granularity: str = "auto") -> dict:
    """Stacked volume per source per time bucket.

    Returns ``{"bucket":"day|hour", "buckets":[...], "series":[{name,data}], "total":[...]}``.
    Empty buckets are filled with 0 so the axis is continuous.
    """
    if not obs:
        return {"bucket": "day", "buckets": [], "series": [], "total": []}
    times = [o.get("observed_at_ms") or 0 for o in obs if o.get("observed_at_ms")]
    if not times:
        return {"bucket": "day", "buckets": [], "series": [], "total": []}
    span_days = (max(times) - min(times)) / 86_400_000
    if granularity == "auto":
        granularity = "hour" if span_days <= 2 else "day"
    keyf = _hour_key if granularity == "hour" else _day_key

    by_src: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    buckets_seen: set[str] = set()
    for o in obs:
        ms = o.get("observed_at_ms") or 0
        if not ms:
            continue
        b = keyf(ms)
        buckets_seen.add(b)
        by_src[o.get("source", "?")][b] += 1
    buckets = sorted(buckets_seen)
    sources = sorted(by_src)
    series = []
    for s in sources:
        series.append({"name": s, "data": [by_src[s].get(b, 0) for b in buckets]})
    total = [sum(by_src[s].get(b, 0) for s in sources) for b in buckets]
    return {"bucket": granularity, "buckets": buckets, "series": series, "total": total}


def spike_scores(volume: dict) -> list[dict]:
    """Flag buckets whose total z-score vs the trailing window is high."""
    total = volume.get("total", [])
    buckets = volume.get("buckets", [])
    n = len(total)
    if n < 5:
        return []
    window = 7
    out = []
    for i in range(n):
        lo = max(0, i - window)
        trail = total[lo:i] or [0]
        mean = sum(trail) / len(trail)
        var = sum((x - mean) ** 2 for x in trail) / len(trail)
        std = math.sqrt(var) or 1e-9
        z = (total[i] - mean) / std
        if z >= 2.0 and total[i] >= 3:
            out.append({"bucket": buckets[i], "index": i, "value": total[i], "z": round(z, 2)})
    return out


# ── trending terms (recent vs baseline) ──────────────────────────────────────
def top_terms(obs: list[dict], n: int = 100, where: Optional[set] = None) -> list[dict]:
    c = Counter()
    for o in obs:
        for t in tokenize(_text(o)):
            if where and t not in where:
                continue
            c[t] += 1
    return [{"name": k, "value": v} for k, v in c.most_common(n)]


def top_bigrams(obs: list[dict], n: int = 50) -> list[dict]:
    c = Counter()
    for o in obs:
        toks = tokenize(_text(o))
        for a, b in zip(toks, toks[1:]):
            if a in STOPWORDS or b in STOPWORDS:
                continue
            c[f"{a} {b}"] += 1
    return [{"name": k, "value": v} for k, v in c.most_common(n) if v >= 2]


def trending_terms(obs: list[dict], now_ms: int, n: int = 20) -> list[dict]:
    """Terms rising in the last 24h vs the preceding 7-day baseline."""
    recent_h = 24
    base_h = 24 * 7
    recent_cut = now_ms - recent_h * 3_600_000
    base_cut = now_ms - (recent_h + base_h) * 3_600_000
    recent = Counter()
    baseline = Counter()
    for o in obs:
        ms = o.get("observed_at_ms") or 0
        toks = tokenize(_text(o))
        if ms >= recent_cut:
            recent.update(set(toks))
        elif ms >= base_cut:
            baseline.update(set(toks))
    rr = recent_h
    br = base_h or 1
    scored = []
    for term, rc in recent.items():
        bc = baseline.get(term, 0)
        recent_rate = rc / rr
        base_rate = (bc + 1) / br
        score = rc * math.log2((recent_rate + 1e-9) / base_rate + 1.0)
        if rc >= 2 and score > 0:
            scored.append({"name": term, "value": round(score, 2), "recent": rc, "baseline": bc})
    scored.sort(key=lambda x: x["value"], reverse=True)
    return scored[:n]


# ── hot now: per-source spike + trending merge ───────────────────────────────
def hot_now(obs: list[dict], now_ms: int, n: int = 12) -> list[dict]:
    """Items per source in the last 24h weighted by 7-day baseline ratio."""
    recent_cut = now_ms - 24 * 3_600_000
    base_cut = now_ms - 8 * 24 * 3_600_000
    recent = Counter()
    baseline = Counter()
    for o in obs:
        ms = o.get("observed_at_ms") or 0
        key = o.get("source", "?")
        if ms >= recent_cut:
            recent[key] += 1
        elif ms >= base_cut:
            baseline[key] += 1
    scored = []
    for key, rc in recent.items():
        bc = baseline.get(key, 0)
        ratio = rc / max(bc / 7.0, 0.5)
        scored.append({"name": key, "value": rc, "heat": round(ratio, 2)})
    scored.sort(key=lambda x: x["heat"], reverse=True)
    return scored[:n]


# ── co-occurrence force graph ────────────────────────────────────────────────
def cooccurrence_graph(obs: list[dict], max_nodes: int = 60, min_edge: int = 3) -> dict:
    freq: Counter = Counter()
    pair: Counter = Counter()
    for o in obs:
        toks = list(dict.fromkeys(tokenize(_text(o))))[:12]  # unique, capped
        for t in toks:
            freq[t] += 1
        for i in range(len(toks)):
            for j in range(i + 1, len(toks)):
                a, b = sorted((toks[i], toks[j]))
                if a != b:
                    pair[(a, b)] += 1
    top = {t for t, _ in freq.most_common(max_nodes)}
    nodes = [{"id": t, "name": t, "value": freq[t]} for t in sorted(top, key=lambda x: -freq[x])]
    links = []
    for (a, b), v in pair.most_common():
        if v < min_edge:
            continue
        if a in top and b in top:
            links.append({"source": a, "target": b, "value": v})
    return {"nodes": nodes, "links": links}


# ── tone (VADER-style) ───────────────────────────────────────────────────────
def score_tone(text: str, lexicon: dict) -> float:
    """Coarse tone in [-1, +1] for one text (negation-aware-ish)."""
    toks = _TOKEN_RE.findall((text or "").lower())
    if not toks:
        return 0.0
    total = 0.0
    for i, t in enumerate(toks):
        w = lexicon.get(t)
        if w is None:
            continue
        # negation flips the previous sentiment word
        if i > 0 and toks[i - 1] in {"not", "no", "never", "without", "isn't", "wasn't",
                                      "don't", "doesn't", "didn't", "can't", "won't"}:
            w = -w * 0.7
        # intensifier scales it
        if i > 0 and toks[i - 1] in {"very", "really", "extremely", "so", "too", "incredibly"}:
            w *= 1.4
        total += w
    norm = total / math.sqrt(len(toks))
    return max(-1.0, min(1.0, norm / 3.0))


def tone_aggregates(obs: list[dict], lexicon: dict) -> dict:
    by_src: dict[str, list[float]] = defaultdict(list)
    allv = []
    for o in obs:
        s = score_tone(_text(o), lexicon)
        by_src[o.get("source", "?")].append(s)
        allv.append(s)
    mean = (sum(allv) / len(allv)) if allv else 0.0

    def buckets(vals):
        pos = sum(1 for v in vals if v > 0.15)
        neg = sum(1 for v in vals if v < -0.15)
        neu = len(vals) - pos - neg
        return {"pos": pos, "neu": neu, "neg": neg}

    return {
        "mean": round(mean, 3),
        "by_source": {s: {"mean": round(sum(v) / len(v), 3) if v else 0.0,
                          "n": len(v), **buckets(v)} for s, v in by_src.items()},
    }


# ── clusters ─────────────────────────────────────────────────────────────────
def _cluster_key(o: dict, assignments: dict) -> Optional[tuple[str, str]]:
    """(cluster_id, label) for one observation, or None if unassigned."""
    a = assignments.get(o.get("id") or o.get("_id"))
    if not a:
        return None
    cid = a.get("cluster_id", "?")
    return (cid, a.get("label", cid))


def cluster_summary(obs: list[dict], assignments: dict) -> dict:
    """Summarize a {obs_id -> {cluster_id,label}} map against observations."""
    by_cluster: dict[str, list[dict]] = defaultdict(list)
    orphan = 0
    for o in obs:
        a = assignments.get(o.get("id") or o.get("_id"))
        if not a:
            orphan += 1
            continue
        by_cluster[a.get("cluster_id", "?")].append(o)
    clusters = []
    for cid, items in by_cluster.items():
        label = items[0] and assignments.get(items[0].get("id"), {}).get("label", cid)
        # top terms inside the cluster
        c = Counter()
        for o in items:
            for t in tokenize(_text(o)):
                c[t] += 1
        clusters.append({
            "cluster_id": cid, "label": label, "count": len(items),
            "top_terms": [t for t, _ in c.most_common(8)],
            "sources": dict(Counter(o.get("source", "?") for o in items)),
            "sample": [{"title": o.get("title", ""), "source": o.get("source", ""),
                        "url": o.get("native_url", "")} for o in items[:4]],
        })
    clusters.sort(key=lambda c: c["count"], reverse=True)
    return {"clusters": clusters, "unassigned": orphan, "k": len(clusters)}


def emerging_clusters(obs: list[dict], assignments: dict, now_ms: int,
                      n: int = 10) -> list[dict]:
    """Clusters whose membership is rising: last 24h vs the 7-day baseline."""
    recent_cut = now_ms - 24 * 3_600_000
    base_cut = now_ms - 8 * 24 * 3_600_000
    recent: Counter = Counter()
    baseline: Counter = Counter()
    for o in obs:
        k = _cluster_key(o, assignments)
        if not k:
            continue
        ms = o.get("observed_at_ms") or 0
        if ms >= recent_cut:
            recent[k] += 1
        elif ms >= base_cut:
            baseline[k] += 1
    out = []
    for k, rc in recent.items():
        bc = baseline.get(k, 0)
        score = rc / max(bc / 7.0, 0.5)
        out.append({"cluster_id": k[0], "label": k[1], "recent": rc,
                    "baseline": bc, "score": round(score, 2)})
    out.sort(key=lambda x: (-x["score"], -x["recent"]))
    return out[:n]


def cluster_volume_series(obs: list[dict], assignments: dict,
                          granularity: str = "auto", n: int = 12) -> dict:
    """Per-cluster counts per time bucket — the Cluster Trends series."""
    times = [o.get("observed_at_ms") or 0 for o in obs if o.get("observed_at_ms")]
    if not times:
        return {"bucket": "day", "buckets": [], "series": []}
    span_days = (max(times) - min(times)) / 86_400_000
    if granularity == "auto":
        granularity = "hour" if span_days <= 2 else "day"
    keyf = _hour_key if granularity == "hour" else _day_key
    by: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    buckets_seen: set[str] = set()
    labels: dict[str, str] = {}
    for o in obs:
        k = _cluster_key(o, assignments)
        ms = o.get("observed_at_ms") or 0
        if not k or not ms:
            continue
        b = keyf(ms)
        buckets_seen.add(b)
        by[k[0]][b] += 1
        labels.setdefault(k[0], k[1])
    buckets = sorted(buckets_seen)
    ranked = sorted(by, key=lambda c: -sum(by[c].values()))[:n]
    series = [{"name": labels.get(c, c), "cluster_id": c,
               "data": [by[c].get(b, 0) for b in buckets]} for c in ranked]
    return {"bucket": granularity, "buckets": buckets, "series": series}


def cluster_regions(obs: list[dict], assignments: dict, n: int = 12) -> list[dict]:
    """Cluster × origin-region contingency — the spatiotemporal view.

    Regions come from the collector (GDELT items carry one); most other
    sources report ``Unknown``, so expect a mostly-empty matrix.
    """
    by: dict[str, Counter] = defaultdict(Counter)
    labels: dict[str, str] = {}
    for o in obs:
        k = _cluster_key(o, assignments)
        if not k:
            continue
        by[k[0]][o.get("region") or "Unknown"] += 1
        labels.setdefault(k[0], k[1])
    out = []
    for cid in sorted(by, key=lambda c: -sum(by[c].values()))[:n]:
        out.append({"cluster_id": cid, "label": labels.get(cid, cid),
                    "regions": dict(by[cid])})
    return out


def term_volume_series(obs: list[dict], top_n: int = 8,
                       bucket_n: int = 30) -> dict:
    """Top terms × day buckets — Topic Evolution."""
    freq: Counter = Counter()
    per_term: dict[str, Counter] = defaultdict(Counter)
    for o in obs:
        b = _day_key(o.get("observed_at_ms") or 0)
        for t in set(tokenize(_text(o))):
            freq[t] += 1
            if b:
                per_term[t][b] += 1
    buckets = sorted({b for c in per_term.values() for b in c})
    if len(buckets) > bucket_n:
        buckets = buckets[-bucket_n:]
    series = [{"name": t, "data": [per_term[t].get(b, 0) for b in buckets]}
              for t, _ in freq.most_common(top_n)]
    return {"buckets": buckets, "series": series}


# ── incremental buckets (the rollup contract) ───────────────────────────────
# A bucket is the only thing the corpus is ever aggregated into. The rollup
# module persists one bucket per hour (48 h), one per day (90 d) and one for
# all time; /api/analytics merges the buckets in the window instead of
# re-reading documents. compute() below walks documents through the same
# accumulator, so the two paths cannot drift.
def empty_bucket() -> dict:
    return {"n": 0, "by_source": {}, "by_type": {}, "regions": {},
            "tone": {"sum": 0.0, "n": 0, "pos": 0, "neg": 0, "neu": 0},
            "tone_src": {}, "terms": {}, "bigrams": {}, "pairs": {},
            "first_ms": 0, "last_ms": 0}


def _bump(d: dict, key: str, value=1) -> None:
    d[key] = d.get(key, 0) + value


def _tone_bin(score: float) -> str:
    return "pos" if score > 0.15 else "neg" if score < -0.15 else "neu"


def acc_doc(b: dict, o: dict, lexicon: Optional[dict] = None) -> None:
    """Fold one observation into a bucket (also the in-memory path)."""
    src = o.get("source") or "?"
    ms = o.get("observed_at_ms") or 0
    b["n"] += 1
    _bump(b["by_source"], src)
    _bump(b["by_type"], o.get("source_type") or "?")
    _bump(b["regions"], o.get("region") or "Unknown")

    text = _text(o)
    toks = tokenize(text)
    for t in toks:
        _bump(b["terms"], t)
    for a, c in zip(toks, toks[1:]):
        if a != c:
            _bump(b["bigrams"], a + " " + c)
    # co-occurrence: unique terms of one document, capped, so a long article
    # cannot create an edge for every pair of words it contains
    uniq = list(dict.fromkeys(toks))[:12]
    for i in range(len(uniq)):
        for j in range(i + 1, len(uniq)):
            a, c = sorted((uniq[i], uniq[j]))
            if a != c:
                _bump(b["pairs"], a + "\x1f" + c)

    score = score_tone(text, lexicon) if lexicon else 0.0
    tone = b["tone"]
    tone["sum"] += score
    tone["n"] += 1
    tone[_tone_bin(score)] += 1
    st = b["tone_src"].setdefault(src, {"sum": 0.0, "n": 0, "pos": 0, "neg": 0, "neu": 0})
    st["sum"] += score
    st["n"] += 1
    st[_tone_bin(score)] += 1

    if ms:
        if not b["first_ms"] or ms < b["first_ms"]:
            b["first_ms"] = ms
        if ms > b["last_ms"]:
            b["last_ms"] = ms


def merge_into(dst: dict, src: dict) -> dict:
    """Add ``src`` into ``dst`` in place (integers and counters)."""
    for k in ("n", "first_ms", "last_ms"):
        if k in ("first_ms",):
            if src.get(k) and (not dst.get(k) or src[k] < dst[k]):
                dst[k] = src[k]
        elif k == "last_ms":
            if src.get(k, 0) > dst.get(k, 0):
                dst[k] = src[k]
        else:
            dst[k] = dst.get(k, 0) + src.get(k, 0)
    for k in ("by_source", "by_type", "regions", "terms", "bigrams", "pairs"):
        d = dst.setdefault(k, {})
        for name, val in (src.get(k) or {}).items():
            d[name] = d.get(name, 0) + val
    for k in ("tone",):
        d = dst.setdefault(k, {"sum": 0.0, "n": 0, "pos": 0, "neg": 0, "neu": 0})
        s = src.get(k) or {}
        for name in ("sum", "n", "pos", "neg", "neu"):
            d[name] = d.get(name, 0) + s.get(name, 0)
    d = dst.setdefault("tone_src", {})
    for name, st in (src.get("tone_src") or {}).items():
        tgt = d.setdefault(name, {"sum": 0.0, "n": 0, "pos": 0, "neg": 0, "neu": 0})
        for f in ("sum", "n", "pos", "neg", "neu"):
            tgt[f] = tgt.get(f, 0) + st.get(f, 0)
    return dst


def _bucket_of(b: dict, key: str) -> dict:
    out = {k: b.get(k) for k in ("by_source", "by_type", "regions", "terms",
                                 "bigrams", "pairs", "tone", "tone_src")}
    out["n"] = b.get("n", 0)
    out["first_ms"] = b.get("first_ms", 0)
    out["last_ms"] = b.get("last_ms", 0)
    out["key"] = key
    return out


def rollup_from_docs(obs: list[dict], lexicon: Optional[dict] = None,
                     now_ms: int = 0, granularity: str = "auto") -> dict:
    """Build a window from documents (the reference path for compute())."""
    hours: dict[str, dict] = {}
    days: dict[str, dict] = {}
    totals = empty_bucket()
    times = []
    for o in obs:
        ms = o.get("observed_at_ms") or 0
        acc_doc(totals, o, lexicon)
        if not ms:
            continue
        times.append(ms)
        acc_doc(hours.setdefault(_hour_key(ms), empty_bucket()), o, lexicon)
        acc_doc(days.setdefault(_day_key(ms), empty_bucket()), o, lexicon)
    if granularity == "auto":
        span_days = ((max(times) - min(times)) / 86_400_000) if len(times) > 1 else 0
        granularity = "hour" if span_days <= 2 else "day"
    return make_window(hours, days, totals, granularity)


def make_window(hours: dict, days: dict, totals: dict, granularity: str) -> dict:
    src = hours if granularity == "hour" else days
    return {
        "granularity": granularity,
        "buckets": [_bucket_of(src[k], k) for k in sorted(src)],
        "hours": {k: _bucket_of(v, k) for k, v in hours.items()},
        "days": {k: _bucket_of(v, k) for k, v in days.items()},
        "totals": totals,
    }


def _rank(counter: dict, n: int, min_value: int = 1) -> list[dict]:
    items = [(k, v) for k, v in (counter or {}).items() if v >= min_value]
    items.sort(key=lambda kv: (-kv[1], kv[0]))
    return [{"name": k, "value": v} for k, v in items[:n]]


def _sum_sources(buckets: dict) -> dict:
    out: dict[str, int] = {}
    for b in buckets.values():
        for name, n in (b.get("by_source") or {}).items():
            out[name] = out.get(name, 0) + n
    return out


def _sum_terms(buckets) -> dict:
    out: dict[str, int] = {}
    for b in buckets:
        for name, n in (b.get("terms") or {}).items():
            out[name] = out.get(name, 0) + n
    return out


def compute_from_rollup(win: dict, cluster_agg: Optional[dict] = None,
                        now_ms: int = 0) -> dict:
    """Assemble the /api/analytics blob from pre-aggregated buckets."""
    import time
    now = now_ms or int(time.time() * 1000)
    totals = win.get("totals") or empty_bucket()
    buckets = win.get("buckets") or []
    keys = [b["key"] for b in buckets]
    sources = sorted({s for b in buckets for s in (b.get("by_source") or {})})
    series = [{"name": s,
               "data": [(b.get("by_source") or {}).get(s, 0) for b in buckets]}
              for s in sources]
    total = [b.get("n", 0) for b in buckets]
    vol = {"bucket": win.get("granularity", "day"), "buckets": keys,
           "series": series, "total": total}

    # 24 h vs 7 d: the hour buckets are always loaded, the day buckets cover
    # the rest of the baseline, so no document is touched here.
    hours = win.get("hours") or {}
    days = win.get("days") or {}
    hkeys = sorted(hours)
    recent_terms: dict[str, int] = {}
    recent_src: dict[str, int] = {}
    for k in hkeys[-24:]:
        b = hours[k]
        for t, v in (b.get("terms") or {}).items():
            recent_terms[t] = recent_terms.get(t, 0) + v
        for s, v in (b.get("by_source") or {}).items():
            recent_src[s] = recent_src.get(s, 0) + v
    dkeys = sorted(days)
    baseline_terms: dict[str, int] = {}
    baseline_src: dict[str, int] = {}
    for k in dkeys[-7:-1]:
        b = days[k]
        for t, v in (b.get("terms") or {}).items():
            baseline_terms[t] = baseline_terms.get(t, 0) + v
        for s, v in (b.get("by_source") or {}).items():
            baseline_src[s] = baseline_src.get(s, 0) + v

    trending = []
    for term, rc in recent_terms.items():
        if rc < 2:
            continue
        bc = baseline_terms.get(term, 0)
        recent_rate = rc / 24.0
        base_rate = (bc + 1) / (24.0 * 7)
        score = rc * math.log2((recent_rate + 1e-9) / base_rate + 1.0)
        if score > 0:
            trending.append({"name": term, "value": round(score, 2),
                             "recent": rc, "baseline": bc})
    trending.sort(key=lambda x: (-x["value"], x["name"]))

    hot = []
    for src, rc in recent_src.items():
        bc = baseline_src.get(src, 0)
        hot.append({"name": src, "value": rc,
                    "heat": round(rc / max(bc / 7.0, 0.5), 2)})
    hot.sort(key=lambda x: (-x["heat"], x["name"]))

    pairs = totals.get("pairs") or {}
    node_freq = totals.get("terms") or {}
    top_nodes = [{"id": t, "name": t, "value": v} for t, v in
                 sorted(node_freq.items(), key=lambda kv: (-kv[1], kv[0]))[:60]]
    keep = {n["id"] for n in top_nodes}
    links = []
    for key, v in sorted(pairs.items(), key=lambda kv: (-kv[1], kv[0])):
        if v < 3:
            continue
        a, _, c = key.partition("\x1f")
        if a in keep and c in keep:
            links.append({"source": a, "target": c, "value": v})

    tone = totals.get("tone") or {}
    tone_n = tone.get("n", 0) or 1
    tone_src = {}
    for src, st in (totals.get("tone_src") or {}).items():
        n = st.get("n", 0) or 1
        tone_src[src] = {"mean": round(st.get("sum", 0.0) / n, 3), "n": st.get("n", 0),
                         "pos": st.get("pos", 0), "neu": st.get("neu", 0),
                         "neg": st.get("neg", 0)}

    # term evolution: top terms by day (the day buckets are already loaded)
    per_term: dict[str, dict[str, int]] = {}
    for k in dkeys[-30:]:
        for t, v in (days[k].get("terms") or {}).items():
            per_term.setdefault(t, {})[k] = v
    top_terms_all = sorted(node_freq.items(), key=lambda kv: (-kv[1], kv[0]))[:8]
    term_vol = {"buckets": dkeys[-30:],
                "series": [{"name": t, "data": [per_term.get(t, {}).get(k, 0)
                                                for k in dkeys[-30:]]}
                           for t, _ in top_terms_all]}

    return {
        "generated_at_ms": now,
        "n": totals.get("n", 0),
        "volume": vol,
        "spikes": spike_scores(vol),
        "hot_now": hot[:12],
        "trending": trending[:20],
        "cooccurrence": {"nodes": top_nodes, "links": links},
        "top_terms": _rank(node_freq, 100),
        "top_bigrams": _rank(totals.get("bigrams") or {}, 50, min_value=2),
        "tone": {"mean": round(tone.get("sum", 0.0) / tone_n, 3),
                 "by_source": tone_src},
        **_cluster_sections(cluster_agg or {}, win),
        "term_volume": term_vol,
        "sources": dict(totals.get("by_source") or {}),
        "regions": dict(totals.get("regions") or {}),
        "coverage": {
            "docs": totals.get("n", 0),
            "first_ms": totals.get("first_ms", 0),
            "last_ms": totals.get("last_ms", 0),
            "granularity": win.get("granularity", "day"),
        },
    }


# ── master blob ──────────────────────────────────────────────────────────────
def cluster_agg(obs: list[dict], assignments: dict, now_ms: int = 0) -> dict:
    """The four cluster sections, materialised once per clustering run.

    Cluster membership only changes when /api/cluster recomputes, so this is
    computed there and stored beside the assignments — /api/analytics never
    needs to read documents for it. Counts are kept per day so a window can
    still be honoured at read time.
    """
    import time
    now = now_ms or int(time.time() * 1000)
    return {
        "clusters": cluster_summary(obs, assignments),
        "emerging": emerging_clusters(obs, assignments, now),
        "volume": cluster_volume_series(obs, assignments),
        "regions": cluster_regions(obs, assignments),
        "generated_at_ms": now,
    }


def _window_days(win: dict) -> set:
    if win.get("granularity") == "hour":
        return {k[:10] for k in (win.get("hours") or {})}
    return set(win.get("days") or {})


def _cluster_sections(cagg: dict, win: dict) -> dict:
    """Cluster counts clipped to the window, using the per-day series."""
    base = cagg.get("clusters") or {"clusters": [], "unassigned": 0, "k": 0}
    volumes = cagg.get("volume") or {"bucket": "day", "buckets": [], "series": []}
    days = _window_days(win)
    buckets = [b for b in volumes.get("buckets", []) if b in days]
    idx = [i for i, b in enumerate(volumes.get("buckets", [])) if b in days]
    series = []
    for srs in volumes.get("series", []):
        data = srs.get("data") or []
        series.append({**srs, "data": [data[i] for i in idx if i < len(data)]})
    if not idx:
        return {"clusters": base,
                "emerging_clusters": cagg.get("emerging", []),
                "cluster_volume": {**volumes, "buckets": [], "series": []},
                "cluster_regions": cagg.get("regions", [])}
    counts = {srs.get("cluster_id"): sum(srs["data"]) for srs in series}
    clusters = [{**c, "count": counts.get(c.get("cluster_id"), 0)}
                for c in base.get("clusters", [])]
    clusters = [c for c in clusters if c["count"] > 0]
    clusters.sort(key=lambda c: -c["count"])
    return {
        "clusters": {**base, "clusters": clusters, "k": len(clusters)},
        "emerging_clusters": cagg.get("emerging", []),
        "cluster_volume": {**volumes, "buckets": buckets, "series": series},
        "cluster_regions": cagg.get("regions", []),
    }


def compute(obs: list[dict], lexicon: dict, cluster_assignments: Optional[dict] = None,
            now_ms: Optional[int] = None) -> dict:
    """Compute the full analytics blob for a list of docs.

    This is the reference path (tests, and the fallback before the rollups
    exist): it folds the documents into buckets with the same accumulator the
    rollup writer uses, then assembles the blob. The server serves
    :func:`compute_from_rollup` over persisted buckets instead.
    """
    import time
    now = now_ms or int(time.time() * 1000)
    assigns = cluster_assignments or {}
    win = rollup_from_docs(obs, lexicon, now)
    return compute_from_rollup(win, cluster_agg(obs, assigns), now)
