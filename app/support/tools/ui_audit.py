#!/usr/bin/env python3
"""UI audit harness — screenshots, overflow/console checks, static lint.

Drives a locally running Autoregia server with headless Chromium over the
DevTools protocol (websocket-client) and reports, per surface and viewport:

  * horizontal overflow   (documentElement.scrollWidth > window.innerWidth)
  * JS errors / unhandled rejections / failed fetch() calls
  * optionally a screenshot

Plus a static lint pass over the shared UI layer and module css:

  * sanctioned contrast pairs from spec/ui.policy.json
  * raw hex colours and raw px font-sizes outside the token files
  * gold used as body text (must be --gold-ink)
  * duplicate shell css files (Phase-1 debt inventory)

Usage:
    python3 app/support/tools/ui_audit.py --check --lint
    python3 app/support/tools/ui_audit.py --check --views --capture build/ui-audit
    python3 app/support/tools/ui_audit.py --check --views --only wos#self-monitoring
    python3 app/support/tools/ui_audit.py --lint

Requires the server (default http://127.0.0.1:8081) and Chromium. Missing
Chromium skips the browser pass with a clear message; the lint still runs.
"""
import argparse
import base64
import contextlib
import io
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_URL = os.environ.get("AUTOREGIA_AUDIT_URL", "http://127.0.0.1:8081")
DEFAULT_WIDTHS = "1440,1280,1024,768,390,320"
VIEWPORT_H = 900

SURFACES = [
    ("root", "/"),
    ("about", "/about.html"),
    ("docs", "/docs.html"),
    ("settings", "/settings.html"),
    ("ate", "/ate/"),
    ("mad", "/mad/"),
    ("pkts", "/pkts/"),
    ("pwts", "/pwts/"),
    ("wos", "/wos/"),
    ("gis", "/gis/"),
    ("aoos", "/aoos/"),
    ("loop", "/loop/"),
    ("acsms", "/acsms/"),
    ("gss", "/ate/tool/gss/"),
    ("gds", "/ate/tool/gds/"),
    ("pks", "/pks/"),
    ("ags", "/ags/"),
    ("gwob", "/gwob/"),
    ("ctes", "/ate/tool/ctes/"),
    ("gcal", "/ate/tool/gcal/"),
    ("sarl", "/ate/tool/sarl/"),
    ("sopcs", "/ate/tool/sopcs/"),
    ("acms", "/ate/tool/acms/"),
    ("css", "/ate/tool/css/"),
    ("styleguide", "/ui/styleguide.html"),
    ("market-research", "/ate/tool/market-research/"),
    ("market-research-toolbox", "/ate/tool/market-research/tool/index.html"),
    ("market-research-research", "/ate/tool/market-research/research/index.html"),
    ("market-research-systems", "/ate/tool/market-research/systems/index.html"),
    ("market-research-wprs", "/ate/tool/market-research/systems/world-possibility/index.html"),
    ("market-research-observability", "/ate/tool/market-research/systems/observability/index.html"),
    ("market-research-datasets", "/ate/tool/market-research/datasets/index.html"),
    ("market-research-security-space", "/ate/tool/market-research/datasets/security-space/index.html"),
    ("market-research-ftb", "/ate/tool/market-research/tool/foundational-technical-toolbox/index.html"),
    ("market-research-economics", "/ate/tool/market-research/tool/economics/index.html"),
    ("market-research-ta-toolbox", "/ate/tool/market-research/tool/technical-analysis-toolbox/index.html"),
    ("market-research-firm", "/ate/tool/market-research/research/firm/index.html"),
    ("market-research-firm-method", "/ate/tool/market-research/research/firm/methodology.html"),
    ("market-research-firm-analysis", "/ate/tool/market-research/research/firm/analyses/tesla.html"),
    ("market-research-ontographia", "/ate/tool/market-research/research/ontographia/index.html"),
    ("market-research-references", "/ate/tool/market-research/references/index.html"),
    ("market-research-docs", "/ate/tool/market-research/main/docs/index.html"),
    ("market-research-literature", "/ate/tool/market-research/tool/foundational-technical-toolbox/asset-pricing/literature.html"),
    ("market-research-spectral", "/ate/tool/market-research/tool/spectral/src/fourier.html"),
    ("market-research-smoothing", "/ate/tool/market-research/tool/smoothing-toolbox/src/sma.html"),
    ("market-research-filing", "/ate/tool/market-research/datasets/sec/10-k.html"),
    ("market-research-pattern-hs", "/ate/tool/market-research/tool/technical-analysis-toolbox/patterns/head-shoulders/index.html"),
    ("market-research-pattern-harmonic", "/ate/tool/market-research/tool/technical-analysis-toolbox/patterns/gartley-pattern/index.html"),
    ("market-research-pattern-gap", "/ate/tool/market-research/tool/technical-analysis-toolbox/patterns/gap-patterns/index.html"),
    ("market-research-simulation", "/ate/tool/market-research/tool/portfolio/market-simulation/index.html"),
    ("market-research-terminology", "/ate/tool/market-research/main/terminology/index.html"),
    ("market-research-qa", "/ate/tool/market-research/main/qa/index.html"),
]


def _available_surfaces():
    """SURFACES minus external-project pages whose submodule is absent.

    projects/fin-research is private and intentionally not checked out in
    CI/deploy, so its market-research surfaces are skipped there.
    """
    site = ROOT / "projects" / "fin-research" / "public" / "index.html"
    if site.is_file():
        return SURFACES
    return [(sid, path) for sid, path in SURFACES
            if not sid.startswith("market-research")]


