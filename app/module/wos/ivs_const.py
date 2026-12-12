"""Constants shared by the IVS scorer and the WOS projection reader.

Keeping this tiny module separate lets the WOS web process read the sidecar
and enqueue the projection task without importing the scorer (which pulls in
the feature/lexicon machinery and, optionally, the embedding loader).
"""
IVS_VERSION = "ivs-1"
IVS_DOC_ID = "IVS-current"
IVS_META_ID = "IVS-META"

# The public discrete bands. Keep this table the single source of truth for
# the scorer, API filters and the reader UI.
BANDS = (
    (0, 10, "Empty", "empty"),
    (11, 25, "Minimal", "minimal"),
    (26, 40, "Low", "low"),
    (41, 60, "Moderate", "moderate"),
    (61, 75, "High", "high"),
    (76, 90, "Very high", "very_high"),
    (91, 100, "Exceptional", "exceptional"),
)
BAND_BY_SLUG = {slug: {"min": lo, "max": hi, "label": label, "slug": slug}
                for lo, hi, label, slug in BANDS}


def band_for(score: int) -> str:
    for lo, hi, label, _slug in BANDS:
        if lo <= score <= hi:
            return label
    return BANDS[-1][2]
