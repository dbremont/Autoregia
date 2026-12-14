"""
AGS corpus index — scan, describe, and safely resolve the markdown corpus.

The corpus is a directory of tag-front-mattered markdown files. This module
owns the read-only model the index and reader render:

    build_index()      one JSON-able index (tree + file metadata + plain text)
    resolve_note(rel)  the on-disk path for a note address, or None
    read_note(rel)     the note's markdown source
    resolve_asset(rel) the on-disk path for a note image, or None

No build step: the index is rebuilt when a file's mtime/size changes, which is
cheap for a corpus this size and keeps the source of truth on disk.

Front matter is ``---`` fenced and supports the subset the corpus uses::

    tags: [policy, health]      inline list; required, first tag is the corpus
    summary: one line           optional reading
    order: 4                    optional position among siblings
    group: domain               optional editorial group (constitution, domain)
    keywords: [sleep, energy]   optional search words (not facet tags)

The title is the first ``# `` heading; the file name is the address.
"""
import html
import os
import re
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("AGS_NOTES_DIR", str(HERE / "notes"))).resolve()

RESERVED = {"assets", "api", "raw", "static"}
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif"}
TAG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
TITLE_RE = re.compile(r"^#\s+(.+?)\s*#*\s*$")
WORD_RE = re.compile(r"[a-z0-9]+")
FENCE_RE = re.compile(r"^```.*?^```", re.DOTALL | re.MULTILINE)
INLINE_CODE_RE = re.compile(r"`([^`]*)`")
LINK_RE = re.compile(r"\[([^\]]*)\]\([^)]*\)")
IMAGE_RE = re.compile(r"!\[([^\]]*)\]\([^)]*\)")
HTML_RE = re.compile(r"<[^>]+>")
MD_MARKS_RE = re.compile(r"[#>*_~\-]+")

_cache = {"signature": None, "index": None}


# ── front matter ──────────────────────────────────────────────
def parse_front_matter(text):
    """Return (meta, body). Unknown keys are kept but ignored by callers."""
    text = text.replace("\r\n", "\n")
    if not text.startswith("---\n"):
        return {}, text
    end = text.find("\n---", 4)
    if end < 0:
        return {}, text
    block = text[4:end]
    body = text[end + 4:]
    if body.startswith("\n"):
        body = body[1:]
    meta = {}
    for line in block.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or ":" not in line:
            continue
        key, _, raw = line.partition(":")
        key = key.strip()
        raw = raw.strip()
        if raw.startswith("[") and raw.endswith("]"):
            values = [v.strip().strip("'\"") for v in raw[1:-1].split(",")]
            meta[key] = [v for v in values if v]
        else:
            meta[key] = raw.strip("'\"")
    return meta, body


def _tags(meta):
    raw = meta.get("tags") or []
    if isinstance(raw, str):
        raw = [raw]
    return [t for t in raw if TAG_RE.match(t)]


def _keywords(meta):
    raw = meta.get("keywords") or []
    if isinstance(raw, str):
        raw = [raw]
    return [k for k in raw if k]


def _order(meta):
    try:
        return int(str(meta.get("order", "")).strip())
    except (TypeError, ValueError):
        return 10_000


def title_of(body, fallback):
    for line in body.splitlines():
        m = TITLE_RE.match(line.strip())
        if m:
            return m.group(1).strip()
    return fallback


def body_without_title(body):
    """Drop the first H1: the navigator header owns the title."""
    lines = body.splitlines()
    for i, line in enumerate(lines):
        if TITLE_RE.match(line.strip()):
            del lines[i]
            return "\n".join(lines)
    return body


def headings_of(body):
    out = []
    for line in body.splitlines():
        m = HEADING_RE.match(line.strip())
        if m:
            out.append({"level": len(m.group(1)), "text": m.group(2).strip()})
    return out


def plain_text(body):
    text = FENCE_RE.sub(" ", body)
    text = IMAGE_RE.sub(" ", text)
    text = LINK_RE.sub(r"\1", text)
    text = INLINE_CODE_RE.sub(r"\1", text)
    text = HTML_RE.sub(" ", text)
    text = MD_MARKS_RE.sub(" ", text)
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


# ── path safety ───────────────────────────────────────────────
def _parts(rel):
    if not rel or rel.startswith("/") or "\\" in rel:
        return None
    parts = [p for p in rel.split("/") if p]
    if not parts:
        return None
    if any(p in (".", "..") or p.startswith(".") for p in parts):
        return None
    return parts


def _inside(path, base):
    try:
        path.relative_to(base)
        return True
    except ValueError:
        return False


def resolve_note(rel):
    parts = _parts(rel)
    if not parts or parts[0] in RESERVED:
        return None
    if not parts[-1].endswith(".md"):
        return None
    target = (ROOT.joinpath(*parts)).resolve()
    if not _inside(target, ROOT) or not target.is_file():
        return None
    return target


def read_note(rel):
    path = resolve_note(rel)
    if path is None:
        return None
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return None


def resolve_asset(rel):
    parts = _parts(rel)
    if not parts or Path(parts[-1]).suffix.lower() not in IMAGE_SUFFIXES:
        return None
    base = (ROOT / "assets").resolve()
    target = base.joinpath(*parts).resolve()
    if not _inside(target, base) or not target.is_file():
        return None
    return target


# ── index ─────────────────────────────────────────────────────
def _walk():
    """Yield (relative posix path, path, stat) for every note file."""
    if not ROOT.is_dir():
        return
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = sorted(
            d for d in dirnames
            if not d.startswith(".") and d not in RESERVED)
        for name in sorted(filenames):
            if not name.endswith(".md") or name.startswith("."):
                continue
            path = Path(dirpath) / name
            try:
                st = path.stat()
            except OSError:
                continue
            yield path.relative_to(ROOT).as_posix(), path, st


