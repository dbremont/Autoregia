"""IVS scorer, projection and isolation tests (no CouchDB, no server)."""
import json
from pathlib import Path

from wos import ivs, ivs_projection


BENCH = Path(__file__).with_name("data") / "ivs-benchmark.json"
PAIRS = [
    ("T06", "T07"), ("T07", "T09"), ("T13", "T14"), ("T14", "T15"),
    ("T22", "T23"), ("T23", "T24"), ("T29", "T30"), ("T31", "T32"),
    ("T32", "T33"),
]


def test_benchmark_quality_gates():
    rows = json.loads(BENCH.read_text(encoding="utf-8"))
    got = {}
    errors = []
    false_high = []
    for row in rows:
        score = ivs.score_observation({"title": row["content"]})["ivs"]
        got[row["id"]] = score
        errors.append(abs(score - row["expected_score"]))
        if row["expected_score"] <= 25 and score > 40:
            false_high.append(row["id"])
    assert sum(errors) / len(errors) <= 10
    assert max(errors) <= 20
    assert not false_high
    for low, high in PAIRS:
        assert got[low] < got[high], (low, got[low], high, got[high])


def test_discrete_band_boundaries():
    from wos.ivs_const import BAND_BY_SLUG, band_for
    assert band_for(0) == "Empty" and band_for(10) == "Empty"
    assert band_for(11) == "Minimal" and band_for(25) == "Minimal"
    assert band_for(26) == "Low" and band_for(40) == "Low"
    assert band_for(41) == "Moderate" and band_for(60) == "Moderate"
    assert band_for(61) == "High" and band_for(75) == "High"
    assert band_for(76) == "Very high" and band_for(90) == "Very high"
    assert band_for(91) == "Exceptional" and band_for(100) == "Exceptional"
    assert set(BAND_BY_SLUG) == {"empty", "minimal", "low", "moderate",
                                 "high", "very_high", "exceptional"}


def test_band_and_class_are_separate_readings():
    scored = ivs.score_observation(
        {"title": "Shelter contributed 60% of the monthly CPI increase, "
                  "according to the latest BLS report."})
    assert scored["ivs_band"] == "Very high"
    assert scored["ivs_class"] == "sourced_claim"
    assert set(scored["ivs_dims"]) == set(ivs.WEIGHTS)


def test_reaction_scores_stay_low():
    for text in ("Russia must be so proud.", "This is absolutely ridiculous.",
                 "Everyone is underestimating the impact of AI."):
        assert ivs.score_observation({"title": text})["ivs"] <= 10


def test_score_documents_is_incremental_and_idempotent():
    obs = [
        {"id": "OBS-a", "doc_type": "observation", "title":
         "Inflation increased by 0.4% in November.",
         "captured_at_ms": 1000},
        {"id": "OBS-b", "doc_type": "observation", "title":
         "Shelter contributed 60% of the CPI increase, according to the BLS report.",
         "captured_at_ms": 2000},
    ]
    first = ivs.score_documents(obs, None, mode="incremental")
    assert first["counts"]["scored"] == 2
    assert first["projection"]["items"]["OBS-a"]["ivs"] > 0
    second = ivs.score_documents(obs, first["projection"], mode="incremental")
    assert second["counts"]["scored"] == 0
    assert second["counts"]["pending"] == 0
    assert second["projection"]["items"]["OBS-b"]["v"] == ivs.IVS_VERSION


def test_version_bump_makes_entries_pending():
    obs = [{"id": "OBS-a", "doc_type": "observation", "title": "A fact."}]
    projection = {"items": {"OBS-a": {"v": "old", "status": "final"}}}
    assert ivs.pending_observations(obs, projection["items"])
    projection["items"]["OBS-a"]["v"] = ivs.IVS_VERSION
    assert not ivs.pending_observations(obs, projection["items"])


class _Store:
    def __init__(self, docs):
        self.docs = {d["id"]: d for d in docs}

    def get(self, doc_id):
        return self.docs.get(doc_id)

    def all(self):
        return list(self.docs.values())

    def ids_range(self, start, end):
        return sorted(i for i in self.docs if start <= i <= end)


def test_projection_attach_and_coverage():
    docs = [
        {"id": "OBS-a", "doc_type": "observation", "title": "One"},
        {"id": "OBS-b", "doc_type": "observation", "title": "Two"},
    ]
    store = _Store(docs + [{
        "id": ivs.IVS_DOC_ID, "doc_type": "ivs", "updated_at_ms": 5,
        "engine": "lexical", "items": {
            "OBS-a": {"ivs": 72, "band": "High", "class": "factual_report",
                       "dims": {}, "conf": 0.8, "v": ivs.IVS_VERSION,
                       "engine": "lexical", "status": "final"},
        },
    }])
    ivs_projection.invalidate()
    merged = ivs_projection.attach(docs, ivs_projection.entries(store))
    assert merged[0]["ivs"] == 72 and merged[0]["ivs_status"] == "final"
    assert merged[1]["ivs_status"] == "pending"
    cov = ivs_projection.coverage(store)
    assert cov["observations"] == 2 and cov["scored"] == 1 and cov["pending"] == 1


