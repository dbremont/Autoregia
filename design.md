# Autoregia Design System

> The working style standard for every Autoregia surface — root pages, sub-system
> apps, and standalone document pages. This document is the entry point; the
> full normative detail lives in [`spec/ui.spec`](spec/ui.spec).

**Normative source:** [`spec/ui.spec`](spec/ui.spec) — tokens, typography,
components, interaction, deviation policy.
**Reference implementation:** [`app/module/mad/static/`](app/module/mad/static/) — when in doubt,
the MAD implementation wins over prose.
**Reconciled:** 2026-12-14 against `spec/ui.spec` — §3.10–3.11 theming and
token tiers, §5.1 spacing-scale rename, §5.3 rails and breakpoints, §6 icon
sizes, §7.12 state matrix, §8.4 APG widget patterns, §9 motion principles,
§10.0 WCAG 2.2 AA matrix, §10.10–10.18, §11.7 performance budget, §13
governance.

---

## 1. Philosophy

The interface is a **scholarly substrate**, not an application dashboard:
`academic journal × private study × fine print craft`. Warm parchment, deep
binding red, a signature gold hairline, hairline borders, editorial uppercase
labels. Beauty comes from *typography, spacing, and composition* — never from
decoration.

**Out of scope, everywhere:** dark telemetry themes, saturated marketing
palettes, generic dashboard chrome, decoration gradients, web-font CDNs.

---

## 2. Core Tokens

### 2.1 Color

| Token          | Value     | Role                                        |
| -------------- | --------- | ------------------------------------------- |
| `--paper`      | `#FAFAF6` | page background                              |
| `--surface`    | `#FFFFFF` | raised surfaces (cards, panels)              |
| `--surface-warm` | `#FBF9F4` | warm tint surfaces                         |
| `--ink`        | `#2C2A26` | primary text                                 |
| `--ink-soft`   | `#44413B` | secondary text                               |
| `--muted`      | `#6B665B` | muted text (AA)                              |
| `--faint`      | `#8C877B` | decorative glyphs only — never readable text |
| `--rule`       | `#E2DED4` | hairline borders                             |
| `--rule-soft`  | `#EEEAE0` | soft borders                                 |
| `--oxford`     | `#7A1A2A` | accent — links, primary actions, emphasis    |
| `--oxford-deep`| `#641020` | accent hover / destructive-deep              |
| `--oxford-tint`| `#F4E8EA` | focal / now surface                          |
| `--oxford-bg`  | `#FAF1F2` | softer accent tint                          |
| `--gold`       | `#A8854A` | gold rule, eyebrows, section labels          |
| `--gold-soft`  | `#C7A972` | gold hairlines                               |
| `--rule-gold`  | `#C7A972` | gold hairline on tinted surfaces             |
| `--gold-tint`  | `#F6EFE1` | gold-tinted fills                            |
| `--gold-ink`   | `#8A6A2F` | gold **as text** (4.8:1)                     |

Semantic status (meaning only, never decoration):

| Token      | Value     | Use                                |
| ---------- | --------- | ---------------------------------- |
| success    | `#3F6E50` / bg `#ECF3EE` | completed, enacted, healthy |
| warning    | `#B4742A` / bg `#FBF1E3` | pending, timed out, partial |
| warning-ink| `#8F5A1E` | warning **text** on the warning tint (5.1:1) |
| danger     | `#A33434` / bg `#FAECEC` | failed, blocked    |
| info       | `#3F6092` / bg `#EAEFF6` | informational               |

(These match `spec/ui.spec` §3.7 and every module's `variables.css`; the
semantic layer is independent of the oxford accent.)

### 2.2 Typography

> Self-hosted and offline-first. No web-font CDNs.

| Token    | Stack                                                          | Role                          |
| -------- | -------------------------------------------------------------- | ----------------------------- |
| `--serif`| `"Spectral", "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif` | titles, prose, editorial |
| `--sans` | `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`   | UI chrome, labels, controls |
| `--mono` | `"IBM Plex Mono", "SF Mono", Consolas, monospace`              | identifiers, code, timestamps, data |