# Hash views inside a SPA surface. SURFACES only measures the page the server
# sends; the tool never touched location.hash, so per-view audits (e.g.
# #self-monitoring) were impossible. `--views` drives these instead: the
# fragment is navigated to directly and the render is awaited by selector.
# (id, path-with-fragment, wait-for selector)
VIEWS = [
    ("ags#contents", "/ags/", ".note-card"),
    ("ags#search", "/ags/?q=health", ".note-card"),
    ("ags#charter", "/ags/policy/charter", ".policy-body h2"),
    ("ags#commitments", "/ags/policy/commitments", ".policy-body h2"),
    ("ags#conduct", "/ags/policy/conduct", ".policy-body h2"),
    ("ags#health", "/ags/policy/health", ".policy-body h2"),
    ("ags#learning", "/ags/policy/learning", ".policy-body h2"),
    ("ags#principles", "/ags/policy/principles", ".policy-body h2"),
    ("ags#values", "/ags/policy/values", ".policy-body h2"),
    ("wos#self-monitoring", "/wos/#self-monitoring", "#smStats"),
    ("wos#sources", "/wos/#sources", ".src-table, #sourcesTable"),
    ("wos#source-detail", "/wos/#sources/arxiv-cat-cs-ai", ".src-detail-page .ov-masthead h1"),
    ("css", "/ate/tool/css/", "#cssStats"),
    ("css#schedule", "/ate/tool/css/#schedule", "#cssSchedules"),
    ("css#schedule-detail", "/ate/tool/css/#schedule/wos-poll-gen", "#cssDetail"),
    ("css#documentation", "/ate/tool/css/#documentation", ".css-doc"),
    ("ctes#dashboard", "/ate/tool/ctes/#dashboard", '#appContent[data-ui-state="ready"]'),
    ("ctes#handlers", "/ate/tool/ctes/#handlers", "#handlerTableHost"),
    ("ctes#handler-detail", "/ate/tool/ctes/#handlers/wos-semantic", "#dHistory"),
    ("ctes#self-monitoring", "/ate/tool/ctes/#self-monitoring", "#smStats"),
    ("ctes#settings", "/ate/tool/ctes/#settings", "#setForm"),
    ("ctes#documentation", "/ate/tool/ctes/#documentation", ".doc-page"),
    ("ctes#about", "/ate/tool/ctes/#about", ".doc-page"),
    ("ctes#queue", "/ate/tool/ctes/#queue", "#qNow"),
    ("ctes#queue-journal", "/ate/tool/ctes/#queue/latest", "#qJournal"),
    ("wos#settings", "/wos/#settings", "#setInstances .set-inst"),
    ("gss#settings", "/ate/tool/gss/#settings", "#settingsView:not([hidden])"),
    ("wos#dashboard", "/wos/#dashboard", '#appContent[data-ui-state="ready"]'),
    ("wos#rep-trends", "/wos/#representation/trends", "#trendStats .ov-stat"),
    ("wos#rep-emerging", "/wos/#representation/emerging", "#emergingStats .ov-stat"),
    ("wos#rep-evolution", "/wos/#representation/evolution", "#evoStats .ov-stat"),
    ("wos#rep-clusters", "/wos/#representation/clusters", "#clStats .ov-stat"),
    ("wos#rep-composition", "/wos/#representation/composition", "#compStats .ov-stat"),
    ("wos#rep-summary", "/wos/#representation/summary", "#sumStats .ov-stat"),
    ("wos#rep-wordcloud", "/wos/#representation/wordcloud", "#wcStats .ov-stat"),
    ("wos#rep-semantic", "/wos/#representation/semantic", "#semMap"),
    ("wos#observation", "/wos/#observation", ".obs-list, .empty-state"),
    ("wos#documentation", "/wos/#documentation", ".doc-section h2"),
    ("wos#about", "/wos/#about", ".doc-section h2"),
    ("aoos#problems", "/aoos/#problems", "#problemList .empty-state, .prob-card"),
    ("aoos#about", "/aoos/#about", ".doc-section h2"),
    ("aoos#representation", "/aoos/#representation", "#representationBody"),
    ("aoos#representation-sessions", "/aoos/#sessions", "#sessionList"),
    ("acms#cluster", "/ate/tool/acms/#cluster", "#acmsNow .acms-now"),
    ("acms#node", "/ate/tool/acms/#nodes/node-autoregia", "#acmsDetail .acms-panel"),
    ("acms#resources", "/ate/tool/acms/#resources", "#acmsDisks .acms-panel"),
    ("acms#targets", "/ate/tool/acms/#targets", "#acmsTargetList"),
    ("acms#target-detail", "/ate/tool/acms/#targets/t-api", "#acmsDetail .acms-panel"),
    ("acms#incidents", "/ate/tool/acms/#incidents", "#acmsIncidents .acms-panel"),
    ("acms#audit", "/ate/tool/acms/#audit", "#acmsAudit .acms-panel"),
    ("acms#documentation", "/ate/tool/acms/#documentation", ".acms-doc"),
]

# ── static lint ────────────────────────────────────────────────────────────

POLICY_PATH = ROOT / "spec/ui.policy.json"


def _policy():
    return json.loads(POLICY_PATH.read_text(encoding="utf-8"))


def _tokens():
    text = (ROOT / "app/support/ui/css/tokens.css").read_text(encoding="utf-8")
    raw = dict(re.findall(r"(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;", text))
    alias = dict(re.findall(r"(--[\w-]+)\s*:\s*var\((--[\w-]+)\)\s*;", text))

    def resolve(name, depth=0):
        if name in raw:
            return raw[name]
        if name in alias and depth < 8:
            return resolve(alias[name], depth + 1)
        return None

    return {k: resolve(k) for k in set(raw) | set(alias)}


def _lum(h):
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))
    f = lambda c: c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)


