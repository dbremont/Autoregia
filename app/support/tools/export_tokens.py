#!/usr/bin/env python3
"""Export app/support/ui/css/tokens.css to W3C-style design-token JSON.

    python3 app/support/tools/export_tokens.py          # write spec/ui.tokens.json
    python3 app/support/tools/export_tokens.py --check  # fail if stale
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "app/support/ui/css/tokens.css"
OUT = ROOT / "spec/ui.tokens.json"


def _type(name, value):
    """Infer a DTCG token $type from the token name/value."""
    if name.startswith("--ease-"):
        return "cubicBezier"
    if name.startswith("--transition-"):
        return "transition"
    if name.startswith("--shadow-") or name == "--ring-focus":
        return "shadow"
    if name.startswith("--z-"):
        return "number"
    if name in ("--font-display", "--font-body", "--font-mono"):
        return "fontFamily"
    if name.startswith(("--ink", "--paper", "--color", "--oxford", "--gold",
                        "--rule-gold", "--status", "--priority", "--class",
                        "--scrim", "--plum", "--chart")):
        return "color"
    if name.startswith(("--leading", "--tracking")):
        return "number"
    if value == "0":
        return "number"
    return "dimension"


def build():
    text = SRC.read_text(encoding="utf-8")
    # root block only (the first :root { ... })
    start = text.index(":root")
    body = text[start:text.index("\n}", start)]
    tokens = {}
    for name, value in re.findall(r"(--[a-z0-9-]+)\s*:\s*([^;]+);", body):
        value = " ".join(value.split())
        tokens[name] = {"$value": value, "$type": _type(name, value)}
    return {
        "$description": "Autoregia design tokens — generated from app/support/ui/css/tokens.css by export_tokens.py; do not edit by hand.",
        "tokens": tokens,
    }


def main():
    data = build()
    text = json.dumps(data, indent=2) + "\n"
    if "--check" in sys.argv:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
            print("spec/ui.tokens.json is stale — run export_tokens.py")
            sys.exit(1)
        print(f"tokens export current ({len(data['tokens'])} tokens)")
        return
    OUT.write_text(text, encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)} ({len(data['tokens'])} tokens)")


if __name__ == "__main__":
    main()