Type scale: eleven `--text-*` steps (10–49px) in `/ui/css/tokens.css`;
strict 1.250 ratio from `--text-lg` up, hand-tuned body range. All
font-sizes use the tokens — raw px only inside fluid `clamp()`
(`spec/ui.spec` §4.2).

### 2.3 Signature elements

- **Gold rule** — `1px` horizontal hairline, `64px` wide, centered, `--gold`
  (root plates). Also current: the `2px` gold left rule on a lede, the hairline
  that extends a label to the rail's edge, and the `2px` gold top rule on a
  plate's cards.
- **Eyebrow** — uppercase sans label (never synthesized small-caps — none of
  the three families ships `smcp`), `--tracking-widest`, `--gold-ink` or
  `--muted`.
- **Editorial tables** — thin sans uppercase headers with a `2px` ink bottom
  border; row hairlines `--rule`; code cells in `--mono` + `--oxford`.
- **Footer colophon** — the shared `.plate-footer` (`spec/ui.spec` §7.11):
  full-bleed hairline, content on the nav's rails, left context / right meta,
  12px mono in `--muted`.
- **Right rail (minimap)** — the 52px strip at the viewport's right edge
  (`spec/ui.spec` §5.4, §7.13): one 19px icon per mini app, its name in a
  hairline tooltip, and the expanded tile marked by `--oxford-tint` plus a `2px`
  `--gold` inset left rule. The panel it opens is white paper with a mono
  `--gold-ink` eyebrow — the rail takes no other tint.

### 2.4 Surface tones

Cards are white by default. Tints are **semantic**, not decoration, and are
limited to a page's focal material:

| Tone | Treatment | Meaning |
| --- | --- | --- |
| Focal / now | `--oxford-tint`, 3px `--oxford` left rule | the current reading or the page's entry point |
| Editorial / curated | `--gold-tint`, 3px `--gold` left rule; `--gold-ink` for labels, `--rule-gold` for hairlines | material the observer selected or the system singled out |
| Instrument / data | `--surface` white | charts, tables, feeds, queues |

- Aim for one focal oxford-tint panel per page. Keep editorial gold to at
  most two surfaces — typically one card plus one lead item — so it stays an
  accent, not a theme.
- Text on a tint stays `--ink`/`--ink-2`; `--gold-ink` is for labels, titles,
  captions and pills. Never use `--gold` as body text.
- Data charts that need precise reading stay on white. The hero's sparkline
  and term field are reading texture and may sit on the focal tint.
- Status tints (`success` / `warning` / `danger`) remain reserved for status.
  A tinted card must mean something; if it does not, leave it white.
- The minimap's expanded tile sits on `--oxford-tint` with a `2px` `--gold`
  inset rule: it says *where you are*, which is the focal meaning, and it is
  chrome rather than a fourth tone.

The WOS dashboard is the reference implementation: `wos.css` carries the
focal and editorial tones, and every other card on that surface is an
instrument card.

---

## 3. Page Archetypes

### 3.1 App shell (interactive sub-system UIs)

Link the shared layer, then the tool's own deltas:

```html
<link rel="stylesheet" href="/ui/css/tokens.css">   <!-- §2.1 tokens -->
<link rel="stylesheet" href="/ui/css/fonts.css">    <!-- self-hosted -->
<link rel="stylesheet" href="/ui/css/base.css">
<link rel="stylesheet" href="/ui/css/layout.css">   <!-- app shell -->
<link rel="stylesheet" href="/ui/css/components.css">
<link rel="stylesheet" href="/ui/css/views.css">
<link rel="stylesheet" href="/<tool>/css/layout.css">      <!-- optional delta -->
<link rel="stylesheet" href="/<tool>/css/views.css">       <!-- tool views -->
<link rel="stylesheet" href="/<tool>/css/command-palette.css">
<link rel="stylesheet" href="/ui/css/responsive.css">  <!-- shared responsive contract -->
<link rel="stylesheet" href="/ui/css/shell.css">      <!-- shared refinements — always last -->
```