def _ratio(a, b):
    la, lb = sorted((_lum(a), _lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def _html_files():
    """First-party pages, including converted external projects."""
    return sorted(list(ROOT.glob("app/**/*.html")) +
                  list(ROOT.glob("projects/*/public/**/*.html")))


def _source_files():
    css = sorted(ROOT.glob("app/**/static/css/*.css"))
    css += sorted(ROOT.glob("app/support/ui/css/*.css"))
    css += sorted(ROOT.glob("projects/*/public/**/*.css"))
    html = _html_files()
    js = sorted(list(ROOT.glob("app/**/*.js")) +
                list(ROOT.glob("projects/*/public/**/*.js")))
    return css, html, js


def _skipped(p, skip_names=()):
    if p.name in skip_names or "vendor" in p.parts or "training" in p.parts:
        return True
    if "naturgnosis" in str(p):
        return True
    return False


# relative em is allowed only inside rendered prose; everything else is a token.
PROSE_SELECTORS = ("code", ".scratch-doc", ".policy-body", ".doc-", ".note-",
                   ".katex", "blockquote", "markdown", ".prose", ".md-")


def lint():
    problems = []
    policy = _policy()
    tok = _tokens()

    print("\n── contrast (spec/ui.policy.json) ─────────────────────────")
    pairs = policy["contrast"]["pairs"]
    for pr in pairs:
        fg, bg, minimum, label = pr["fg"], pr["bg"], pr["min"], pr["label"]
        if not tok.get(fg) or not tok.get(bg):
            problems.append(f"missing token {fg} or {bg}")
            print(f"  ? {label:34s} {fg} / {bg} unresolved")
            continue
        ratio = _ratio(tok[fg], tok[bg])
        ok = ratio >= minimum
        if not ok:
            problems.append(f"contrast {label}: {ratio:.2f} < {minimum}")
            print(f"  FAIL {label:30s} {ratio:5.2f}:1  ({fg} on {bg})")
    print(f"  {len(pairs)} sanctioned pairs checked "
          f"({sum(1 for pr in pairs if pr['min'] >= 4.5)} text, "
          f"{sum(1 for pr in pairs if pr['min'] < 4.5)} non-text)")

    css_files, html_files, js_files = _source_files()
    gold_text, raw_font = [], []
    hex_counts = {}
    for p in css_files + html_files:
        if _skipped(p, {"tokens.css", "fonts.css"}):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"(?<![-\w])color:\s*var\(--gold[,)]", text):
            gold_text.append(f"{p.relative_to(ROOT)}")
        for fm in re.finditer(r"font-size:\s*([\d.]+)(px|em|rem)", text):
            ob = text.rfind("{", 0, fm.start())
            cb = text.rfind("}", 0, fm.start())
            if ob < cb:
                continue  # inline style / non-rule context
            ss = text.rfind("}", 0, ob)
            sel = text[ss + 1:ob][-400:]
            val, unit = fm.group(1), fm.group(2)
            if unit == "em" and any(k in sel for k in PROSE_SELECTORS):
                continue
            line = text[:fm.start()].count("\n") + 1
            raw_font.append(f"{p.relative_to(ROOT)}:{line} ({val}{unit})")
    for p in html_files:
        if _skipped(p):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        n = len(re.findall(r"#[0-9a-fA-F]{6}\b", text))
        if n:
            hex_counts[str(p.relative_to(ROOT))] = n

    print("\n── type / colour discipline ───────────────────────────────")
    if gold_text:
        problems.append(f"gold used as text in {len(gold_text)} place(s)")
        print(f"  FAIL gold as text: {len(gold_text)} — use --gold-ink")
    else:
        print("  ok   no gold-as-text declarations")
    if raw_font:
        problems.append(f"{len(raw_font)} raw font-size(s)")
        print(f"  FAIL raw font-size: {len(raw_font)}")
        for item in raw_font[:10]:
            print("       ", item)
    else:
        print("  ok   every font-size is a token or prose-relative em")

    # Readable text may not use the decorative warning tone or the muted
    # ink-5 step. Borders, icons, dots, rules and disabled controls keep the
    # primitive colour where WCAG asks for 3:1, not 4.5:1.
    muted_text = []
    decorative = ("icon", "chev", "dot", "glyph", "pulse", "swatch", "rule",
                  "border", "disabled", "aria-disabled", "t-warn")
    for p in css_files:
        if _skipped(p, {"tokens.css", "fonts.css"}):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"(?<!-)\bcolor:\s*var\(--(color-warning|ink-5)\)", text):
            ob = text.rfind("{", 0, m.start())
            cb = text.rfind("}", 0, m.start())
            if ob < cb:
                continue
            ss = text.rfind("}", 0, ob)
            sel = text[ss + 1:ob][-400:]
            if any(k in sel for k in decorative):
                continue
            line = text[:m.start()].count("\n") + 1
            muted_text.append(f"{p.relative_to(ROOT)}:{line} ({m.group(1)})")
    if muted_text:
        problems.append(f"{len(muted_text)} readable text colour(s) below AA")
        print(f"  FAIL readable warning/ink-5 text: {len(muted_text)}")
        for item in muted_text[:10]:
            print("       ", item)
    else:
        print("  ok   readable text uses AA-safe warning/ink steps")

    # ── typography discipline ────────────────────────────────────
    typography = []
    for p in css_files + html_files:
        if _skipped(p, {"tokens.css", "fonts.css"}):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"font-weight:\s*700\b", text):
            line = text[:m.start()].count("\n") + 1
            typography.append(f"{p.relative_to(ROOT)}:{line} (weight 700)")
        for m in re.finditer(r"letter-spacing:\s*([^;}{]+)", text):
            val = m.group(1).strip()
            if val in {"0", "1px"} or val.startswith("var(--tracking-"):
                continue
            line = text[:m.start()].count("\n") + 1
            typography.append(f"{p.relative_to(ROOT)}:{line} (tracking {val})")
        for m in re.finditer(r"line-height:\s*([0-9]*\.?[0-9]+)(?=\s*[;}])", text):
            val = float(m.group(1))
            if val in {0.0, 1.0}:
                continue
            line = text[:m.start()].count("\n") + 1
            typography.append(f"{p.relative_to(ROOT)}:{line} (leading {m.group(1)})")
        for m in re.finditer(r"font-family:\s*([^;}{]+)", text):
            val = m.group(1).strip()
            if val.startswith("var(") or val in {"inherit", "initial", "unset"}:
                continue
            line = text[:m.start()].count("\n") + 1
            typography.append(f"{p.relative_to(ROOT)}:{line} (family {val})")
    local_fonts = [str(p.relative_to(ROOT)) for p in ROOT.glob("app/module/**/static/fonts/*")
                   if p.is_file()]
    if local_fonts:
        typography.append(f"{len(local_fonts)} per-module font file(s)")
    print("\n── typography (folklore-free type system) ───────────────────")
    if typography:
        problems.append(f"{len(typography)} typography violation(s)")
        print(f"  FAIL typography: {len(typography)}")
        for item in typography[:10]:
            print("       ", item)
    else:
        print("  ok   three-family token system, weight/tracking/leading discipline")

    # ── icon sizes (ratchet) ─────────────────────────────────────
    icon_sizes = set(policy["icons"]["sizes"])
    off_icons = []
    for p in html_files + js_files:
        if _skipped(p):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r'<[a-z0-9-]+-icon\b[^>]*\bsize="(\d+)"', text):
            if int(m.group(1)) not in icon_sizes:
                off_icons.append(f"{p.relative_to(ROOT)}:{m.group(1)}")
        for m in re.finditer(r"\bicon\([^()\n]*?,\s*(\d+)\s*[,)]", text):
            if int(m.group(1)) not in icon_sizes:
                off_icons.append(f"{p.relative_to(ROOT)}:icon({m.group(1)})")
    print("\n── icon sizes (ui.spec §6: " + "/".join(str(x) for x in sorted(icon_sizes)) + ") ──")
    baseline = policy["icons"].get("debt_baseline", 0)
    print(f"  off-grid: {len(off_icons)} (baseline {baseline})")
    if len(off_icons) > baseline:
        problems.append(f"off-grid icon sizes grew: {len(off_icons)} > {baseline}")

    # ── breakpoints (ratchet) ────────────────────────────────────
    closed = set(policy["breakpoints"]["closed"])
    allowed = closed | {b + 1 for b in closed}
    off_bp = []
    for p in css_files + html_files:
        if _skipped(p, {"tokens.css", "fonts.css"}):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"@media[^{]*\((?:max|min)-width:\s*([\d.]+)(px|em|rem)", text):
            val, unit = float(m.group(1)), m.group(2)
            if unit != "px" or not val.is_integer() or int(val) not in allowed:
                off_bp.append(f"{p.relative_to(ROOT)}:{m.group(1)}{unit}")
        for m in re.finditer(r"matchMedia\(['\"]\((?:max|min)-width:\s*([\d.]+)(px|em|rem)", text):
            val, unit = float(m.group(1)), m.group(2)
            if unit != "px" or not val.is_integer() or int(val) not in allowed:
                off_bp.append(f"{p.relative_to(ROOT)}:js:{m.group(1)}{unit}")
    print("\n── breakpoints (ui.spec §5.3) ──────────────────────────────")
    bbaseline = policy["breakpoints"].get("debt_baseline", 0)
    print(f"  off-list media widths: {len(off_bp)} (baseline {bbaseline})")
    if len(off_bp) > bbaseline:
        problems.append(f"off-list breakpoints grew: {len(off_bp)} > {bbaseline}")

    # ── policy checks (P-03, P-06, P-10, P-12, P-15, P-17) ───────
    print("\n── policy checks ──────────────────────────────────────────")
    shared_dir = ROOT / "app/support/ui/css"

    # P-12 light-only: no prefers-color-scheme branch anywhere first-party
    pcs = [str(p.relative_to(ROOT)) for p in css_files + html_files + js_files
           if not _skipped(p, {"tokens.css", "fonts.css"})
           and "prefers-color-scheme" in p.read_text(encoding="utf-8", errors="ignore")]
    if pcs:
        problems.append(f"prefers-color-scheme found in {len(pcs)} file(s)")
        print(f"  FAIL prefers-color-scheme: {', '.join(pcs[:3])}")
    else:
        print("  ok   light-only (no prefers-color-scheme branch)")

    # P-12 color-scheme light on both shared layers
    scheme_ok = all(re.search(r"html\s*\{[^}]*color-scheme:\s*light", (shared_dir / f).read_text(encoding="utf-8"), re.S)
                    for f in ("base.css", "standalone.css"))
    if not scheme_ok:
        problems.append("color-scheme: light missing from base.css/standalone.css")
        print("  FAIL color-scheme: light missing from a shared layer")
    else:
        print("  ok   native controls stay light (color-scheme: light in both layers)")

    # P-03 every interactive control boundary uses --color-border-control
    border_bad = []
    for p in css_files:
        if _skipped(p, {"tokens.css", "fonts.css"}):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", text):
            sel, body = m.group(1), m.group(2)
            if not re.search(r"(?:\binput\b|\bselect\b|\btextarea\b|\bbutton\b|\.btn\b|chip\b)", sel, re.I):
                continue
            if re.search(r"border(?:-(?:top|right|bottom|left))?\s*:[^;]*var\(--color-border\)", body):
                line = text[:m.start()].count("\n") + 1
                border_bad.append(f"{p.relative_to(ROOT)}:{line}")
    if border_bad:
        problems.append(f"{len(border_bad)} control boundary rule(s) use --color-border")
        print(f"  FAIL control boundaries using --color-border: {len(border_bad)}")
        for item in border_bad[:5]:
            print("       ", item)
    else:
        print("  ok   every interactive control boundary uses --color-border-control")

    # P-25 reduced transparency guard in both layers
    trans_ok = all(
        "prefers-reduced-transparency" in (shared_dir / f).read_text(encoding="utf-8")
        and "backdrop-filter: none" in (shared_dir / f).read_text(encoding="utf-8")
        and "body::before" in (shared_dir / f).read_text(encoding="utf-8")
        for f in ("base.css", "standalone.css")
    )
    if not trans_ok:
        problems.append("prefers-reduced-transparency guard incomplete in base.css/standalone.css")
        print("  FAIL reduced-transparency guard missing or incomplete")
    else:
        print("  ok   reduced transparency disables grain and overlay blur in both layers")

    # P-26 coarse pointers: 44px targets, 44/44/48 controls, 16px inputs
    tokens_txt = (shared_dir / "tokens.css").read_text(encoding="utf-8")
    resp_txt = (shared_dir / "responsive.css").read_text(encoding="utf-8")
    coarse_tokens = bool(re.search(r"@media\s*\(pointer:\s*coarse\)\s*\{.*?--target-min:\s*44px", tokens_txt, re.S)) \
        and bool(re.search(r"@media\s*\(pointer:\s*coarse\)\s*\{.*?--control-h-md:\s*44px", tokens_txt, re.S))
    coarse_inputs = bool(re.search(r"@media\s*\(pointer:\s*coarse\)\s*\{.*?(?:input|select|textarea)[^{}]*\{[^{}]*font-size:\s*var\(--text-md\)", resp_txt, re.S))
    if not (coarse_tokens and coarse_inputs):
        problems.append("coarse-pointer target/input contract incomplete in shared layer")
        print("  FAIL coarse-pointer 44px target / 16px input contract incomplete")
    else:
        print("  ok   coarse pointers get 44px targets and 16px input text")

    # P-06 shared-layer spacing: no raw px margins/paddings
    raw_space = []
    for p in sorted(shared_dir.glob("*.css")):
        if p.name == "tokens.css":
            continue
        t = p.read_text(encoding="utf-8")
        for m in re.finditer(r"(margin|padding)(?:-(?:top|right|bottom|left))?:\s*([^;]*?)\b\d+px", t):
            raw_space.append(f"{p.name}: {m.group(0)}")
    if raw_space:
        problems.append(f"{len(raw_space)} raw px spacing value(s) in shared css")
        print(f"  FAIL raw px spacing in shared layer: {len(raw_space)}")
        for item in raw_space[:5]:
            print("       ", item)
    else:
        print("  ok   shared-layer spacing uses --space-* tokens")

    # P-03 control boundary
    comp = (shared_dir / "components.css").read_text(encoding="utf-8")
    ctrl_ok = bool(re.search(r'input\[type="text"\][^{]*\{[^}]*var\(--color-border-control\)', comp, re.S)) \
        and bool(re.search(r'\.btn-secondary\s*\{[^}]*var\(--color-border-control\)', comp, re.S))
    if not ctrl_ok:
        problems.append("control boundary does not use --color-border-control")
        print("  FAIL controls missing --color-border-control")
    else:
        print("  ok   controls draw their boundary with --color-border-control")

    # P-17 seven states present in the shared component catalog
    states = [":active", ":disabled", '[aria-busy="true"]', '[aria-pressed="true"]', ":hover", ":focus-visible"]
    missing_states = [x for x in states if x not in comp]
    if missing_states:
        problems.append(f"component states missing: {', '.join(missing_states)}")
        print("  FAIL component states missing:", ", ".join(missing_states))
    else:
        print("  ok   shared components declare hover/active/focus/disabled/busy/selected states")

    # P-11 motion guards present in both base and standalone
    motion_ok = all("prefers-reduced-motion" in (shared_dir / f).read_text(encoding="utf-8")
                    for f in ("base.css", "standalone.css"))
    if not motion_ok:
        problems.append("prefers-reduced-motion guard missing from base.css/standalone.css")
        print("  FAIL reduced-motion guard missing")
    else:
        print("  ok   reduced-motion guard present in both layers")

    # P-08 / icon tokens actually consumed by the layer
    ui_text = "\n".join(x.read_text(encoding="utf-8") for x in
                        list(shared_dir.glob("*.css")) + list(ROOT.glob("app/support/ui/js/*.js"))
                        if x.name != "tokens.css")
    unused = [t for t in ("--control-h-sm", "--control-h-md", "--control-h-lg", "--target-min", "--icon-lg")
              if f"var({t})" not in ui_text]
    if unused:
        problems.append(f"declared tokens never consumed: {', '.join(unused)}")
        print("  FAIL unused primitives:", ", ".join(unused))
    else:
        print("  ok   control, target and icon tokens are consumed by the shared layer")

    # P-10 focus: no :focus rule strips the outline without a replacement
    focus_bad = []
    for p in css_files + html_files:
        if _skipped(p, {"tokens.css", "fonts.css"}):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for chunk in text.split("}"):
            if "{" not in chunk:
                continue
            sel, body = chunk.rsplit("{", 1)
            sel = sel.strip()
            if ":focus" not in sel:
                continue
            if not re.search(r"outline:\s*(?:none|0)", body):
                continue
            if re.search(r"box-shadow|border|background", body):
                continue
            if any(k in sel for k in (".doc-section", ".sit-title", ".obs-modal", "tabindex")):
                continue
            focus_bad.append(f"{p.relative_to(ROOT)}: {sel[-50:]}")
    if focus_bad:
        problems.append(f"{len(focus_bad)} focus rule(s) remove the outline without replacement")
        print(f"  FAIL outline stripped without replacement: {len(focus_bad)}")
        for item in focus_bad[:5]:
            print("       ", item)
    else:
        print("  ok   no focus rule strips the outline without a replacement")

    # P-04 prose links: never style bare `p a` / `li a` globally (bleeds into nav lists)
    broad_link = []
    for p in css_files + html_files:
        if _skipped(p, {"tokens.css", "fonts.css"}):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for chunk in text.split("}"):
            if "{" not in chunk:
                continue
            sel, body = chunk.rsplit("{", 1)
            if "text-decoration" not in body:
                continue
            for part in sel.split(","):
                if re.match(r"^(p|li)\s*(>|\s)\s*a(\b|$|:|\[)", part.strip()):
                    broad_link.append(f"{p.relative_to(ROOT)}: {part.strip()[:60]}")
                    break
    if broad_link:
        problems.append(f"{len(broad_link)} bare p a / li a prose-link selector(s)")
        print(f"  FAIL bare p/li link selectors: {len(broad_link)}")
        for item in broad_link[:5]:
            print("       ", item)
    else:
        print("  ok   prose-link styles are scoped to prose containers (no bare p a / li a)")

    # chart text floor in JS (no fontSize < 10)
    tiny_chart = []
    for p in js_files:
        if _skipped(p):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"fontSize:\s*(\d+)", text):
            if int(m.group(1)) < 10:
                tiny_chart.append(f"{p.relative_to(ROOT)}:{m.group(1)}")
    if tiny_chart:
        problems.append(f"chart/JS fontSize below 10px: {len(tiny_chart)}")
        print(f"  FAIL JS fontSize < 10px: {len(tiny_chart)}")
    else:
        print("  ok   JS fontSize floor >= 10px")

    # toast live regions
    toast_bad = []
    for p in html_files:
        if _skipped(p):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        if 'id="toast"' in text and not ('role="status"' in text and 'aria-live' in text):
            toast_bad.append(str(p.relative_to(ROOT)))
    if toast_bad:
        problems.append(f"toast without live region: {', '.join(toast_bad)}")
        print(f"  FAIL toast live region missing: {', '.join(toast_bad)}")
    else:
        print("  ok   every #toast is a polite live region")

    # skip link and tabindex=-1 target on every page
    skip_bad = []
    for p in html_files:
        if _skipped(p):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        if 'class="skip-link"' not in text:
            skip_bad.append(str(p.relative_to(ROOT)))
            continue
        body = re.search(r"<body[^>]*>(.*)", text, re.S | re.I)
        if not body:
            skip_bad.append(f"{p.relative_to(ROOT)} (no body)")
            continue
        after = re.sub(r"<!--.*?-->|^\s+", "", body.group(1), flags=re.S)
        first = re.search(r"<(a|button|input|select|textarea)\b[^>]*>", after, re.I)
        if not first or "skip-link" not in first.group(0):
            skip_bad.append(f"{p.relative_to(ROOT)} (skip link not first)")
            continue
        link = re.search(r"<a\b[^>]*class=\"[^\"]*skip-link[^\"]*\"[^>]*>", text, re.I)
        href = re.search(r'href="#([^"]+)"', link.group(0)) if link else None
        if not href:
            skip_bad.append(f"{p.relative_to(ROOT)} (skip link target missing)")
            continue
        tid = re.escape(href.group(1))
        if not re.search(r'(?:\bid="' + tid + r'"[^>]*\btabindex="-1")|(?:\btabindex="-1"[^>]*\bid="' + tid + r'")', text):
            skip_bad.append(f"{p.relative_to(ROOT)} (target #{href.group(1)} not tabindex=-1)")
    if skip_bad:
        problems.append(f"skip link / target contract broken on {len(skip_bad)} page(s)")
        print(f"  FAIL skip link contract: {len(skip_bad)} page(s)")
        for item in skip_bad[:5]:
            print("       ", item)
    else:
        print("  ok   every page starts with a skip link to a tabindex=-1 target")

    # shared chrome, retired aliases, lazy third-party loads
    per_tool_palettes = [str(x.relative_to(ROOT)) for x in ROOT.glob("app/module/**/command-palette.css")
                         if "vendor" not in x.parts]
    for p in css_files:
        if "app/support/ui/" in str(p.relative_to(ROOT)) or _skipped(p, {"command-palette.css"}):
            continue
        if re.search(r"\.(?!cmd-)[a-z0-9-]*palette[a-z0-9-]*\s*[,{]", p.read_text(encoding="utf-8", errors="ignore")):
            per_tool_palettes.append(str(p.relative_to(ROOT)))
    if per_tool_palettes:
        problems.append(f"per-tool command-palette styles present: {len(per_tool_palettes)}")
        print(f"  FAIL per-tool command-palette copies: {len(per_tool_palettes)}")
        for item in per_tool_palettes[:3]:
            print("       ", item)
    else:
        print("  ok   command palette styles live only in /ui/")

    retired = []
    for p in css_files + html_files + js_files:
        if _skipped(p, {"tokens.css", "fonts.css"}):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        if "--color-text-faint" in text or "var(--faint)" in text:
            retired.append(str(p.relative_to(ROOT)))
    if retired:
        problems.append(f"retired token alias still referenced: {', '.join(retired[:3])}")
        print(f"  FAIL retired --color-text-faint / --faint referenced: {len(retired)}")
    else:
        print("  ok   no retired faint aliases remain")

    ags_chapter = (ROOT / "app/module/ags/chapter.html").read_text(encoding="utf-8").lower()
    wos_index = (ROOT / "app/module/wos/static/index.html").read_text(encoding="utf-8")
    if "katex" in ags_chapter:
        problems.append("AGS chapter loads KaTeX without math")
        print("  FAIL AGS chapter loads KaTeX")
    elif "echarts.min.js" in wos_index:
        problems.append("WOS shell loads ECharts eagerly")
        print("  FAIL WOS shell loads ECharts eagerly")
    else:
        print("  ok   third-party libs are loaded only where used (AGS KaTeX, WOS ECharts)")

    active_anchors = []
    for p in html_files:
        if _skipped(p):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r'<a\b[^>]*class="[^"]*\bactive\b[^"]*"[^>]*>', text):
            if "aria-current" not in m.group(0):
                active_anchors.append(str(p.relative_to(ROOT)))
    if active_anchors:
        problems.append(f"active nav anchors without aria-current: {len(active_anchors)}")
        print(f"  FAIL active anchors missing aria-current: {len(active_anchors)}")
    else:
        print("  ok   active nav anchors carry aria-current")

    chrome_missing = []
    palette_missing = []
    for p in html_files:
        if _skipped(p):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        is_shell = 'class="app-shell"' in text
        if 'data-minimap' in text or is_shell:
            if ('data-minimap' not in text or 'aside.css' not in text
                    or 'aside.js' not in text or '/ui/js/icons.js' not in text):
                chrome_missing.append(str(p.relative_to(ROOT)))
        if is_shell and ('command-palette.css' not in text
                         or ('command-palette.js' not in text and 'cmd-palette' not in text and 'data-command-palette' not in text)):
            palette_missing.append(str(p.relative_to(ROOT)))
    if chrome_missing:
        problems.append(f"app-shell/minimap coverage incomplete: {len(chrome_missing)}")
        print(f"  FAIL minimap/chrome missing on {len(chrome_missing)} page(s): {', '.join(chrome_missing[:3])}")
    else:
        print("  ok   every app shell and minimap page carries shared minimap chrome")
    if palette_missing:
        problems.append(f"command palette missing on app shell: {len(palette_missing)}")
        print(f"  FAIL palette missing on {len(palette_missing)} app shell(s): {', '.join(palette_missing[:3])}")
    else:
        print("  ok   every app shell carries the command palette")

    # ── shell duplication inventory ──────────────────────────────
    print("\n── shell duplication (Phase-1 inventory) ──────────────────")
    dup_shell = False
    for name in ("components.css", "layout.css", "views.css"):
        groups = {}
        for p in ROOT.glob(f"app/module/**/{name}"):
            if "vendor" in p.parts:
                continue
            digest = hashlib.md5(p.read_bytes()).hexdigest()
            groups.setdefault(digest, []).append(p)
        dup = [g for g in groups.values() if len(g) > 1]
        files = sum(len(g) for g in dup)
        print(f"  {name:16s} {len(list(ROOT.glob(f'app/module/**/{name}')))} files, "
              f"{len(dup)} duplicate group(s), {files} duplicated file(s)")
        largest = max((len(g) for g in groups.values()), default=0)
        print(f"  {'':16s} largest identical group: {largest}")
        if dup:
            dup_shell = True
            for g in dup:
                problems.append(f"duplicated shared-shell file {name}: {', '.join(str(x.relative_to(ROOT)) for x in g)}")
    if dup_shell:
        print("  FAIL duplicated shared shell files found")

    for path, n in sorted(hex_counts.items(), key=lambda kv: -kv[1])[:5]:
        print(f"  note raw hex {path}: {n}")

    return problems