def test_wos_server_never_imports_the_scorer():
    source = (Path(__file__).with_name("server.py")).read_text(encoding="utf-8")
    assert "import ivs\n" not in source
    assert "from wos import ivs" not in source
    assert "ivs_projection" in source


def test_enqueue_is_coalesced(monkeypatch):
    calls = []

    def fake_submit(handle_id, payload=None, **kwargs):
        calls.append((handle_id, payload, kwargs))
        return {"id": "QTASK-test", "state": "pending"}

    monkeypatch.setattr(ivs_projection.ctes_client, "submit", fake_submit)
    first = ivs_projection.enqueue(mode="incremental", reason="test")
    assert first["ok"] and first["task"]["id"] == "QTASK-test"
    assert first["task_id"] == "QTASK-test"
    assert first["task_url"].endswith("/#queue/QTASK-test")
    handle, payload, kwargs = calls[0]
    assert handle == "wos-ivs" and payload["mode"] == "incremental"
    assert kwargs["idempotency_key"].startswith("wos:ivs:")
    ids = ["OBS-b", "OBS-a"]
    tagged = ivs_projection.enqueue(ids=ids, mode="incremental", reason="ingest")
    assert tagged["ok"]
    handle, payload, kwargs = calls[-1]
    assert payload["ids"] == ids
    assert kwargs["idempotency_key"].startswith("wos:ivs:")


def test_duplicate_projection_is_capped():
    obs = [
        {"id": "OBS-a", "doc_type": "observation",
         "title": "Shelter contributed 60% of the CPI increase, according to BLS.",
         "captured_at_ms": 1000},
        {"id": "OBS-b", "doc_type": "observation",
         "title": "Shelter contributed 60% of the CPI increase, according to BLS.",
         "captured_at_ms": 2000},
    ]
    result = ivs.score_documents(obs, None, mode="rebuild")
    assert result["projection"]["items"]["OBS-b"]["ivs"] <= 40


def test_score_ids_touches_only_the_named_observations():
    class _Store:
        def __init__(self, docs):
            self.docs = {d["id"]: d for d in docs}

        def get(self, doc_id):
            return self.docs.get(doc_id)

    docs = [
        {"id": "OBS-a", "doc_type": "observation",
         "title": "Inflation increased by 0.4% in November.",
         "captured_at_ms": 1000},
        {"id": "OBS-b", "doc_type": "observation",
         "title": "Russia must be so proud.", "captured_at_ms": 2000},
    ]
    store = _Store(docs)
    roll = {"n": 10, "terms": {}, "bigrams": {}}
    result = ivs.score_ids(store, ["OBS-a"], None, {}, roll)
    assert set(result["projection"]["items"]) == {"OBS-a"}
    assert result["counts"]["scored"] == 1
    assert result["projection"]["items"]["OBS-a"]["ivs"] > 0


def test_pending_ids_and_chunk_feeder(monkeypatch):
    class _Store:
        def __init__(self, docs):
            self.docs = {d["id"]: d for d in docs}

        def get(self, doc_id):
            return self.docs.get(doc_id)

        def all(self):
            return list(self.docs.values())

        def ids_range(self, start, end):
            return sorted(i for i in self.docs if start <= i <= end)

    docs = [
        {"id": "OBS-a", "doc_type": "observation", "title": "a",
         "captured_at_ms": 1},
        {"id": "OBS-b", "doc_type": "observation", "title": "b",
         "captured_at_ms": 2},
        {"id": "OBS-c", "doc_type": "observation", "title": "c",
         "captured_at_ms": 3},
    ]
    store = _Store(docs + [{
        "id": ivs.IVS_DOC_ID, "items": {
            "OBS-a": {"v": ivs.IVS_VERSION, "status": "final", "ivs": 50},
        },
    }])
    ivs_projection.invalidate()
    assert ivs_projection.pending_ids(store) == ["OBS-b", "OBS-c"]
    assert ivs_projection.pending_ids(store, limit=1) == ["OBS-b"]

    calls = []
    monkeypatch.setattr(ivs_projection.ctes_client, "tasks", lambda **kw: [])
    monkeypatch.setattr(ivs_projection.ctes_client, "submit",
                        lambda *a, **kw: calls.append((a, kw)) or {"id": "QTASK-chunk"})
    ivs_projection.invalidate()
    result = ivs_projection.enqueue_chunk(store, limit=1)
    assert result["chunk"] == 1 and result["pending"] == 2
    assert calls[-1][0][1]["ids"] == ["OBS-b"]

    monkeypatch.setattr(ivs_projection.ctes_client, "tasks", lambda **kw: [
        {"id": "QTASK-active", "handle_id": "wos-ivs", "state": "running"}])
    ivs_projection.invalidate()
    busy = ivs_projection.enqueue_chunk(store, limit=1)
    assert busy["skipped"] == "projection busy"
    assert busy["task_id"] == "QTASK-active"