The shared layer lives in `app/support/ui/`, served at `/ui/` — there are
no per-module copies of tokens or fonts (ui.spec §11.2). `layout.css`
carries the app shell (header, sidebar, search, grids, icon elements),
`components.css` the component library, and `views.css` the generic
dashboard primitives. A tool keeps only its deltas (PKTS tab bar, GIS
search glyph, AOOS two-row header + help modal, AIAS dialect) and its own
view/palette css.

Users of this archetype: `mad`, `pkts`, `pwts` (shared shell + `pwts.css` +
pkts views), `wos` (+`wos.css`), `gis`, `aias`, `aoos`, `loop`.

The shell's sticky header and sidebar — closed by the `.sidebar-colophon` —
satisfy the context-chrome rule (Rule 7): no additional navbar/footer is
required on these surfaces.

### 3.2 Standalone document page (landings, policies, deliberations)

Self-contained HTML: link the shared layer, then one page `<style>` block
for **page rules only** — never re-declare tokens or fonts:

```html
<link rel="stylesheet" href="/ui/css/tokens.css">
<link rel="stylesheet" href="/ui/css/fonts.css">
<link rel="stylesheet" href="/ui/css/standalone.css">  <!-- --ink, --accent, … aliases -->
```

Parchment background, centered column (`max-width: ~880px`), breadcrumb
`← Index`, masthead (eyebrow · title · gold rule · lede), sections with
`.section-label`, editorial tables, footer colophon.

Every standalone page must contain its own `<nav>` navbar and `<footer>`
(Rule 7, context chrome) — self-contained markup, no shared include. The
navbar copies the root landing's `topnav` styling; any links it carries are
left to the page author.

Users of this archetype: `pras` (deliberations), `acsms`, root plates
(`index.html`, `about.html`, `docs.html`).

### 3.3 Read-only module (mounted readers — AGS)

A mounted sub-system whose surfaces only *read*: an index and a reader. It
links the shared layer plus its own single stylesheet. Chrome is contextual
and small — a nav with the parent lockup and the module's own index, and the
shared `.plate-footer`. **The plate chrome of §3.2 does not apply**: no serif
`Autoregia` lockup requirement, no About/Docs in the nav.

Content sits on the `--rail` token (960px, `spec/ui.spec` §5.3); an index may
widen to `--rail-wide` only if nav, main and footer widen together — one left
and one right edge per page. Reading surfaces define a print block (§10.15),
a skip link (§10.10) and `scroll-padding-top` for their sticky chrome
(§10.11).

Users of this archetype: `ags` (note-card index + chapter reader).

---

## 4. Rules

1. **Semantic color only** — color communicates meaning; never decoration.
2. **Offline-first** — self-hosted fonts/assets; no CDNs; vanilla HTML/CSS/JS
   (frameworks are not permitted; charting libraries only inside the tokens).
3. **Extend, don't contradict** — a sub-project may add tokens/components; it
   may not introduce an alien theme (`spec/ui.spec` §11.4).
4. **Mono for data** — identifiers, timestamps, payloads, and numeric data set
   in `--mono`.
5. **Accessibility baseline** — WCAG 2.2 AA is the conformance floor for
   every surface: token-ramp contrast, visible Oxford focus, full keyboard
   operation with shortcut guards, named controls, APG-compliant dialogs.
   Normative details: `spec/ui.spec` §10.
6. **Motion with purpose** — guarded by `prefers-reduced-motion`.
7. **Context chrome** — every page must have a **navbar** and a **footer**.
   Both provide context. The navbar follows the root landing's `topnav`
   styling (sticky bar, serif `Autoregia` lockup, optionally the mark;
   sans links with accent hover-underline when present). **Right-hand links
   are optional and left to the page author** — a navbar may be lockup-only;
   any links it carries should be contextual to the page's own project, not
   a bare global list of systems. About/Docs must remain reachable in the
   page chrome (`spec/ui.spec` §10.16). Each page implements its own markup;
   no shared include (`spec/ui.spec` §12). A **read-only module** (§3.3)
   satisfies this rule with its context nav and the shared `.plate-footer`;
   the plate lockup is not required there.