def lint_docs():
    """Keep design.md, spec/ui.spec, tokens.css and policy.json in agreement."""
    problems = []
    policy = _policy()
    tok = _tokens()
    print("\n── docs reconciliation ────────────────────────────────────")

    # 1. every token named in the policy exists in tokens.css
    names = set()
    for pr in policy["contrast"]["pairs"]:
        names.update((pr["fg"], pr["bg"]))
    names.update(policy.get("roles", {}).values())
    declared = set(re.findall(r"(--[\w-]+)\s*:", (ROOT / "app/support/ui/css/tokens.css").read_text(encoding="utf-8")))
    missing = sorted(n for n in names if n not in declared)
    if missing:
        problems.append(f"policy tokens missing from tokens.css: {', '.join(missing)}")
        print("  FAIL policy tokens missing:", ", ".join(missing))
    else:
        print(f"  ok   {len(names)} policy tokens resolve in tokens.css")

    # 2. design.md is a front page: no token tables, no rule statements
    dm = (ROOT / "design.md").read_text(encoding="utf-8")
    token_rows = [ln for ln in dm.splitlines() if ln.lstrip().startswith("|") and "`--" in ln]
    if token_rows:
        problems.append(f"design.md restates {len(token_rows)} token row(s) — belongs in ui.spec/tokens.css")
        print(f"  FAIL design.md restates {len(token_rows)} token row(s)")
    else:
        print("  ok   design.md carries no token tables")

    # 3. the closed breakpoint list and icon set match the spec
    spec = (ROOT / "spec/ui.spec").read_text(encoding="utf-8")
    bp_line = " · ".join(str(b) for b in policy["breakpoints"]["closed"])
    if bp_line not in spec:
        problems.append("ui.spec breakpoint list out of sync with policy.json")
        print("  FAIL ui.spec breakpoint list != policy.json")
    else:
        print("  ok   ui.spec breakpoint list matches policy.json")
    icon_line = "/".join(str(x) for x in sorted(policy["icons"]["sizes"]))
    if icon_line not in spec:
        problems.append("ui.spec icon set out of sync with policy.json")
        print("  FAIL ui.spec icon set != policy.json")
    else:
        print("  ok   ui.spec icon set matches policy.json")
    if "spec/ui.policy.json" not in spec:
        problems.append("ui.spec does not reference spec/ui.policy.json")
        print("  FAIL ui.spec does not reference policy.json")

    # 3b. policy type roles must be the same steps base.css implements.
    base_css = (ROOT / "app/support/ui/css/base.css").read_text(encoding="utf-8")
    role_problems = []
    roles = policy.get("roles", {})
    for role, tok in roles.items():
        cls = ".type-" + role
        m = re.search(re.escape(cls) + r"\s*\{([^}]*)\}", base_css)
        if not m:
            role_problems.append(f"{cls} missing from base.css")
            continue
        size = re.search(r"font-size:\s*var\((--text-[\w-]+)\)", m.group(1))
        if not size or size.group(1) != tok:
            role_problems.append(f"{cls} size {size.group(1) if size else '?'} != {tok}")
    if role_problems:
        problems.append("policy type roles out of sync with base.css")
        print("  FAIL policy type roles != base.css")
        for item in role_problems[:5]:
            print("       ", item)
    else:
        print(f"  ok   policy type roles match base.css ({len(roles)} roles)")

    # 3c. retired PBS prose must not reappear as a live document link.
    if "spec/pbs/" in spec or "#8A6A2F" in spec:
        problems.append("ui.spec still carries retired PBS/gold values")
        print("  FAIL ui.spec retired PBS path or gold hex")
    else:
        print("  ok   ui.spec has no retired PBS path or gold hex")

    # 4. every /ui/ css+js reference carries the current content hash
    import hashlib as _h
    ui_dir = ROOT / "app" / "support" / "ui"
    ref_re = re.compile(r"/(ui/(?:css|js)/[A-Za-z0-9_./-]+\.(?:css|js))(\?v=([0-9a-f]+))?")
    stale = []
    for html in _html_files():
        if "vendor" in html.parts:
            continue
        text = html.read_text(encoding="utf-8", errors="ignore")
        for m in ref_re.finditer(text):
            rel = m.group(1)
            target = ui_dir / rel[len("ui/"):]
            if not target.is_file():
                stale.append(f"{html.relative_to(ROOT)}: missing {rel}")
                continue
            want = _h.md5(target.read_bytes()).hexdigest()[:8]
            if m.group(3) != want:
                stale.append(f"{html.relative_to(ROOT)}: {rel} v={m.group(3) or 'none'} != {want}")
    if stale:
        problems.append(f"{len(stale)} stale /ui asset reference(s) — run version_assets.py")
        print(f"  FAIL stale /ui asset stamps: {len(stale)}")
        for item in stale[:3]:
            print("       ", item)
    else:
        print("  ok   /ui asset references carry current content hashes")

    # 5. generated token export is current
    import subprocess as _sp
    exp = _sp.run([sys.executable, str(ROOT / "app/support/tools/export_tokens.py"), "--check"],
                  capture_output=True, text=True)
    if exp.returncode != 0:
        problems.append("spec/ui.tokens.json is stale")
        print("  FAIL tokens export stale — run export_tokens.py")
    else:
        print("  ok   spec/ui.tokens.json matches tokens.css")

    # 6. living style guide exists and demonstrates the complete catalog
    sg_path = ui_dir / "styleguide.html"
    if not sg_path.is_file():
        problems.append("shared style guide missing")
        print("  FAIL /ui/styleguide.html missing")
    else:
        sg = sg_path.read_text(encoding="utf-8")
        cfg = policy.get("styleguide", {})
        missing = []
        for tag in cfg.get("landmarks", []):
            if f"<{tag}" not in sg:
                missing.append(f"<{tag}>")
        for needle in cfg.get("required", []):
            if needle not in sg:
                missing.append(needle)
        for needle in ("skip-link", "icons.js", "aside.js", "ui.js", "aside.css"):
            if needle not in sg:
                missing.append(needle)
        if missing:
            problems.append(f"styleguide incomplete: {', '.join(missing[:5])}")
            print(f"  FAIL /ui/styleguide.html missing: {', '.join(missing[:8])}")
        else:
            print("  ok   living style guide covers landmarks, tokens, components and states")
    return problems