def _signature():
    return tuple(sorted(
        (rel, st.st_mtime_ns, st.st_size) for rel, _, st in _walk()))


def _new_dir(name, path):
    return {"name": name, "path": path, "dirs": [], "count": 0}


def build_index():
    signature = _signature()
    if _cache["signature"] == signature and _cache["index"] is not None:
        return _cache["index"]

    dirs = {"": _new_dir("", "")}
    files = []
    tag_counts = {}

    def ensure_dir(path):
        if path in dirs:
            return dirs[path]
        parent_path, _, name = path.rpartition("/")
        parent = ensure_dir(parent_path)
        node = _new_dir(name, path)
        parent["dirs"].append(name)
        dirs[path] = node
        return node

    for rel, path, st in _walk():
        dir_path = rel.rpartition("/")[0]
        node = ensure_dir(dir_path)
        node["count"] += 1
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        meta, body = parse_front_matter(text)
        stem = path.stem.replace("-", " ").title()
        title = title_of(body, stem)
        content = body_without_title(body)
        tags = _tags(meta)
        for tag in tags:
            tag_counts[tag] = tag_counts.get(tag, 0) + 1
        text_plain = plain_text(content)
        files.append({
            "path": rel,
            "dir": dir_path,
            "name": path.name,
            "slug": path.stem,
            "title": title,
            "tags": tags,
            "keywords": _keywords(meta),
            "order": _order(meta),
            "group": str(meta.get("group", "")),
            "summary": str(meta.get("summary", "")),
            "words": len(WORD_RE.findall(text_plain.lower())),
            "headings": headings_of(content),
            "text": text_plain,
            "mtime": int(st.st_mtime),
        })

    # Recursive counts, parent first then children (stable roll-up).
    for path in sorted(dirs, key=lambda p: p.count("/"), reverse=True):
        if path:
            dirs[path.rpartition("/")[0]]["count"] += dirs[path]["count"]
    for node in dirs.values():
        node["dirs"].sort()

    files.sort(key=lambda f: (f["dir"], f["order"], f["title"].lower()))
    index = {
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "root": "notes",
        "count": len(files),
        "tags": dict(sorted(tag_counts.items())),
        "dirs": dict(sorted(dirs.items())),
        "files": files,
    }
    _cache["signature"] = signature
    _cache["index"] = index
    return index


# ── policy model ──────────────────────────────────────────────
GROUP_LABELS = {
    "constitution": "The Constitution",
    "domain": "Domain Policy",
}


def policy_files(index=None):
    """The ordered policy chapters (the ``policy`` corpus tag), in reading order."""
    index = index or build_index()
    notes = [f for f in index["files"] if "policy" in f["tags"]]
    return sorted(notes, key=lambda f: (f["order"], f["title"].lower()))


def group_of(note):
    """Editorial group for a policy note, with an order fallback."""
    group = note.get("group")
    if group in GROUP_LABELS:
        return group
    return "constitution" if note["order"] <= 3 else "domain"


def group_label(group):
    return GROUP_LABELS.get(group, "Policy")


def find_policy(slug, index=None):
    for note in policy_files(index):
        if note["slug"] == slug:
            return note
    return None


def search_terms(query):
    """The free-text terms in a query (``@tag`` filters are not marked)."""
    terms = [t for t in re.split(r"\s+", str(query or "").strip().lower()) if t]
    return [t for t in terms if not t.startswith("@")]


def _snippet(text, word, radius=64):
    flat = re.sub(r"\s+", " ", str(text or "")).strip()
    at = flat.lower().find(word)
    if at < 0:
        return ""
    start = max(0, at - radius)
    if start:
        space = flat.find(" ", start)
        if space != -1 and space < at:
            start = space + 1
    end = min(len(flat), at + len(word) + radius)
    if end < len(flat):
        space = flat.rfind(" ", at + len(word), end)
        if space != -1:
            end = space
    piece = flat[start:end].strip()
    if start:
        piece = "… " + piece
    if end < len(flat):
        piece += " …"
    return piece


def search_policies(query, index=None):
    """Search the policy files: title, summary, tags, keywords, and body.

    All free-text terms must occur somewhere; ``@tag`` terms filter the tag
    facet. Results are ranked by where the match landed and then by the
    corpus reading order. Returns ``[(note, match_snippet), …]``.
    """
    raw = str(query or "").strip().lower()
    if not raw:
        return [(note, "") for note in policy_files(index)]

    terms = [t for t in re.split(r"\s+", raw) if t]
    tags = [t[1:] for t in terms if t.startswith("@") and len(t) > 1]
    words = [t for t in terms if not t.startswith("@")]

    hits = []
    for note in policy_files(index):
        tag_text = " ".join(note["tags"]).lower()
        haystack = " ".join([
            note["title"],
            note["summary"],
            tag_text,
            " ".join(note["keywords"]),
            note["text"],
        ]).lower()
        if tags and not all(tag in tag_text for tag in tags):
            continue
        if words and not all(word in haystack for word in words):
            continue

        score = 0
        match = note["summary"]
        body = note["text"].lower()
        for word in words:
            if word in note["title"].lower():
                score += 10
            if word in note["summary"].lower():
                score += 4
            if word in tag_text:
                score += 6
            if any(word in keyword.lower() for keyword in note["keywords"]):
                score += 3
            if word in body:
                score += 1
                if match == note["summary"]:
                    match = _snippet(note["text"], word) or match
        hits.append((score, note["order"], note["title"].lower(), note, match))

    hits.sort(key=lambda hit: (-hit[0], hit[1], hit[2]))
    return [(hit[3], hit[4]) for hit in hits]