---

## 5. Conformance Matrix

| Surface                            | Archetype | Status |
| ---------------------------------- | --------- | ------ |
| `mad`, `pkts`, `pwts`, `aias`, `ate` — toolbox index, `ctes`, `gcal`, `sarl` | app shell / standalone | ✅ conforms (token set; aias dialect noted, motion+focus guards added 2026-09) |
| `wos`, `gis`, `aoos`, `loop` | app shell | ✅ conforms (paper-on-accent token, Lucide icons, contrast — 2026-09; WOS dashboard hierarchy 2026-12) |
| `ags` — policy index + chapter reader | read-only module (§3.3) | ✅ conforms to §3.3 chrome (note-card index + chapter reader 2026-12; WCAG 2.2 gaps tracked in `spec/ui.spec` §10.0) |
| `pras` — deliberations             | standalone | ✅ conforms |
| `gwob`, `pks` — landing plates     | standalone | ✅ conforms (canonical tokens 2026-09) |
| `pks/learn/lebrija` — Lebrija (Spanish-grammar trainer) | standalone + embedded-app | ✅ conforms (vendored 2026-09, migrated onto `/ui/` tokens: class names frozen, dark mode removed, §12 chrome, minimal §7.6 palette; corrector backend deferred) |
| `acsms` — landing                  | standalone | ✅ conforms (canonical tokens 2026-09) |
| `index.html`, `about.html`, `docs.html` (root plates) | standalone | ✅ conforms (self-hosted fonts, canonical tokens 2026-09) |

**Tracked non-conformances** (re-audit 2026-09-17, remediation pass):
the 2026-09 audit items were re-tested against WCAG 2.2 AA / APG /
Nielsen practice and the following were found outstanding and are now
**fixed in this pass**: silent localStorage fallbacks reporting success
(mad/pkts/aias/gis stores now write through to the API and report
"saved locally — sync pending" honestly), broken `<label>` association
in JS-generated forms (gis/mad/aias helpers emit `for=`), missing modal
APG contract (all modals/palettes wire `AUTOREGIA.dialog`: `role="dialog"`,
`aria-modal`, focus trap, restore-to-invoker), AOOS Space-key hijack of
button activation, single-char shortcuts firing with modifiers held,
unlabeled icon-only buttons and selects, contrast failures (informative
`--ink-6`/`--faint` text swept to passing steps; gold-as-text now uses
`--gold-ink` `#8A6A2F`), sub-24px chip-remove targets, palette search
focus visibility, native `alert()` in mad, unhandled fetch failures
(ces/wos/pwts/pras), pure-black shadows, off-token chart hues
(mad private palette, purple/pink/brown/light-blue converging onto §3
values via `AUTOREGIA.CHART`), dead per-tool `css/{fonts,base}.css`
links, missing `↑/↓` navigation in the AOOS palette, missing palettes
on pwts and ces, missing `<main>` on standalone plates, missing
`tabular-nums`/breakpoints on pwts, and pras missing `base.css`.
Known remaining deviations: AOOS `docs.html` dark code-block pair
(`--code-bg` `#2A2620`/`#E8E2D4`, sanctioned §11.4 domain surface);
document plates keep their layout px (§5.1) — raw radii/spacing there
are grandfathered; ECharts canvas `fontSize` numerics remain (canvas
cannot consume CSS vars — palettes/colors are token-derived via
`AUTOREGIA.CHART`); mad delete is client-side only (no server DELETE
endpoint) and is reported as unpersisted.

Derived SVG tints in the Fig. 1 control-loop plate (`#f7f0df`, `#f3ecdb`,
`#e0d2b0`, `#f4ecda`, …) predate the token set; they sit inside the family
and may converge onto token-derived values progressively.