# ── browser pass ───────────────────────────────────────────────────────────

INIT_SCRIPT = r"""
window.__auditErrors = [];
window.addEventListener('error', e => window.__auditErrors.push('error: ' + (e.message || e.error)));
window.addEventListener('unhandledrejection', e => window.__auditErrors.push('rejection: ' + e.reason));
(() => {
  const of = window.fetch;
  const optional = ['api/dataset', 'data/mock_loop.json'];
  window.fetch = async (...args) => {
    try {
      const r = await of(...args);
      const u = String(args[0]);
      if (!r.ok && !optional.some(s => u.includes(s))) {
        window.__auditErrors.push('HTTP ' + r.status + ' ' + u);
      }
      return r;
    } catch (e) {
      window.__auditErrors.push('fetch: ' + e);
      throw e;
    }
  };
})();
"""


def _chromium():
    for name in ("chromium", "chromium-browser", "google-chrome", "chrome"):
        exe = shutil.which(name)
        if exe:
            return exe
    return None


class CDP:
    def __init__(self, ws_url):
        import websocket  # websocket-client
        self.ws = websocket.create_connection(ws_url, timeout=20)
        self.n = 0

    def send(self, method, params=None):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == self.n:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg.get("result", {})

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def _http_json(url, method="GET"):
    req = urllib.request.Request(url, method=method)
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read().decode("utf-8"))


