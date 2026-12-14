#!/usr/bin/env python3
"""UI audit harness — screenshots, overflow/console checks, static lint.

Drives a locally running Autoregia server with headless Chromium over the
DevTools protocol (websocket-client) and reports, per surface and viewport:

  * horizontal overflow   (documentElement.scrollWidth > window.innerWidth)
  * JS errors / unhandled rejections / failed fetch() calls
  * optionally a screenshot

Plus a static lint pass over the shared UI layer and module css:

  * token contrast pairs below WCAG AA for text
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
DEFAULT_WIDTHS = "1440,1280,1024,390"
VIEWPORT_H = 900

SURFACES = [
    ("root", "/"),
    ("about", "/about.html"),
    ("docs", "/docs.html"),
    ("ate", "/ate/"),
    ("mad", "/mad/"),
    ("pkts", "/pkts/"),
    ("pwts", "/pwts/"),
    ("wos", "/wos/"),
    ("gis", "/gis/"),
    ("aoos", "/aoos/"),
    ("loop", "/loop/"),
    ("acsms", "/acsms/"),
    ("pks", "/pks/"),
    ("ags", "/ags/"),
    ("ags-notes", "/ags/notes/"),
    ("gwob", "/gwob/"),
    ("ctes", "/ate/tool/ctes/"),
    ("gcal", "/ate/tool/gcal/"),
    ("sarl", "/ate/tool/sarl/"),
    ("sopcs", "/ate/tool/sopcs/"),
    ("acms", "/ate/tool/acms/"),
]

# Hash views inside a SPA surface. SURFACES only measures the page the server
# sends; the tool never touched location.hash, so per-view audits (e.g.
# #self-monitoring) were impossible. `--views` drives these instead: the
# fragment is navigated to directly and the render is awaited by selector.
# (id, path-with-fragment, wait-for selector)
VIEWS = [
    ("ags#notes", "/ags/notes/", ".ags-title"),
    ("ags#note", "/ags/notes/?p=policy/charter.md", ".ags-title"),
    ("ags#search", "/ags/notes/?q=@health", ".ags-result"),
    ("ags#folder", "/ags/notes/?dir=policy", ".ags-folder-list"),
    ("wos#self-monitoring", "/wos/#self-monitoring", "#smStats"),
    ("wos#sources", "/wos/#sources", ".src-table, #sourcesTable"),
    ("wos#source-detail", "/wos/#sources/arxiv-cat-cs-ai", ".src-detail-page .ov-masthead h1"),
    ("css", "/ate/tool/css/", "#cssStats"),
    ("css#schedule", "/ate/tool/css/#schedule", "#cssSchedules"),
    ("css#schedule-detail", "/ate/tool/css/#schedule/wos-sweep", "#cssDetail"),
    ("css#documentation", "/ate/tool/css/#documentation", ".css-doc"),
    ("ctes#dashboard", "/ate/tool/ctes/#dashboard", "#dashQueue"),
    ("ctes#handlers", "/ate/tool/ctes/#handlers", "#handlerTableHost"),
    ("ctes#handler-detail", "/ate/tool/ctes/#handlers/wos-semantic", "#dHistory"),
    ("ctes#self-monitoring", "/ate/tool/ctes/#self-monitoring", "#smStats"),
    ("ctes#settings", "/ate/tool/ctes/#settings", "#setForm"),
    ("ctes#documentation", "/ate/tool/ctes/#documentation", ".doc-page"),
    ("ctes#about", "/ate/tool/ctes/#about", ".doc-page"),
    ("ctes#queue", "/ate/tool/ctes/#queue", "#qNow"),
    ("ctes#queue-journal", "/ate/tool/ctes/#queue/latest", "#qJournal"),
    ("wos#settings", "/wos/#settings", "#setInstances .set-inst"),
    ("wos#dashboard", "/wos/#dashboard", "#ovKpis .ov-stat"),
    ("wos#rep-trends", "/wos/#representation/trends", "#trendStats .ov-stat"),
    ("wos#rep-emerging", "/wos/#representation/emerging", "#emergingStats .ov-stat"),
    ("wos#rep-evolution", "/wos/#representation/evolution", "#evoStats .ov-stat"),
    ("wos#rep-clusters", "/wos/#representation/clusters", "#clStats .ov-stat"),
    ("wos#rep-composition", "/wos/#representation/composition", "#compStats .ov-stat"),
    ("wos#rep-flow", "/wos/#representation/flow", "#chartFlow"),
    ("wos#rep-wordcloud", "/wos/#representation/wordcloud", "#wcStats .ov-stat"),
    ("wos#rep-semantic", "/wos/#representation/semantic", "#semMap"),
    ("wos#observation", "/wos/#observation", ".obs-list, .empty-state"),
    ("wos#documentation", "/wos/#documentation", ".doc-section h2"),
    ("wos#about", "/wos/#about", ".doc-section h2"),
    ("aoos#intents", "/aoos/#intents", "#intentsBoard"),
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

CONTRAST_PAIRS = [
    # (foreground, background, minimum, label)
    ("--ink-1", "--paper", 4.5, "body text"),
    ("--ink-3", "--paper", 4.5, "secondary text"),
    ("--ink-4", "--paper", 4.5, "muted text"),
    ("--color-text-faint", "--color-surface", 4.5, "faint text"),
    ("--oxford", "--paper", 4.5, "accent text"),
    ("--gold-ink", "--paper", 4.5, "gold text"),
    ("--color-warning-ink", "--color-warning-light", 4.5, "warning text"),
    ("--color-success", "--color-success-light", 4.5, "success text"),
    ("--color-danger", "--color-danger-light", 4.5, "danger text"),
    ("--color-info", "--color-info-light", 4.5, "info text"),
    ("--color-border", "--paper", 1.0, "hairline (non-text)"),
]


def _hex(v):
    v = v.strip()
    if re.fullmatch(r"#[0-9a-fA-F]{6}", v):
        return v
    return None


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


def lint():
    problems = []
    print("\n── contrast ───────────────────────────────────────────────")
    tok = _tokens()
    for fg, bg, minimum, label in CONTRAST_PAIRS:
        if not tok.get(fg) or not tok.get(bg):
            problems.append(f"missing token {fg} or {bg}")
            print(f"  ? {label:20s} {fg} / {bg} unresolved")
            continue
        ratio = _ratio(tok[fg], tok[bg])
        ok = ratio >= minimum
        print(f"  {'ok' if ok else 'FAIL':4s} {label:20s} {ratio:5.2f}:1  ({fg} on {bg})")
        if not ok:
            problems.append(f"contrast {label}: {ratio:.2f} < {minimum}")

    css_files = sorted(ROOT.glob("app/**/static/css/*.css"))
    css_files += sorted(ROOT.glob("app/support/ui/css/*.css"))
    html_files = sorted(ROOT.glob("app/**/*.html"))
    skip = {"tokens.css", "fonts.css"}

    gold_text, raw_px = [], []
    hex_counts = {}
    for p in css_files:
        if p.name in skip or "vendor" in p.parts or "/training/" in str(p):
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r"(?<![-\w])color:\s*var\(--gold[,)]", text):
            gold_text.append(f"{p.relative_to(ROOT)}")
        for m in re.finditer(r"font-size:\s*[\d.]+px", text):
            line = text[:m.start()].count("\n") + 1
            raw_px.append(f"{p.relative_to(ROOT)}:{line}")
    for p in html_files:
        text = p.read_text(encoding="utf-8", errors="ignore")
        if "vendor" in p.parts or "/training/" in str(p) or "/naturgnosis/" in str(p):
            continue
        n = len(re.findall(r"#[0-9a-fA-F]{6}\b", text))
        if n:
            hex_counts[str(p.relative_to(ROOT))] = n
        for m in re.finditer(r"(?<![-\w])color:\s*var\(--gold[,)]", text):
            gold_text.append(f"{p.relative_to(ROOT)}")
        for m in re.finditer(r"font-size:\s*[\d.]+px", text):
            line = text[:m.start()].count("\n") + 1
            raw_px.append(f"{p.relative_to(ROOT)}:{line}")

    print("\n── type / colour discipline ───────────────────────────────")
    if gold_text:
        problems.append(f"gold used as text in {len(gold_text)} place(s)")
        print(f"  FAIL gold as text: {len(gold_text)} — use --gold-ink")
    else:
        print("  ok   no gold-as-text declarations")
    if raw_px:
        problems.append(f"{len(raw_px)} raw px font-size(s)")
        print(f"  FAIL raw px font-size: {len(raw_px)}")
        for item in raw_px[:8]:
            print("       ", item)
    else:
        print("  ok   no raw px font-sizes outside tokens")

    print("\n── shell duplication (Phase-1 inventory) ──────────────────")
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

    for path, n in sorted(hex_counts.items(), key=lambda kv: -kv[1])[:5]:
        print(f"  note raw hex {path}: {n}")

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
        "expression": expression, "returnByValue": True})
    return probe.get("result", {}).get("value")


def _wait_for(cdp, selector, timeout_s=8.0):
    """Wait until ``selector`` exists (views render asynchronously)."""
    if not selector:
        time.sleep(1.2)
        return
    expr = f"!!document.querySelector({json.dumps(selector)})"
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            if _evaluate(cdp, expr):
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
    ".slice(0,4).map(el=>el.tagName.toLowerCase()+(el.className&&typeof el.className==='string'?'.'+el.className.trim().split(/\\s+/).slice(0,2).join('.'):'')+' right='+Math.round(el.getBoundingClientRect().right)+' w='+Math.round(el.getBoundingClientRect().width))})"
)


def browser_check(base_url, widths, capture_dir, only=None, views=False):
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
        cdp.send("Emulation.setDeviceMetricsOverride", {
            "width": widths[0], "height": VIEWPORT_H,
            "deviceScaleFactor": 1, "mobile": False,
        })

        # SURFACES are server-rendered pages; VIEWS are hash routes inside one.
        items = ([(vid, path, wait) for vid, path, wait in VIEWS] if views
                 else [(sid, path, None) for sid, path in SURFACES])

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
                data = json.loads(_evaluate(cdp, PROBE))
                overflow = data["sw"] > data["iw"] + 1
                errs = [e for e in data["errs"] if "favicon" not in e.lower()]
                ok = not overflow and not errs
                status = "ok" if ok else ("OVERFLOW" if overflow else "") + \
                         (("  " + "; ".join(errs[:2])) if errs else "")
                print(f"  {sid:16s} {width:5d} {data['sw']:7d} {data['iw']:6d}  {status}")
                if overflow:
                    problems.append(f"{sid}@{width}: overflow {data['sw']} > {data['iw']}")
                    for w in data.get("wide", []):
                        print(f"       wide: {w}")
                        problems.append(f"{sid}@{width}: wide {w}")
                if errs:
                    problems.append(f"{sid}@{width}: {errs[0]}")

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
    ap.add_argument("--lint", action="store_true", help="static token/contrast lint")
    ap.add_argument("--capture", metavar="DIR", help="also write screenshots here")
    ap.add_argument("--only", metavar="IDS", help="comma-separated surface ids (browser pass)")
    ap.add_argument("--views", action="store_true",
                    help="audit SPA hash views (VIEWS) instead of surfaces")
    args = ap.parse_args()
    if not args.check and not args.lint:
        args.check = True

    widths = [int(w) for w in args.widths.split(",") if w.strip()]
    problems = []
    if args.lint:
        problems += lint()
    if args.check:
        capture = None
        if args.capture:
            stamp = time.strftime("%Y%m%d-%H%M%S")
            capture = Path(args.capture) / stamp
            capture.mkdir(parents=True, exist_ok=True)
            print(f"\nscreenshots → {capture}")
        problems += browser_check(args.url, widths, capture,
                                  {s.strip() for s in args.only.split(",") if s.strip()} if args.only else None,
                                  views=args.views)

    print("\n" + ("PASS — no problems" if not problems else f"FAIL — {len(problems)} problem(s)"))
    for p in problems[:40]:
        print("  -", p)
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
