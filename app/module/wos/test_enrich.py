"""Presentation-only observation enrichment tests (no CouchDB)."""
from wos import enrich, enrich_projection


def test_clean_text_collapses_blank_lines_and_preserves_paragraphs():
    raw = "  First line.  \n\n\n\n Second   line. \n \nThird line.\n\n"
    clean = enrich.clean_text(raw)
    assert clean == "First line.\n\nSecond line.\n\nThird line."
    assert "First line." in clean and "Third line." in clean


def test_extract_links_offsets_and_clean_body():
    text = "Read https://example.com/a, then www.example.org/b."
    links = enrich.extract_links(text)
    assert [x["host"] for x in links] == ["example.com", "www.example.org"]
    assert links[0]["url"] == "https://example.com/a"
    assert text[links[0]["start"]:links[0]["end"]] == "https://example.com/a"
    assert text[links[1]["start"]:links[1]["end"]] == "www.example.org/b"


def test_process_observation_is_separate_from_raw():
    obs = {"id": "OBS-a", "body": "\n\nA fact.\n\n\n\nAnother fact.\n\n"}
    out = enrich.process_observation(obs)
    assert out["clean_body"] == "A fact.\n\nAnother fact."
    assert out["version"] == enrich.ENRICH_VERSION
    assert obs["body"].startswith("\n\n")


class _Store:
    def __init__(self, docs):
        self.docs = {d["id"]: d for d in docs}

    def get(self, doc_id):
        return self.docs.get(doc_id)

    def ids_range(self, start, end):
        return sorted(i for i in self.docs if start <= i <= end)


def test_projection_attach_and_pending():
    store = _Store([
        {"id": "OBS-a", "doc_type": "observation", "body": "A"},
        {"id": "OBS-b", "doc_type": "observation", "body": "B"},
        {"id": enrich.ENRICH_INDEX_ID, "doc_type": "enrich_index", "items": {
            "OBS-a": {"version": enrich.ENRICH_VERSION, "source_hash": "x"}}},
        {"id": enrich.sidecar_id("OBS-a"), "doc_type": "enrich",
         "obs_id": "OBS-a", "clean_body": "A", "links": [],
         "version": enrich.ENRICH_VERSION, "status": "final"},
    ])
    docs = [store.get("OBS-a"), store.get("OBS-b")]
    out = enrich_projection.attach(store, docs)
    assert out[0]["clean_body"] == "A" and out[0]["enrich_status"] == "final"
    assert out[1]["enrich_status"] == "pending"
    assert enrich_projection.pending_ids(store) == ["OBS-b"]
    assert "clean_body" not in store.get(enrich.ENRICH_INDEX_ID)["items"]["OBS-a"]