def _evaluate(cdp, expression):
    probe = cdp.send("Runtime.evaluate", {
        "expression": expression, "returnByValue": True, "awaitPromise": True})
    return probe.get("result", {}).get("value")


def _wait_for(cdp, selector, timeout_s=15.0):
    """Wait until ``selector`` exists (views render asynchronously)."""
    if not selector:
        # Surfaces (plates) have no app-state selector: wait for full document
        # completion (stylesheets included) and loaded fonts before probing or
        # running axe, rather than a blind sleep that can measure pre-CSS DOM.
        deadline = time.time() + timeout_s
        while time.time() < deadline:
            try:
                if _evaluate(cdp, "document.readyState === 'complete'"):
                    _evaluate(cdp, "document.fonts && document.fonts.ready ? document.fonts.ready.then(()=>true) : true")
                    time.sleep(0.35)
                    return
            except Exception:
                pass
            time.sleep(0.15)
        return
    expr = f"!!document.querySelector({json.dumps(selector)})"
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            if _evaluate(cdp, expr):
                # Reflow after the last data write, and after the self-hosted
                # faces are actually available, so first-paint defects cannot
                # hide behind a fallback font.
                _evaluate(cdp, "document.fonts && document.fonts.ready ? document.fonts.ready.then(()=>true) : true")
                time.sleep(0.35)          # let the render settle
                return
        except Exception:
            pass
        time.sleep(0.15)
    print(f"       (selector {selector} never appeared)")