**Tracked debt — standard v2 / Phase 0 (2026-12).** Phase 0 fixed the concrete
defects (LOOP default view, CES API prefix, MAD grid blowout and chart-label
gutter, GIS table clipping, ATE card/nav), added `/ui/css/responsive.css`
(nav strip below 980px, wrapping plate navs below 700px), unified plate
footers on `.plate-footer`, and swept text to AA (`--color-text-faint` →
`--ink-4`, gold text → `--gold-ink`, warning text → `--color-warning-ink`).

**Shell extraction — Phase 1 (2026-12) complete.** The app shell,
component library and generic view primitives now live once in
`/ui/css/{layout,components,views}.css`. WOS/CTES/GCAL/SARL carry no shell
css; the other tools keep only deltas (PKTS tab bar, GIS search glyph,
AIAS dialect, AOOS two-row header + help modal) and their own views. The
12-fork `layout.css`/`components.css` sets and the four duplicate
`views.css` copies are gone.

**Phase 2 — editorial refinement (2026-12).** `/ui/css/shell.css` now carries
the cross-surface refinements loaded last: the ruled KPI ledger
(`.ov-kpis`, `.dashboard-stats`, `.stat-row`), the quiet sidebar active state,
the centered empty-state voice, and chart containment. `AUTOREGIA.CHART.category()`
narrows to four hues (ink-3, gold, identity, ink-5) followed by neutral ink
steps; status hues stay semantic. `/ate/` is a ruled editorial index rather
than a card grid. The remaining per-tool shell copies are still Phase-1 debt.

**MAD rebuild (2026-12).** The dashboard is descriptive, not directive: a ruled
KPI ledger of `Records · Types · Domains · Linked` whose cells order or filter
the records table, and a 2fr/1fr composition whose main column stacks Recent
records over a cumulative step plot of the year — solid until the last capture,
dashed through the dormant months, with the total as the only direct label —
and whose side column stacks by state class, by type and by domain. Status, priority and workflow are not fields the
archive keeps: they were purged from the stored documents as well as from every
column, filter, chart and badge. Charts follow §7: measured label gutter, no
folded “Other” bar, a year line plot with the last capture as the only accent,
`role="img"` labels, and colour bound through `data-*` CSS hooks. The records
view is the §7.11 editorial table — sortable headers, search/type/domain
filters that compose, columns that drop in a fixed order, a Recorded column as
the default sort, and row anchors.
Data is read from CouchDB first (the browser cache is an offline fallback), but
the surface does not narrate the read: no freshness line and no sync chrome; a
failed write is reported in the toast. Record Summary is a period page, not a
card: one instrument (`‹ June 2026 ›`, a Daily/Weekly/Monthly/Annual segment and
a jump date), a ruled statline that reports the change against the previous
period, ranked composition in the same chart grammar, and the period's newest
records as a ledger whose “View all N records” hands the range to the records
table. An empty period states one sentence and offers the nearest populated
month. Representation is a 2×2 of cards — Time Reference, Time Line, Activity
Heat Map, Confidence × Evidence — each carrying a scaled preview (shape only,
no axes or legends); a card opens the complete view in a modal, addressed as
`#representation=<card>`, and no view owns a separate destination. Records are
captures: content is fixed at creation, while notes (append-only annotations)
and relations (append-only typed links) are added from the detail and never
edited or removed.
`MAD.afterRender` remains the single post-render hook; `focus-visible` rings
and 24px chip targets keep the controls inside §8.3 / §10.4–10.5.

**WOS dashboard — live instrument and colour hierarchy (2026-12).** The
overview is a reading, not a card grid: a full-width oxford-tint hero
(`.ov-c-hero`, not `.ov-hero`) with a serif statement, term chips, a 24h
sparkline, “Why this?” reasons and the word cloud; a six-stat KPI strip;
Newest and Highlighted feeds at 6 columns; Topic Flow and Semantic Space
sharing `WOS.view.clusterColor()`; Key Insights with one lead reading;
Source Composition as a share list; Observation Flow; and a Needs attention
queue last. The Highlighted observations card and the Key Insights lead
carry the editorial gold tone; every other card is white. Dashboard stat
classes are `.ov-stats`/`.ov-stat*` because `shell.css` owns the
`.ov-kpis` ledger. Liveness is explicit (pulse, “updated Ns ago”, 60s
refresh, count-up, staggered entry, reduced-motion guard) and timers
self-clear when their cards leave the DOM.

