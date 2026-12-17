#!/usr/bin/env python3
"""Stamp every /ui/ css+js reference with a content-hash ?v=<md5[:8]>.

The /ui/ route serves matching versions as immutable; anything else is
no-cache. Run after editing any file under app/support/ui/:

    python3 app/support/tools/version_assets.py

`ui_audit.py --lint` fails if any page carries a stale stamp.
"""
import hashlib
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
UI = ROOT / "app" / "support" / "ui"
REF = re.compile(r"/(ui/(?:css|js)/[A-Za-z0-9_./-]+\.(?:css|js))(?:\?v=[^\"'<>\s]*)?")


def digest(rel):
    p = UI / rel[len("ui/"):]
    if not p.is_file():
        return None
    return hashlib.md5(p.read_bytes()).hexdigest()[:8]


def main():
    changed = 0
    pages = sorted(list(ROOT.glob("app/**/*.html")) +
                   list(ROOT.glob("projects/*/public/**/*.html")))
    for html in pages:
        if "vendor" in html.parts:
            continue
        text = html.read_text(encoding="utf-8")
        out = REF.sub(lambda m: f"/{m.group(1)}?v={digest(m.group(1))}" if digest(m.group(1)) else m.group(0), text)
        if out != text:
            html.write_text(out, encoding="utf-8")
            changed += 1
    print(f"versioned {changed} html file(s)")


if __name__ == "__main__":
    main()