PROBE = (
    "JSON.stringify({sw:document.documentElement.scrollWidth,"
    "bw:document.body.scrollWidth,iw:window.innerWidth,"
    "errs:window.__auditErrors||[],"
    "wide:[...document.querySelectorAll('body *')]"
    ".filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&(r.right>window.innerWidth+1||r.left<-1)&&!(el.closest('svg')&&el.tagName!=='svg');})"
    ".sort((a,b)=>a.getBoundingClientRect().width-b.getBoundingClientRect().width)"
    ".slice(0,4).map(el=>el.tagName.toLowerCase()+(el.className&&typeof el.className==='string'?'.'+el.className.trim().split(/\\s+/).slice(0,2).join('.'):'')+' right='+Math.round(el.getBoundingClientRect().right)+' w='+Math.round(el.getBoundingClientRect().width)),"
    "ui:(()=>{const c=document.querySelector('#appContent');if(!c)return null;const t=(c.innerText||'').trim();"
    "return {state:c.dataset.uiState||'',text:t.length,"
    "skel:c.querySelectorAll('.ov-skel-stat,.ov-skel-row,.q-skel-row,.q-skel-chart').length,"
    "dash:!!(document.getElementById('dashQueue')||document.getElementById('ovKpis'))};})()})"
)


def browser_check(base_url, widths, capture_dir, only=None, views=False, axe_js=None):
    exe = _chromium()
    if not exe:
        print("\n!! Chromium not found — browser pass skipped (lint only).")
        return []

    profile = tempfile.mkdtemp(prefix="autoregia-audit-", dir=str(Path.home()))
    proc = subprocess.Popen(
        [exe, "--headless", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
         "--remote-debugging-port=0", f"--user-data-dir={profile}",
         "--no-first-run", "--disable-extensions", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    problems = []
    try:
        port_file = Path(profile) / "DevToolsActivePort"
        for _ in range(60):
            if port_file.exists():
                break
            time.sleep(0.25)
        if not port_file.exists():
            print("!! Chromium did not expose a DevTools port — browser pass skipped.")
            return ["chromium did not start"]

        port = port_file.read_text().splitlines()[0].strip()
        base = f"http://127.0.0.1:{port}"
        target = _http_json(f"{base}/json/new?{quote('about:blank', safe='')}", "PUT")
        cdp = CDP(target["webSocketDebuggerUrl"])
        cdp.send("Page.enable")
        cdp.send("Runtime.enable")
        cdp.send("Page.addScriptToEvaluateOnNewDocument", {"source": INIT_SCRIPT})
        # Audit in the reduced-motion state: animations settle immediately
        # (deterministic screenshots + axe reads final opacity, not a fade).
        cdp.send("Emulation.setEmulatedMedia", {"features": [
            {"name": "prefers-reduced-motion", "value": "reduce"}]})
        cdp.send("Emulation.setDeviceMetricsOverride", {
            "width": widths[0], "height": VIEWPORT_H,
            "deviceScaleFactor": 1, "mobile": False,
        })

        # SURFACES are server-rendered pages; VIEWS are hash routes inside one.
        items = ([(vid, path, wait) for vid, path, wait in VIEWS] if views
                 else [(sid, path, None) for sid, path in _available_surfaces()])

        print("\n── browser check" +
              (" (views)" if views else "") + " ────────────────────────────")
        print(f"  {'view' if views else 'surface':16s} {'width':>5s} "
              f"{'scroll':>7s} {'view':>6s}  status")
        for sid, path, wait in items:
            if only and sid not in only:
                continue
            url = base_url.rstrip("/") + path
            for width in widths:
                cdp.send("Emulation.setDeviceMetricsOverride", {
                    "width": width, "height": VIEWPORT_H,
                    "deviceScaleFactor": 1, "mobile": False,
                })
                cdp.send("Page.navigate", {"url": url})
                _wait_for(cdp, wait)
                if not wait:
                    # Surfaces with an app shell join the same settled-state
                    # contract as the per-view audit; plates have no state.
                    try:
                        if _evaluate(cdp, "!!document.querySelector('#appContent[data-ui-state]')"):
                            _wait_for(cdp, '#appContent[data-ui-state="ready"]', 30)
                    except Exception:
                        pass
                data = json.loads(_evaluate(cdp, PROBE))
                overflow = data["sw"] > data["iw"] + 1
                errs = [e for e in data["errs"] if "favicon" not in e.lower()]
                ui = data.get("ui") or {}
                still_loading = ui.get("state") == "loading"
                leftover_skel = bool(ui.get("dash") and ui.get("state") == "ready"
                                     and ui.get("skel", 0) > 0)
                blank = bool(ui.get("state") == "ready" and ui.get("text", 0) < 20)
                ok = not overflow and not errs and not still_loading and not leftover_skel and not blank
                status = "ok" if ok else ("OVERFLOW" if overflow else "") + \
                         (("  " + "; ".join(errs[:2])) if errs else "") + \
                         ("  STILL LOADING" if still_loading else "") + \
                         ("  READY-WITH-SKELETON" if leftover_skel else "") + \
                         ("  BLANK" if blank else "")
                print(f"  {sid:16s} {width:5d} {data['sw']:7d} {data['iw']:6d}  {status}")
                if overflow:
                    problems.append(f"{sid}@{width}: overflow {data['sw']} > {data['iw']}")
                    for w in data.get("wide", []):
                        print(f"       wide: {w}")
                        problems.append(f"{sid}@{width}: wide {w}")
                if errs:
                    problems.append(f"{sid}@{width}: {errs[0]}")
                if still_loading:
                    problems.append(f"{sid}@{width}: still loading after the wait")
                if leftover_skel:
                    problems.append(f"{sid}@{width}: ready while skeleton placeholders remain")
                if blank:
                    problems.append(f"{sid}@{width}: blank app content after ready")

                if axe_js:
                    _evaluate(cdp, axe_js)
                    violations = json.loads(_evaluate(cdp, (
                        "(async()=>{const r=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});"
                        "return JSON.stringify(r.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.length,"
                        "target:v.nodes[0]&&v.nodes[0].target})));})()"
                    )) or "[]")
                    if violations:
                        for v in violations:
                            target = (v.get("target") or [""])[0]
                            msg = f"{sid}@{width}: axe {v['id']} x{v['nodes']} {target}"
                            problems.append(msg)
                            print(f"       axe {v['id']} ({v.get('impact')}) x{v['nodes']} {target}")
                    else:
                        print("       axe: 0 violations")

                if capture_dir is not None:
                    out = capture_dir / f"{sid.replace('#', '-')}-{width}.png"
                    shot = cdp.send("Page.captureScreenshot", {"format": "png"})
                    out.write_bytes(base64.b64decode(shot["data"]))

        cdp.close()
        try:
            _http_json(f"{base}/json/close/{target['id']}", "GET")
        except Exception:
            pass
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        shutil.rmtree(profile, ignore_errors=True)
    return problems


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default=DEFAULT_URL)
    ap.add_argument("--widths", default=DEFAULT_WIDTHS)
    ap.add_argument("--check", action="store_true", help="browser overflow/error pass (default)")
    ap.add_argument("--lint", action="store_true", help="static policy lint (spec/ui.policy.json)")
    ap.add_argument("--docs", action="store_true", help="check design.md / ui.spec / tokens.css / policy.json agree")
    ap.add_argument("--capture", metavar="DIR", help="also write screenshots here")
    ap.add_argument("--only", metavar="IDS", help="comma-separated surface ids (browser pass)")
    ap.add_argument("--views", action="store_true",
                    help="audit SPA hash views (VIEWS) instead of surfaces")
    ap.add_argument("--axe", action="store_true",
                    help="run axe-core accessibility checks (needs node_modules/axe-core/axe.min.js or AXE_PATH)")
    ap.add_argument("--quiet", action="store_true",
                    help="hide passing detail lines for static lint/docs; print only the failure summary")
    args = ap.parse_args()
    if not args.check and not args.lint and not args.docs:
        args.check = True

    widths = [int(w) for w in args.widths.split(",") if w.strip()]
    problems = []
    if args.quiet and (args.lint or args.docs):
        with contextlib.redirect_stdout(io.StringIO()):
            if args.lint:
                problems += lint()
            if args.docs:
                problems += lint_docs()
    else:
        if args.lint:
            problems += lint()
        if args.docs:
            problems += lint_docs()
    if args.check:
        axe_js = None
        if args.axe:
            candidates = [os.environ.get("AXE_PATH", ""),
                          str(ROOT / "node_modules/axe-core/axe.min.js"),
                          str(ROOT / "app/support/tools/vendor/axe.min.js")]
            axe_path = next((Path(c) for c in candidates if c and Path(c).is_file()), None)
            if not axe_path:
                problems.append("axe requested but axe.min.js not found (npm install axe-core)")
                print("\n!! axe-core not found — run `npm install axe-core` or set AXE_PATH.")
            else:
                axe_js = axe_path.read_text(encoding="utf-8")
                print(f"\naxe-core: {axe_path.relative_to(ROOT) if str(axe_path).startswith(str(ROOT)) else axe_path}")
        capture = None
        if args.capture:
            stamp = time.strftime("%Y%m%d-%H%M%S")
            capture = Path(args.capture) / stamp
            capture.mkdir(parents=True, exist_ok=True)
            print(f"\nscreenshots → {capture}")
        problems += browser_check(args.url, widths, capture,
                                  {s.strip() for s in args.only.split(",") if s.strip()} if args.only else None,
                                  views=args.views, axe_js=axe_js)

    print("\n" + ("PASS — no problems" if not problems else f"FAIL — {len(problems)} problem(s)"))
    for p in problems[:40]:
        print("  -", p)
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