---

## 6. Migration Guide (legacy → canonical)

| Legacy value                  | Canonical token        |
| ----------------------------- | ---------------------- |
| `--parchment: #f7f3ea`        | `--paper: #FAFAF6`     |
| `--gold: #b8893a`             | `--gold: #A8854A`      |
| `--green: #4ade80`            | success `#3F6E50` / `#ECF3EE` |
| `--yellow: #fbbf24`           | warning `#B4742A` / `#FBF1E3` |
| `--red: #f87171`              | danger `#A33434` / `#FAECEC` |
| `--blue: #60a5fa` (buttons)   | `--oxford: #7A1A2A`    |
| `--ink: #1c1916` (legacy plates) | `--ink: #2C2A26`    |
| `--ink-soft: #4a443d`         | `--ink-soft: #44413B`  |
| `--muted: #7a736a`            | `--muted: #6B665B`     |
| `--rule: #d8d0c4`             | `--rule: #E2DED4`      |
| `--rule-soft: #e8e1d4`        | `--rule-soft: #EEEAE0` |
| `--surface: #fffdf8`          | `--surface: #FFFFFF`   |
| raw `#FAF1E6` (text on accent) | `--paper-on-accent` (`spec/ui.spec` §10.1) |
| `--bg: #1a1a1e` (dark themes) | `--paper: #FAFAF6`     |
| serif without `Spectral`      | `Spectral`-first stack |
| `-apple-system`-first sans    | `Inter`-first stack    |

---

## 7. Standards coverage

Which external standards this system answers to, and where the answer lives.

| Standard | Where | State |
| --- | --- | --- |
| WCAG 2.2 AA | `spec/ui.spec` §10.0 matrix, §10.1–10.16 | every applicable criterion listed; most are `review` — no tool checks them |
| ARIA APG | §10.6 dialogs, §8.4 widget patterns | contracts written; enforced by review |
| Nielsen heuristics | §10.18 | standing rubric, walked per surface review |
| Modular type scale | §4.2 | 1.250 from `--text-lg`; raw px is lint-checked |
| W3C Design Tokens | §3.11 | tier rule; machine export optional |
| Print | §10.15 | contract; AGS is the reference implementation |
| Internationalization | §10.17 | policy; `Intl` migration is tracked debt |
| Performance | §11.7 | budget; nothing measures it in CI |
| Governance | §13 | versioning, deprecation, enforcement tiers |

**Tracked debt from the 2026-12 upgrade** (rules now exist; the tree does
not yet conform): rail and icon tokens not declared in `tokens.css`; legacy
breakpoints `560/650/700/720` still in the shared layer; reduced-motion
guards missing outside `base.css`/`components.css`; no `scroll-padding-top` on
any sticky-chrome surface; KaTeX loaded on every AGS chapter with no math in
the corpus; the Situation modal's hand-rolled date arrays; CI runs no lint
and no audit.

## References

- [`spec/ui.spec`](spec/ui.spec) — normative specification (§3 tokens, §4
  typography, §7 component catalog, §11 implementation conventions).
- [`app/support/ui/css/tokens.css`](app/support/ui/css/tokens.css) — canonical
  token file (single source of truth; the shared `/ui/` layer).
- [`app/support/ui/css/standalone.css`](app/support/ui/css/standalone.css) —
  standalone alias layer (short ink/surface/accent aliases, plate footer).
- [`app/module/ags/static/css/ags.css`](app/module/ags/static/css/ags.css) —
  AGS index and chapter layer (uses the shared tokens; not a token
  source).
