#!/usr/bin/env python3
"""Convert the AGS policy corpus from standalone HTML to tagged markdown.

One-off conversion, kept so the transformation stays auditable and
re-runnable. It reads ``app/module/ags/policies/<slug>.html``, lifts the
``pp-*`` meta tags into front matter, converts the ``article.policy-body``
block structure to markdown, rewrites the intra-policy links to the notes
navigator, and verifies that the converted note carries the same words as
the source page. Existing targets are never overwritten without ``--force``.

Usage:

    python3 app/support/tools/ags_policies_to_md.py            # convert
    python3 app/support/tools/ags_policies_to_md.py --check    # verify only
    python3 app/support/tools/ags_policies_to_md.py --force    # overwrite
"""
import argparse
import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
POLICY_DIR = ROOT / "app" / "module" / "ags" / "policies"
NOTES_DIR = ROOT / "app" / "module" / "ags" / "notes"
OUT_DIR = NOTES_DIR / "policy"

# slug -> (facet tag, order). The corpus tag `policy` is prepended.
CORPUS = {
    "charter": ("identity", 0),
    "principles": ("method", 1),
    "values": ("identity", 2),
    "commitments": ("obligations", 3),
    "health": ("health", 4),
    "learning": ("learning", 5),
    "conduct": ("conduct", 6),
}

ARTICLE_RE = re.compile(
    r'<article class="policy-body">(.*?)</article>', re.DOTALL)
META_RE = re.compile(
    r'<meta name="pp-(title|summary|domain|tags)" content="([^"]*)"')
BLOCK_RE = re.compile(
    r'<(h[1-6]|p|ul|ol)\b([^>]*)>(.*?)</\1>', re.DOTALL)
LI_RE = re.compile(r"<li>(.*?)</li>", re.DOTALL)
A_RE = re.compile(r'<a\s+href="([^"]+)"[^>]*>(.*?)</a>', re.DOTALL)
STRONG_RE = re.compile(r"<strong>(.*?)</strong>", re.DOTALL)
EM_RE = re.compile(r"<em>(.*?)</em>", re.DOTALL)
TAG_RE = re.compile(r"<[^>]+>")
SPACE_RE = re.compile(r"\s+")
BLANK_RE = re.compile(r"\n{3,}")
WORD_RE = re.compile(r"[a-z0-9]+")


def strip_inline(text):
    text = TAG_RE.sub("", text)
    text = html.unescape(text)
    return SPACE_RE.sub(" ", text).strip()


def rewrite_href(href):
    m = re.match(r"^/ags/policies/([a-z0-9-]+)\.html$", href)
    if m and m.group(1) in CORPUS:
        return f"/ags/notes/?p=policy/{m.group(1)}.md"
    return href


def inline(text):
    """Convert the restricted inline markup used by the policy pages."""
    text = A_RE.sub(
        lambda m: f"[{inline(m.group(2))}]({rewrite_href(m.group(1))})", text)
    text = STRONG_RE.sub(lambda m: f"**{inline(m.group(1))}**", text)
    text = EM_RE.sub(lambda m: f"*{inline(m.group(1))}*", text)
    text = TAG_RE.sub("", text)
    text = html.unescape(text)
    return SPACE_RE.sub(" ", text).strip()


def convert_body(article):
    lines = []
    for tag, attrs, inner in BLOCK_RE.findall(article):
        if tag.startswith("h"):
            level = int(tag[1])
            lines.append("#" * level + " " + inline(inner))
            lines.append("")
        elif tag == "p":
            body = inline(inner)
            if not body:
                continue
            if "lede" in attrs:
                lines.append("> " + body)
            else:
                lines.append(body)
            lines.append("")
        else:  # ul / ol
            items = [inline(li) for li in LI_RE.findall(inner)]
            for i, item in enumerate(items, 1):
                marker = f"{i}." if tag == "ol" else "-"
                lines.append(f"{marker} {item}")
            lines.append("")
    return BLANK_RE.sub("\n\n", "\n".join(lines)).strip() + "\n"


def parse_source(path):
    raw = path.read_text(encoding="utf-8")
    meta = {k: html.unescape(v).strip() for k, v in META_RE.findall(raw)}
    article = ARTICLE_RE.search(raw)
    if not article:
        raise SystemExit(f"{path}: no article.policy-body")
    return raw, meta, article.group(1)


def front_matter(meta, facet, order):
    tags = ["policy", facet]
    if order == 0:
        tags.append("apex")
    keywords = [k.strip() for k in meta.get("tags", "").split(",") if k.strip()]
    summary = meta.get("summary", "").strip()
    out = ["---", "tags: [" + ", ".join(tags) + "]"]
    if summary:
        out.append("summary: " + summary)
    out.append(f"order: {order}")
    if keywords:
        out.append("keywords: [" + ", ".join(keywords) + "]")
    out.append("---")
    out.append("")
    return "\n".join(out)


def source_words(raw):
    article = ARTICLE_RE.search(raw).group(1)
    return WORD_RE.findall(strip_inline(article).lower())


def markdown_words(md):
    text = md.split("---", 2)[2] if md.startswith("---") else md
    text = text.strip()
    # The source article excludes the page <h1>; the generated note carries
    # it as the title line, so drop it before comparing word streams.
    text = re.sub(r"^#\s+.*$", "", text, count=1, flags=re.MULTILINE)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"^\d+\.\s", "", text, flags=re.MULTILINE)
    text = re.sub(r"[#>*_`\-]", " ", text)
    return WORD_RE.findall(text.lower())


def build(slug):
    facet, order = CORPUS[slug]
    path = POLICY_DIR / f"{slug}.html"
    raw, meta, article = parse_source(path)
    body = convert_body(article)
    title = meta.get("title") or slug.replace("-", " ").title()
    md = front_matter(meta, facet, order) + f"# {title}\n\n" + body
    return raw, md


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true",
                    help="verify existing notes against the HTML sources")
    ap.add_argument("--force", action="store_true",
                    help="overwrite existing notes")
    args = ap.parse_args(argv)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    failed = False
    for slug in CORPUS:
        raw, md = build(slug)
        target = OUT_DIR / f"{slug}.md"
        want = source_words(raw)
        got = markdown_words(md)
        if want != got:
            failed = True
            print(f"  ✗ {target.relative_to(ROOT)}: word stream differs")
            for i, (a, b) in enumerate(zip(want, got)):
                if a != b:
                    print(f"      first difference at word {i}: {a!r} != {b!r}")
                    break
            else:
                print(f"      length {len(want)} vs {len(got)}")
            continue
        if args.check:
            if not target.exists():
                failed = True
                print(f"  ✗ {target.relative_to(ROOT)}: missing")
            elif target.read_text(encoding="utf-8") != md:
                failed = True
                print(f"  ✗ {target.relative_to(ROOT)}: stale")
            else:
                print(f"  ✓ {target.relative_to(ROOT)}")
            continue
        if target.exists() and not args.force:
            failed = True
            print(f"  ✗ {target.relative_to(ROOT)}: exists (use --force)")
            continue
        target.write_text(md, encoding="utf-8")
        print(f"  ✓ {target.relative_to(ROOT)} ({len(got)} words)")

    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
