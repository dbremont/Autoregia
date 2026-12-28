# Autoregia UI Specification

> This document establishes the **canonical user-interface standard for every Autoregia sub-project** — the Memory Aid System (MAD), the Personal Keyword Tracking System (PKTS), the Autoregia landing/index pages, and any future tool developed within this workspace.

> Its purpose is **standardization and consistency**: a single visual language, a single design-token vocabulary, and a single component grammar shared across all surfaces, so that any Autoregia tool is instantly recognizable and behaves predictably.

> The reference implementation is **MAD** (`app/module/mad/static/`) for composition. The canonical token file is `app/support/ui/css/tokens.css` (§11.2) — the source of truth for values. This spec wins on intent and `spec/ui.policy.json` wins on enforcement (§11.6); all other sub-projects converge on them.

> **Relation to other specs:** This is the *project-wide* UI layer. Sub-project conceptual/architectural specs live alongside it: [`spec/mad/`](mad/) (MAD foundations & functionality) and [`spec/pkts/`](pkts/) (PKTS client behavior). Where a sub-project spec describes *what* a screen must do, this document specifies *how every screen must look and feel*.
>
> **Normative companions.** [`spec/ui.policy.json`](ui.policy.json) holds the machine-checkable constants (contrast pair matrix, icon set, breakpoints, pointer targets) that `ui_audit.py --lint` enforces; [`app/support/ui/css/tokens.css`](../app/support/ui/css/tokens.css) holds the values. Tie-break: **`tokens.css` wins on values, this spec wins on intent, `policy.json` wins on enforcement** — any disagreement is a bug filed against this spec. `design.md` is the front page and summarizes intent; this spec remains normative.

> **Normative language.** MUST / MUST NOT / SHOULD / MAY follow the RFC 2119-style convention: MUST marks a conformance requirement, SHOULD a reviewed default whose deviation needs a recorded reason (§11.4), and MAY an option.

> **Revision.** 2026-12-22.

---

## 1. Design Philosophy

> The interface should be visually calm, consistent, and minimal, with aesthetics emerging from clarity, hierarchy, and purposeful design rather than decoration.

> The interface follows an elegant, timeless, **Oxford-inspired aesthetic** — `academic journal × private study × fine print craft` — characterized by clarity, restraint, refined typography, balanced composition, and the absence of unnecessary ornamentation.

The Autoregia interface is a **scholarly substrate**, not an application dashboard. It reads as premium print matter brought to the screen: warm parchment, deep binding red, a signature gold hairline, hairline borders, and editorial uppercase labels. Beauty is achieved through *typography, spacing, and composition*. Sanctioned editorial craft — hairline rules, gold terminal/divider marks, ledger accents, and state affordances such as keycap surfaces and awaiting-placeholder stripes — is part of that composition; ornament without hierarchy or state, gratuitous color, and decorative gradients are prohibited.

This register is mandatory across all sub-projects. A dark neon telemetry theme, a saturated marketing palette, or a generic dashboard look are all **out of scope** for Autoregia tools.

---

## 2. UX Guiding Principles

> This when applicable.

| Category                   | Principle                      | Description                                                                                                                              |
| -------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Interaction Model**      | Keyboard shortcuts             | The most relevant actions should be accessible via keyboard, including a command palette, shortcuts, bulk operations, and navigation optimized for power users. |
| **Interaction Model**      | Progressive disclosure         | Expose essential information first; reveal advanced metadata, provenance, diagnostics, and configuration only when needed.               |
| **Interaction Model**      | Command palette everywhere     | Provide one command interface (`Ctrl/Cmd + K`) for all actions and navigation on every application-shell surface. |
| **Data Integrity & Trust** | Validity in the editor         | Surface schema violations, grammar errors, broken references, and enum mismatches inline.                                                |
| **Data Integrity & Trust** | Immutable-by-default model     | Make revisions explicit; keep history and diffs always discoverable.                                                                     |
| **Data Integrity & Trust** | Transparent system state       | Clearly communicate save status, synchronization, validation, and background processing states.                                          |
| **Data Integrity & Trust** | Explainability over magic      | Generated suggestions, automations, and inferences should be inspectable, never opaque.                                                  |
| **Visual Design**          | Sophisticated restraint        | Prioritize typography, spacing, clarity, and composition over decoration.                                                               |
| **Visual Design**          | Whitespace as structure        | Use spacing intentionally to create cognitive grouping and improve scanning.                                                             |
| **Visual Design**          | Semantic color usage           | Colors must communicate meaning (type, status, priority), never serve as decoration.                                                     |
| **Visual Design**          | Consistent visual language     | Maintain predictable patterns, components, iconography, and behaviors across every tool.                                                 |
| **Visual Design**          | Motion with purpose            | Animations should communicate causality, continuity, and state transitions — and must be guarded by `prefers-reduced-motion`.            |
| **Expert User Experience** | Offline-first                  | Self-host fonts and assets; the interface must function without a network.                                                               |
| **Expert User Experience** | Data legibility                | Use tabular figures everywhere data appears; honor a defined reading measure for prose.                                                  |

### 2.1 Semantic surface tones

Cards are white by default. Tints are **semantic**, not decoration, and are
limited to a page's focal material:

| Tone | Treatment | Meaning |
| --- | --- | --- |
| Focal / now | `--oxford-tint`, 3px `--oxford` left rule | the current reading or the page's entry point |
| Editorial / curated | `--gold-tint`, 3px `--gold` left rule; `--gold-ink` for labels, `--rule-gold` for hairlines | material the observer selected or the system singled out |
| Instrument / data | `--color-surface` white | charts, tables, feeds, queues |

- Aim for one focal oxford-tint panel per page. Keep editorial gold to a
  small, deliberate number of surfaces (guideline: one card plus one lead
  item) so it stays an accent, not a theme.
- Text on a tint uses the sanctioned §10.1 contrast pairs (`--ink-1` /
  `--ink-2` by default; `--ink-3` / `--ink-4`, `--gold-ink` and `--oxford`
  where the matrix passes on that tint); `--gold-ink` is for labels, titles,
  captions and pills. Never use `--gold` or `--ink-5` as text.
- Data charts that need precise reading stay on white. The hero's sparkline
  and term field are reading texture and may sit on the focal tint.
- Status tints (`success` / `warning` / `danger` / `info`) remain reserved for
  status. A tinted card must mean something; if it does not, leave it white.

The WOS dashboard is the reference implementation: `wos.css` carries the
focal and editorial tones, and every other card on that surface is an
instrument card.

---

## 3. Design Tokens

All tokens are CSS custom properties defined once in `/ui/css/tokens.css` (§11.2); there are no per-project copies. **Names below are normative** — every Autoregia sub-project must adopt the same token names so components and views are portable. Token *values* are normative for the default (light) theme.

### 3.1 Warm Neutral Ink Ramp

> An 11-step warm-neutral ramp (`--ink-0` → `--ink-10`), from near-black ink to a warm surface, with `--paper` as the page background. This is the backbone of the palette — borders, text, and surfaces are all drawn from it.

| Token        | Hex       | Role                       |
| ------------ | --------- | -------------------------- |
| `--ink-0`    | `#1E1C19` | Headlines (near-black)     |
| `--ink-1`    | `#2C2A26` | Primary text               |
| `--ink-2`    | `#44413B` | Strong secondary           |
| `--ink-3`    | `#5B574E` | Secondary text             |
| `--ink-4`    | `#6B665B` | Tertiary text              |
| `--ink-5`    | `#8C877B` | Control boundary + decorative glyphs (3:1 non-text; never text) |
| `--ink-6`    | `#A7A296` | Hairlines only (decorative) |
| `--ink-7`    | `#C9C4B8` | Hairline (strong)          |
| `--ink-8`    | `#E2DED4` | Borders                    |
| `--ink-9`    | `#EEEAE0` | Light borders              |
| `--ink-10`   | `#F4F1EA` | Surface-warm tint          |
| `--paper`    | `#FAFAF6` | Page background            |
| `--paper-on-accent` | `#FAF1E6` | Text/icons on oxford & ink fills (§10.1) |

### 3.2 Surfaces (tonal layering)

| Token                  | Value            | Use                          |
| ---------------------- | ---------------- | ---------------------------- |
| `--color-bg`           | `--paper`        | Page background              |
| `--color-surface`      | `#FFFFFF`        | Cards, modals (base layer)   |
| `--color-surface-1`    | `#FDFCF8`        | Raised subtle layer          |
| `--color-surface-2`    | `--ink-10`       | Inputs, inset surfaces       |
| `--color-surface-warm` | `#FBF9F4`        | Sidebar, modal footers       |

### 3.3 Borders

| Token                    | Value            |
| ------------------------ | ---------------- |
| `--color-border`         | `--ink-8`        |
| `--color-border-light`   | `--ink-9`        |
| `--color-border-strong`  | `--ink-7`        |
| `--color-border-focus`   | `--oxford`       |
| `--color-border-control` | `--ink-5` (interactive boundary, ≥ 3:1) |
| `--color-border-control-hover` | `--ink-4` (hover boundary, deeper and ≥ 3:1) |

### 3.4 Text

| Token                     | Value      |
| ------------------------- | ---------- |
| `--color-text`            | `--ink-1`  |
| `--color-text-secondary`  | `--ink-3`  |
| `--color-text-muted`      | `--ink-4`  |

`--ink-5` (`#8C877B`) is 3.42:1 on paper: **never readable text**. It is the
control boundary (`--color-border-control`, 3:1 non-text, WCAG 1.4.11) and the
tint for decorative glyphs, disabled glyphs and hairlines. `--color-text-muted`
resolves to the AA-passing `--ink-4` step. There is no second faint alias.

**State layers:** `--color-state-hover` (`--color-surface-2`) ·
`--color-state-selected` (`--oxford-tint`) · `--color-state-pressed` (`--oxford-bg`).

### 3.5 Oxford Accent (library binding red)

> The single brand accent. Used for primary actions, focus rings, selection, and active navigation. Deepened from a classic library binding red.

| Token                   | Value            |
| ----------------------- | ---------------- |
| `--oxford`              | `#7A1A2A`        |
| `--oxford-deep`         | `#641020`        |
| `--oxford-bright`       | `#962030`        |
| `--oxford-tint`         | `#F4E8EA`        |
| `--oxford-bg`           | `#FAF1F2`        |
| `--color-accent`        | `--oxford`       |
| `--color-accent-hover`  | `--oxford-deep`  |
| `--color-accent-light`  | `--oxford-tint`  |
| `--color-accent-bg`     | `--oxford-bg`    |

### 3.6 Signature Gold Rule

> The editorial divider. Marks active states, stat-card accents, detail headers, and editorial rules. Never used for primary affordances.

| Token                | Value            |
| -------------------- | ---------------- |
| `--gold`             | `#A8854A`        |
| `--gold-soft`        | `#C7A972`        |
| `--gold-tint`        | `#F6EFE1`        |
| `--gold-ink`         | `#7C5C22`        |
| `--rule-gold`        | `--gold-soft`    |
| `--color-gold`       | `--gold`         |
| `--color-gold-light` | `--gold-tint`    |
| `--color-gold-ink`   | `--gold-ink`     |

**Categorical chart slots:** `--chart-1` `#4F6B7A` · `--chart-2` `#8F6A2E` · `--chart-3` `var(--plum)` (`#5C4E78`) · `--chart-4` `#4A7C6F` are the only category-series palette (each ≥ 4.5:1 on paper/surface; dedicated values, never aliases of `--gold`, `--ink-5` or status tokens) and are kept separate from domain semantic tokens (§7.11). `--plum` (`#5C4E78`) is the shared primitive for `--class-identity` and `--chart-3`.

`--gold-ink` (`#7C5C22`) is the only gold sanctioned **as text** — 5.88:1 on
paper and ≥ 5.15:1 on both editorial tints (gold-tint 5.38, oxford-tint 5.15);
the base `--gold` (3.28:1) stays a rule/icon/border accent.

### 3.7 Semantic Status Colors

| Token                    | Hex       | Meaning                |
| ------------------------ | --------- | ---------------------- |
| `--color-success`        | `#3F6E50` | Healthy / confirmed    |
| `--color-success-light`  | `#ECF3EE` | Success surface        |
| `--color-warning`        | `#B4742A` | Caution / pending      |
| `--color-warning-light`  | `#FBF1E3` | Warning surface        |
| `--color-warning-ink`    | `#8F5A1E` | Warning **text** on the warning tint (5.15:1) |
| `--color-danger`         | `#A33434` | Error / blocked        |
| `--color-danger-light`   | `#FAECEC` | Danger surface         |
| `--color-info`           | `#3F6092` | Neutral informational  |
| `--color-info-light`     | `#EAEFF6` | Info surface           |

### 3.8 Domain-Specific Color Maps

These encode record/model semantics. They are **semantic, not decorative** — a status badge must use its status color; a priority badge must use its priority color.

**Status:** `--status-active` `#2D6A4F` · `--status-draft` `--ink-4` · `--status-pending` `--color-warning-ink` · `--status-blocked` `--color-danger` · `--status-completed` `--color-info` · `--status-archived` `--ink-4` · `--status-scheduled` `--color-info` · `--status-cancelled` `--color-danger`.

**Priority:** `--priority-critical` `--oxford` · `--priority-high` `--color-warning-ink` · `--priority-medium` `--gold-ink` · `--priority-low` `--ink-4`.

**State Class:** `--class-internal` `--oxford` · `--class-external` `--color-success` · `--class-social` `--color-info` · `--class-reflective` `--gold-ink` · `--class-identity` `--plum` · `--class-knowledge` `--status-active` · `--class-task` `--color-warning-ink` · `--class-environmental` `--color-success`.

Every value above is the one in `tokens.css` — text-bearing badges never use
`--ink-5`, `--gold` or `--color-warning` (all below 4.5:1); those remain
non-text accents only.

### 3.9 Geometry, Shadows, Motion, Z-index

**Radii** — *architectural, intentionally sharp* to read as classic craft:
`--radius-xs` `2px` · `--radius-sm` `3px` · `--radius-md` `5px` · `--radius-lg` `7px` · `--radius-xl` `10px` · `--radius-pill` `999px`. Border weight: `--hairline` `1px`.

**Shadows** — multi-layer ambient elevation (ink-tinted, never pure black):
`--shadow-sm`, `--shadow-md`, `--shadow-lg`, `--shadow-xl`, and `--ring-focus` `0 0 0 3px rgba(122,26,42,0.16)`.

**Motion** — easing vocabulary:
`--ease-out-expo` `cubic-bezier(0.16,1,0.3,1)` · `--ease-out-soft` `cubic-bezier(0.25,0.8,0.4,1)` · `--ease-spring` `cubic-bezier(0.34,1.4,0.64,1)`; transition shorthands (duration + easing): `--transition-fast` `110ms var(--ease-out-soft)`, `--transition-normal` `200ms var(--ease-out-soft)`, `--transition-slow` `360ms var(--ease-out-expo)`.

**Z-index layers:**
`--z-dropdown` `100` · `--z-sticky` `200` · `--z-overlay` `300` · `--z-modal` `400` · `--z-palette` `500` · `--z-toast` `600`.

**Scrims:** `--scrim-modal` `rgba(28,26,23,0.42)` · `--scrim-drawer` `rgba(30,28,25,0.30)`.

**Controls, targets & row density:** `--control-h-sm` `28px` · `--control-h-md` `32px` ·
`--control-h-lg` `40px` · `--control-h-search` `34px` (44px under `pointer: coarse`) ·
`--target-min` `24px` (44px under `pointer: coarse`) ·
`--row-h-default` `44px` · `--row-h-instrument` `34px` · `--row-h-compact` `30px`.

### 3.10 Theming

The system is **light-only by design** — the register is paper, and a dark
theme would be an alien theme (§11.4). Two consequences are normative:

- `html { color-scheme: light; }` on every surface, so form controls,
  scrollbars and carets do not follow the OS into dark mode.
- No surface branches on `prefers-color-scheme`. A future theme would be a
  token-set swap under `[data-theme]`, never a per-surface override.

### 3.11 Token tiers

Four tiers, one direction of reference:

| Tier | Example | May reference |
| --- | --- | --- |
| primitive | `--ink-4`, `--gold`, `--space-4`, `--text-lg`, `--control-h-md`, `--icon-md`, `--row-h-default` | nothing |
| semantic | `--color-text-muted`, `--color-border`, `--color-surface` | primitives |
| alias (plates) | `--muted`, `--rule`, `--surface`, `--serif` | semantic (family aliases may use the primitive `--font-*` families — there is no semantic family tier) |
| component | illustrative only — `--card-pad` if and when a component declares one (none are currently instantiated) | semantic |

Rules: a component token never references another component token; a surface
never hard-codes a raw value where a semantic token exists — the `--ink-*`
steps named in §3.1/§10.1 are the sanctioned semantic text values and may be
referenced directly; aliases live only in `standalone.css`; a component token
is declared beside the component that owns it. The shared control, icon, row
and type scales are base primitives in `tokens.css`, not component tokens.
Component tokens are introduced when a value recurs across components and no
semantic token expresses it — not speculatively. A
machine-readable export in the W3C Design Tokens format (`$value` / `$type`)
is generated from `tokens.css` and checked by lint; the css file remains the
source of truth.

---

## 4. Typography

### 4.1 Type Families

> Self-hosted and offline-first. No web-font CDNs. All fonts are OFL/IBM licensed and committed once in the shared layer under `app/support/ui/fonts/` (served at `/ui/fonts/`).

| Token             | Stack                                                            | Role                                  |
| ----------------- | ---------------------------------------------------------------- | ------------------------------------- |
| `--font-display`  | `'Spectral', serif` | Headlines, titles, long-form editorial prose, editorial IDs |
| `--font-body`     | `'Inter', sans-serif` | UI chrome, UI body copy, labels, controls, metadata |
| `--font-mono`     | `'DM Mono', monospace` | Identifiers, timestamps, keyboard hints, numeric data |

Only these three families are committed to `/ui/fonts/`. Platform fallbacks
(`-apple-system`, `Segoe UI`, `Roboto`, `SF Mono`, `Consolas`, `Georgia`, …)
are not part of the type system; the only fallback is the generic family.

### 4.2 Type Scale & Roles

Eleven size steps live in `/ui/css/tokens.css` (the primitive tier):
**10 · 11 · 12 · 13 · 14 · 16 · 20 · 24 · 31 · 39 · 49 px**. They are
hand-tuned per role, not one ratio — the display range widens at `--text-lg`
(20) and `--text-xl` (24) by design, the way Material's title/headline roles
do. **A role is the default unit surfaces use**: family + size + leading +
tracking + weight, shipped as `.type-*` classes in `base.css`. The compact
control/search step `--text-sm` and the `h4` step `--text-lg` are sanctioned
primitive sizes for dense controls and headings (they intentionally have no
`.type-*` role class); use a role rather than recombining the other
primitives:

| Role | Class | Size | Leading | Tracking | Weight | Family |
| --- | --- | --- | --- | --- | --- | --- |
| display | `.type-display` | `--text-4xl` | 1.10 | -0.02em | 400 | display |
| headline | `.type-headline` | `--text-3xl` | 1.20 | -0.02em | 500 | display |
| title | `.type-title` | `--text-2xl` | 1.20 | -0.02em | 500 | display |
| subtitle | `.type-subtitle` | `--text-xl` | 1.35 | -0.01em | 500 | display |
| prose | `.type-prose` | `--text-md` | 1.60 | 0 | 400 | display |
| body | `.type-body` | `--text-md` | 1.60 | 0 | 400 | body |
| body-sm | `.type-body-sm` | `--text-base` | 1.50 | 0 | 400 | body |
| caption | `.type-caption` | `--text-2sm` | 1.40 | 0 | 500 | body |
| label | `.type-label` | `--text-xs` | 1.40 | 0.16em | 500 uppercase | body |
| micro | `.type-micro` | `--text-2xs` | 1.40 | 0.04em | 500 | mono |

Surfaces select a role by hierarchy, not by HTML tag: page title = headline
(or title in dense views), section = subtitle, card = title. Base styles map
raw `h1`/`h2`/`h3` elements to the default steps shown in the size table;
that mapping is not a second role system. `--text-sm` is the compact
control/search and dense-panel body step — long-form editorial prose uses
`.type-prose`; UI body copy uses `.type-body` or `.type-body-sm`.

| Token          | Size        | ≈px | Role                          |
| -------------- | ----------- | --- | ----------------------------- |
| `--text-2xs`   | `0.625rem`  | 10  | Keycaps, folio micro-text     |
| `--text-xs`    | `0.6875rem` | 11  | Labels, eyebrow               |
| `--text-2sm`   | `0.75rem`   | 12  | Dense labels, table meta      |
| `--text-sm`    | `0.8125rem` | 13  | Compact controls, search (fine pointers) |
| `--text-base`  | `0.875rem`  | 14  | Body (root control size)      |
| `--text-md`    | `1rem`      | 16  | Body lead                     |
| `--text-lg`    | `1.25rem`   | 20  | h4                            |
| `--text-xl`    | `1.5rem`    | 24  | h3                            |
| `--text-2xl`   | `1.953rem`  | 31  | h2                            |
| `--text-3xl`   | `2.441rem`  | 39  | h1 / headline · stat values   |
| `--text-4xl`   | `3.052rem`  | 49  | Display / hero                |

Token names are not a strict size ranking between `--text-sm` and `--text-md`: the order is `--text-sm` (13) < `--text-base` (14, body-sm) < `--text-md` (16, body/prose) < `--text-lg` (20, h4). Read the table, not the suffix.

**Normative rule (policy P-04):** every `font-size` uses a `--text-*` token.
The only sanctioned exceptions are fluid display type via `clamp()` (with
token steps as its bounds), relative `em` inside rendered prose (inline code,
markdown bodies — it scales with its parent), print styles using physical
`pt` (P-04), and third-party vendored css. Other raw `px`/`em`/`rem` font-sizes
in first-party css are a conformance error, enforced by `ui_audit.py --lint`.

**Type floor (policy P-05).** 12px (`--text-2sm`) is the minimum for
secondary/UI text; 11px (`--text-xs`) is reserved for labels and eyebrows;
10px (`--text-2xs`) only for folios, keycaps, and metadata set in mono.
Nothing readable is set below 10px — the 9px step is retired. Print styles
may use physical `pt` sizes for the paper measure; screen surfaces never do.

### 4.3 Leading, Tracking, Measure

- **Leading:** `--leading-display` `1.10` (display) · `--leading-tight` `1.20` (headings) · `--leading-snug` `1.35` · `--leading-caption` `1.40` · `--leading-normal` `1.50` (secondary) · `--leading-relaxed` `1.60` (body/prose).
- **Tracking:** `--tracking-tight` `-0.02em` (display) · `--tracking-snug` `-0.01em` · `--tracking-normal` `0` · `--tracking-ui` `0.02em` · `--tracking-wide` `0.04em` · `--tracking-wider` `0.08em` · `--tracking-widest` `0.16em`.
- **Measure:** `--measure` `64ch` · `--measure-narrow` `52ch` — prose columns never exceed the reading measure. On index plates (`.index-plate` on `main.notebook`), the hero standfirst quote and plain intro paragraphs (`p` without a class) share one modular text measure — `max-width: calc((100% + var(--space-4)) * 2 / 3 - var(--space-4))` (two card columns) at ≥1240px where the card grid is 3 columns, and `max-width: 100%` below — in natural left-aligned single-column flow separated from the full-rail instrument grid by whitespace only. This modular text measure is the sanctioned exception to the single-column `--measure` cap for index lead-in prose; body prose elsewhere remains capped at `--measure`.

### 4.4 Typographic Conventions

- Headings use `--font-display`, weight 500, `--leading-tight`, `--tracking-tight`, color `--ink-0`; display is weight 400 at `--leading-display`.
- UI body copy uses `--font-body` at `--text-md`, `--leading-relaxed`; long-form editorial prose uses the `.type-prose` role (`--font-display` at `--text-md`, `--leading-relaxed`).
- **Tabular figures everywhere data appears** — `font-variant-numeric: tabular-nums` on tables, chart values/labels, KPI and stat values, `code`, `.detail-id`, `.folio`, `.data-num`, `.text-mono`, and all timestamp/ID displays.
- **Editorial eyebrow** — `.eyebrow`: uppercase (never synthesized small-caps — none of the three families ships an `smcp` feature), `--text-xs`, weight 600, `--tracking-widest`, `--gold-ink`. Used as a section label above titles. Stat/KPI labels use weight 600 with `--tracking-wider`; `.type-label` is the 500-weight role.
- OpenType features enabled globally: `kern`, `liga`, `calt`, `common-ligatures`.
- Selection: `::selection { background: --oxford-tint; color: --oxford-deep; }`.
- **Wrapping** — headings `text-wrap: balance`; prose, ledes, card summaries and excerpts `text-wrap: pretty`. Never `nowrap` on prose that can wrap; dates and numeric table columns may stay unbroken.
- **Prose links** — links inside prose containers (`.type-prose`, `.measure`, `.policy-body`, `.doc-body`, `.md-body`, `.scratch-doc` — never bare `p a`/`li a`, which would bleed into navigation lists) carry a gold hairline underline (`text-decoration-color: --rule-gold`, `text-underline-offset: 3px`), deepening to `--oxford` on hover, so they are not distinguished by colour alone (WCAG 1.4.1).
- **Hanging punctuation** — prose roles/containers declare `hanging-punctuation: first`; browsers that support it hang opening marks into the margin, others ignore it gracefully.
- **Optical sizing** — left at the default (`auto`); no surface pins it. If a
  variable optical-size face is adopted, it is enabled here, not per surface.
- **Numerals** — tabular figures on data (above); old-style figures only on
  running prose numbers, never in a table or a stat.

---

## 5. Spacing & Layout

### 5.1 Spacing — 4/8 Spacing Scale

**Rule:** the shared layer's css uses the `--space-*` scale exclusively —
raw px padding/margin there is a conformance error (hairlines, 1–2px optical
tweaks, and border widths excepted). Tool-owned css draws spacing from the
same scale, reserving raw px for layout-specific geometry (grid tracks,
min-widths); those deltas are review-checked. Document plates keep their
layout px and snap 4/8-multiples opportunistically.

This is a **spacing scale, not a typographic baseline grid**: the leadings in
§4.3 are ratios and are not snapped to a baseline. A prose surface that wants
a true baseline sets `line-height` to a multiple of `4px` (e.g. `24px` on
16px prose) and aligns block spacing to it.

| Token        | rem / value | px |
| ------------ | ----------- | -- |
| `--space-0`   | `0`        | 0 |
| `--space-px`  | `1px`      | 1 |
| `--space-0-5` | `2px`      | 2 |
| `--space-1`  | `0.25rem` | 4  |
| `--space-2`  | `0.5rem`  | 8  |
| `--space-3`  | `0.75rem` | 12 |
| `--space-4`  | `1rem`    | 16 |
| `--space-5`  | `1.25rem` | 20 |
| `--space-6`  | `1.5rem`  | 24 |
| `--space-8`  | `2rem`    | 32 |
| `--space-10` | `2.5rem`  | 40 |
| `--space-12` | `3rem`    | 48 |
| `--space-16` | `4rem`    | 64 |
| `--space-20` | `5rem`    | 80 |
| `--space-24` | `6rem`    | 96 |

All paddings, margins, gaps, and grid gutters must be drawn from this scale.

### 5.2 App Shell Layout

| Token               | Value    | Role                        |
| ------------------- | -------- | --------------------------- |
| `--sidebar-width`   | `268px`  | Persistent left navigation  |
| `--header-height`   | `58px`   | Sticky top header           |
| `--content-max`     | `1200px` | Max content column          |

The canonical **application shell** is a two-column CSS grid: a sticky header spanning both columns, a warm-toned left sidebar, and a scrolling main content region. This shell is normative for full application surfaces (MAD, PKTS, WOS, CTES and their peers).

```
┌──────────────────────────────────────────────┐
│  Header (brand · search · primary actions)    │  z-sticky
├──────────────┬───────────────────────────────┤
│              │                                │
│  Sidebar     │       Main content             │
│  (warm)      │       (paper, reading measure) │
│              │                                │
└──────────────┴───────────────────────────────┘
```

**Brand lockup.** `.brand-wordmark` carries the instrument name in one line.
When that name would overflow the left column (`--sidebar-width` minus the
header's `--space-6` padding and the monogram), the classifying word moves to
a second line as `.brand-kind` (`--text-2xs` / 10px mono, uppercase, `--ink-3`), so the lockup stays inside the
aside's edge instead of running across the sidebar rule. The markup opts in:
a wordmark containing `.brand-kind` stacks (`.brand-name` on top, `.brand-kind`
beneath); a wordmark without one renders unchanged.

**Shared shell (standard v2).** The shell is **one implementation**, served
from `/ui/css/layout.css` + `/ui/css/components.css` + `/ui/css/views.css`.
A tool's own css carries only its deltas and views — never a second copy of
the header, sidebar, colophon, card, table or empty-state rules. The shared layer owns those rules; tool css is intentionally tool-specific
(PKTS tab bar, GIS search glyph, AOOS header/help, per-tool views).
`/ui/css/shell.css` is loaded after `responsive.css` and before optional
`aside.css`; it carries the shared refinements that must win over any delta:
the KPI ledger, the quiet nav state, empty-state voice and chart containment.
`search.css` loads last when the surface carries a search control (§11.2).
The two compact instrument shells (ACMS, CSS) keep a scoped sidebar/dashboard
layout in an additive tool sheet alongside the shared layout, components,
views and responsive layer; they share the same token, focus, keyboard and
command-palette contracts and do not fork tokens or components.

**Responsive contract.** Below `980px` the shell becomes a single column:
header, a horizontal scrollable nav strip (the sidebar's links, group labels
hidden), main, footer. Below `760px` the header wraps and search takes its own
row. Every grid child declares `min-width: 0`; tables scroll inside their card
rather than clipping; no surface may exceed the viewport width at
320/390/768/1024/1280/1440. The shared layer for this is
`/ui/css/responsive.css`, loaded after tool CSS and before `shell.css`.

### 5.3 Rails, Content Grids & Breakpoints

**Rails.** A surface's content column uses one of three rails; an ad-hoc
`max-width` is a conformance error.

| Token           | Value    | Use                                              |
| --------------- | -------- | ------------------------------------------------ |
| `--rail-narrow` | `680px`  | manuscript / detail columns, prose-only surfaces |
| `--rail`        | `960px`  | module default — readers, indexes                |
| `--rail-wide`   | `1200px` | app shells (`--content-max`), instrument dashboards |

The non-app-shell plates use the rails as follows; nav, main and footer share
the same edge in every row:

| Surface | Rail |
| --- | --- |
| Hub/index plates: `/`, `/ate/`, `/pks/`, `/gwob/`, `/docs.html`, `/ags/` index, `/ate/tool/market-research/` | `--rail-wide` |
| Reading/document plates: `/about.html`, AGS policy chapters | `--rail` |
| Manuscript/detail columns | `--rail-narrow` |

Historic ad-hoc plate widths (944 / 1120 / 1240px) are retired on those
surfaces; a new surface picks a token. A page has **one left edge and one
right edge**: if one region widens (an index, a dashboard band), nav, main
and footer widen together. The three rail tokens are declared in
`tokens.css`; an ad-hoc page-rail `max-width` is a conformance error.
Component dimensions (modals, command palette, scratchpad, fields) are not
page rails and carry their own fixed widths.

**Breakpoints (policy P-09).** A closed list, mirrored in
`spec/ui.policy.json` — no other width may appear in a first-party media
query (a `+1px` companion for `min-width` is allowed):
**360 · 480 · 640 · 760 · 900 · 980 · 1100 · 1240** — mirroring
`spec/ui.policy.json`. `1240` collapses optional right-hand detail rails and
inspector panels (for example GSS's details rail), `1100` collapses the
minimap rail, `980` collapses the app shell, `900` collapses content grids,
`760` wraps the header, `640` is the single-column phone layout, `480`/`360`
are small-phone steps. The shared layer is on the list; any off-list width
in a first-party stylesheet, page or JS `matchMedia` fails the lint.

Grid utilities: `.grid-2`, `.grid-3`, `.grid-4` (responsive, collapsing at 900px and 640px). Manuscript/detail columns — and detail views inside an app shell — center within `--rail-narrow` (680px); a reading/document plate takes `--rail` at the page edge and constrains its prose to `--measure`. Content padding scales down at 980px; below 980px the sidebar becomes a horizontal scrollable nav strip (the shell becomes a single column), and below 640px content grids collapse to a single column.

### 5.4 Right aside (minimap)

The **minimap** is the right edge of the page chrome: a 52px rail of mini
apps — small, always-available windows onto running sub-systems — and a 360px
panel that opens beside it. It belongs to the shared layer
(`/ui/css/aside.css` + `/ui/js/aside.js`), never to a surface; any page — app
shell or standalone plate — opts in with one empty element.

| Token           | Value   | Role                               |
| --------------- | ------- | ---------------------------------- |
| `--aside-strip` | `52px`  | Rail width, reserved on `<body>`   |
| `--aside-panel` | `360px` | Panel width, overlays content      |

```
┌────────────────────────────────┬─────┬────┐
│  page                           │panel│ ◉ │
│  nav · content · footer stop    │ 360 │ ◎ │  z-sticky
│  at the rail                    │     │ ✎ │
└────────────────────────────────┴─────┴────┘
```

**Contract.**

- The rail runs the full viewport height at the right edge; its left hairline
  is the page's right edge. At ≥1100px `body.has-minimap` reserves
  `--aside-strip`, so nav, content and footer stop at the rail — a page keeps
  one left edge and one right edge (§5.3).
- The panel **overlays** content and never reflows it. It starts below the
  header (`--header-height`) so its head sits on the page's first content row,
  and it is the only region allowed to cover the reading measure.
- One tile is expanded at a time. The panel remembers the last mini app in
  `sessionStorage` and reopens on the next plate within the session; Esc, the
  close control, or a second click on the tile closes it, returning focus to
  the control that opened it. Opening moves focus into the panel; a
  session-restored panel does not steal focus.
- A tile is a `button` with `aria-controls` + `aria-expanded`, its name in
  `aria-label`. The hairline hint on hover/focus duplicates that accessible
  name (`aria-hidden`, never an `aria-describedby` target), is dismissible
  with Esc and hoverable (WCAG 1.4.13), and is not a `::after` pseudo-element.
- A tile may carry **one** badge: a count (`99+` cap) in `--color-danger`,
  mono tabular. A badge is attention, never a label or a status word.
- Below 1100px the rail collapses to one floating button (`--shadow-md` pill,
  bottom-right) and the panel becomes a full-height drawer over a scrim; the
  mini apps render as a tab row across the drawer's top. The drawer is modal:
  the background is inert, Tab cycles the drawer chrome and body, focus is
  trapped inside, and the page behind does not scroll while it is open.
- The panel is a `dialog` named by its heading. Its `aria-modal` follows the
  breakpoint: `false` beside the rail, `true` in the drawer.
- Every mini app paints its last good state from cache before refreshing, then
  refreshes on open. First paint uses skeleton rows, never a bare `Reading…`
  line. Empty, error and stale states are explicit; an error offers Retry.
- Automatic refresh runs only while the panel is open and the document is
  visible. A repaint preserves scroll position and the focused control by its
  `data-focus-key`; it never silently moves focus.
- Mutating actions are optimistic and **scoped to the rows rendered in the
  panel** unless the label says otherwise. Scoped actions send only the ids of
  rendered rows (`Visible seen`, `Acknowledge 8 shown`), never `all: true`.
  The explicit **All seen** action in World Observation is the one intentional
  exception: it sends `{ "all": true }` to mark every unread arrival. The rows
  leave immediately, the count and badge decrement by exactly that many, the
  button becomes busy with `aria-busy`/`aria-disabled` (not `disabled`, so
  focus stays), and a persistent live region announces the result. A failed
  request restores the previous rows/count/badge and says nothing changed.
- Scope labels are explicit: `Visible seen` / `All seen` / `Acknowledge 8
  shown`; accessible labels include the row counts. The panel never implies
  that older unseen items were included unless the user chooses `All seen`.
- Busy controls keep focus; success uses a confirmed label; row actions move
  focus to the next row action, then the bulk action. A panel-local
  `role="status" aria-live="polite"` region survives repaints.

**Mini apps.** Situation (`/api/situation`), World Observation
(`/wos/api/notifications`, badged with unread arrivals), Actions (AOOS), Cluster
Status (ACMS unacknowledged incidents, badged), Work Session (AOOS start-popover structure: borderless Title; mini timeline with `start → end · elapsed`, progress rail and 60-minute ticks; Subject Action autocomplete combobox with inline chips, filtered unselected dropdown, keyboard ↑/↓/Enter/Esc/Tab and Backspace-remove; scrollable session-log timeline; icon-only footer actions — New plus Start/Pause/Resume — with hover titles/aria labels; auto-saved edits, no Save/Stop/Restart; New completes the live session and resets; status pill with dot in the panel header; uses `/aoos/api/sessions/active`, `/aoos/api/actions`, `/aoos/api/sessions/start|stop`, `/aoos/api/sessions/<id>`, `/aoos/api/sessions/<id>/pause|resume`), Capture (`POST /mad/api/records`; three labeled fields — Title, Type, Details — with Type defaulting to `Idea`, and no recent-captures list). Each renders
lazily on first open and keeps its own DOM, so a draft survives switching
apps. A mini app is a window, not a second implementation: it shows the first
screen and links out to the full surface for the rest. Every path lives in the
shared JS — a plate under `prefix_assets.py` would have `"/api/…"` rewritten.

---

## 6. Iconography

> Icons are drawn from the **Lucide** monoline set: 1.6px stroke, 24px grid, rounded line caps/joins. **No Unicode glyphs or emoji** may substitute for an icon.

Icons are rendered via a tool-local custom element (for example `<mad-icon name="…">`) backed by the shared self-hosted icon registry (`/ui/js/icons.js`). Icon color inherits `currentColor` so icons tint with their context; meaningful glyphs render at full opacity so token contrast holds (§10.1). Decorative glyphs may use reduced opacity and are marked `aria-hidden`.

**Sizes (policy P-07).** One 4px-grid set, declared in `tokens.css` and
mirrored in `spec/ui.policy.json`: `--icon-2xs` `12px` (dense inline glyphs) ·
`--icon-sm` `16px` (controls, chips, table cells) · `--icon-md` `20px` (nav,
buttons, card marks) · `--icon-lg` `24px` (standalone action tiles,
empty-state marks) · `--icon-xl` `32px` (hero / empty-state marks). Stroke
scales with the box in Lucide's 24-grid; the optical target is ~1.6px at
16px. Any other size is a conformance error — the lint scans both `size="N"`
attributes and JS `icon(name, N)` calls; zero off-grid values remain. Inline SVG is acceptable on document plates
and read-only modules; app shells use the registry.

---

## 7. Component Catalog

> The shared component catalog is normative for surfaces that load it: every **app-shell** surface reproduces these components with identical names, tokens, and behaviors. On the shared layer they live in one `components.css` file (plus `/ui/css/command-palette.css` for the overlay class), which app shells load and document plates do not (§11.2). Document plates follow the same visual grammar in page-local classes (§7.2).

### 7.1 Buttons

`.btn` (base, inline-flex, `--radius-md`, `--transition-fast`).
Variants: `.btn-primary` (Oxford fill, cream text, lift on hover), `.btn-secondary` (surface fill, hairline border), `.btn-ghost` (transparent, surface-2 on hover). Sizes: `.btn-sm`, `.btn-lg`. Icons inside buttons use the shared icon element at `--icon-sm` (16px) or `--icon-2xs` (12px); any larger step belongs to a standalone action tile, not a control.

`.btn-icon` — 32×32 square icon button on fine pointers (transparent → surface-2 on hover), used for close/overflow actions; on coarse pointers its box lifts to `--target-min` (44px). `.btn-secondary` draws its border with `--color-border-control` (≥ 3:1). Control heights are minimums (`min-height: var(--control-h-*)`), drawn from `--control-h-sm/md/lg` (`28 / 32 / 40px`).

### 7.2 Cards

`.card` — surface fill, hairline border, `--radius-lg`, `--space-5` padding. Interactive cards (`a.card`, `button.card`, `.card.is-interactive`) deepen their border to `--color-border-strong` and gain `--shadow-sm` on hover; `:focus-visible` uses an Oxford border and the same shadow; `:active` resets the shadow. Static reading cards stay still. Sub-parts: `.card-header`, `.card-body`, `.card-footer`. Standalone document plates do not load `components.css`; they mirror this card grammar in page-local classes built from the same tokens (§11.2).

`.record-card` — list-item card with a left status/type accent stripe (`::before`), hover lift + accent border, used for record/entity rows.

### 7.3 Badges & Tags

Status/priority/type pills (`--radius-pill`, uppercase `--text-2sm`, tinted background + semantic text color, drawn from the §3.8 maps). Tags must **always** be colored by their semantic category, never chosen for decoration. Status is carried by text as well as tint (WCAG 1.4.1); a colour swatch is never the only cue.

### 7.4 Form Controls

Inputs/selects: `--color-surface` background, `--color-border-control` border (≥ 3:1, WCAG 1.4.11 — `--color-border` is for dividers only), `--radius-md`, `--text-md` (16px) text so mobile browsers do not zoom on focus, focus state switches to an Oxford border + mandatory 2px Oxford focus outline with `--ring-focus` glow. `.tag-input-container` for multi-value token input. `.form-group` / labels in `.eyebrow` style; `.form-hint` (`--text-2sm`) never replaces a label. `.form-error` and the form-level `.error-summary` implement the validation contract (§8.4): errors use `aria-invalid="true"` on the field, `aria-describedby` to the message, and the summary receives focus on submit and links to the first invalid field. Checkboxes/radios use `accent-color: var(--oxford)`.

**Search control.** Search fields are a single shared standard component, never a per-surface fork: `.search-field` (wrapper with a 16px `.search-icon`, `<input type="search">`, optional `.search-clear` and shortcut hint) or bare `input.search-input` for toolbar filters. Geometry on fine pointers: `--control-h-search` (34px) tall, `--radius-md`, `--color-surface` background, `--color-border-control` hairline, `--text-sm` compact text, Oxford focus border + mandatory focus outline with `--ring-focus`; hover deepens to `--color-border-control-hover` (`--ink-4`). Under `@media (pointer: coarse)` it behaves like every other input — 44px target (`--target-min`) and 16px text (`--text-md`) so touch browsers do not zoom. Styles live only in `/ui/css/search.css` (loaded last per §11.2); pages and tools set layout width only and delete local search-control skins.

### 7.5 Modal & Overlay

`.modal-overlay` — fixed inset, ink-tinted scrim (`var(--scrim-modal)`), blur+saturate backdrop-filter (disabled under `prefers-reduced-transparency: reduce`), `fadeIn` entrance. `.modal` — `--radius-xl`, `--shadow-xl`, sticky header, optional sticky footer on warm surface, `max-height: min(85vh, 85dvh)` and `overscroll-behavior: contain`, `modalIn` entrance. Closes on `Esc` and scrim click. Dialogs implement the APG focus contract (§10.6): focus in → trap → `inert` background → restore to invoker.

### 7.6 Command Palette

`.cmd-palette-overlay` (`z-palette`) → `.cmd-palette` (580px, top-anchored). Fuzzy search input, grouped results (`.cmd-group-label` uppercase headers at `--text-xs`), `.cmd-result-item` with gold left-border active state, optional `.cmd-result-shortcut` keycap. Opened globally by `Ctrl/Cmd + K`. A hairline-topped hint row at the bottom of the palette carries the navigation keycaps (`↑↓ navigate · ↵ open · esc close`) injected by the shared behaviour in `/ui/js/ui.js`; the search row closes on a 64px `--rule-gold` terminal like the panel mastheads. **Mandatory on every application-shell surface** (MAD, PKTS, PWTS, WOS, GIS, AOOS, LOOP, ACSMS, CTES, GCAL, SARL, SOPCS, ACMS, CSS, GSS); ACMS and CSS use compact palettes built on the shared `/ui/css/command-palette.css` component with the same Ctrl/Cmd + K and dialog contract. The lint fails if an app shell lacks a palette. The palette is a labelled `role="dialog"` with the §10.6 focus contract (focus enters, is trapped, background is `inert`, and focus is restored to the invoker on close). Its search input follows the §8.4 combobox contract: `aria-expanded` + `aria-controls` on a `role="listbox"` of `role="option"` rows, with `aria-activedescendant` tracking the active result while focus stays in the input. An empty query or empty result set shows an explicit empty state (§15), and result counts are announced in a polite live region.

### 7.7 Scratchpad / Quick Capture

`.scratchpad-overlay` (`z-modal`) → `.scratchpad` (640px, top-anchored, `max-height: 85dvh`, `overscroll-behavior: contain`), a compact labelled capture form built from `.scratch-field` groups — every field carries a visible `<label>` (a placeholder is never the label); controls draw `--color-border-control` and 16px text, and the Details textarea uses the Spectral measure. The MAD reference carries Title, optional Tags (`@tag` combobox) and Details; simpler quick-note surfaces use one labelled textarea. Opened by `Ctrl/Cmd + Shift + N`. The overlay is a labelled `role="dialog"` implementing the §10.6 focus contract; `Esc` closes it without clearing the draft.

### 7.8 Stat Cards & Empty States

`.stat-card` — a compact in-panel summary tile: surface + hairline + a 2px `--rule-gold` left accent (`::after`); `.stat-value` in `--font-display` `--text-3xl`, tight line-height and tracking, tabular; `.stat-label` uppercase muted at `--text-xs`, weight 600, `--tracking-wider` tracking. It never forms a page-level metric row: those use the KPI ledger (§7.11) instead of a wall of stat cards.

`.empty-state` — centered, muted, seated by a short `--rule-gold` rule, with an italic Spectral headline and constrained lede; inline/table-cell empties stay left-aligned in the same editorial voice. Every collection view must define its empty state. Shared loading placeholders use the neutral `.skeleton` / `.skeleton-row` shimmer in `/ui/css/views.css` — paper tones, never gold.

### 7.9 Keycaps & Toasts

`.kbd` / `.kbd-hint` — mono, gradient surface, 2px bottom border to read as a physical key; used to surface keyboard shortcuts inline.

`.wm-toast` (or generic toast) — fixed bottom-right, `--ink-0` fill, cream text, a 2px `--rule-gold` left rule (`--paper-on-accent` for status fills), `--z-toast`, fade+slide entrance, polite live region for status and assertive for errors. `AUTOREGIA.toast(msg, {persistent: true})` keeps an error visible until dismissed; hover/focus must never hide a live status unexpectedly.

### 7.10 Editorial Details

`.detail-header` uses a 2px `--rule-gold` bottom border. `.detail-section h4` labels are uppercase, `--gold-ink`, `--tracking-widest`. `.sidebar-colophon` closes the sidebar with a gold rule + italic display title + a quiet mono meta line (surface/context label — never counters, live status or build meta, §7.11). These editorial flourishes are what distinguish the Autoregia register from generic dashboards and are mandatory.

### 7.11 Editorial Composition (standard v2)

- **Page masthead.** Every application view opens with one masthead grammar:
  optional eyebrow (`.eyebrow`: uppercase `--font-body` at `--text-xs`, weight 600,
  `--tracking-widest`, `--gold-ink`), a display title in the headline role
  (`--font-display`, `--text-3xl`, weight 500), optional lede, and actions on the right. It closes
  on a hairline with a 64px `--rule-gold` terminal at the left edge; below
  640px the title drops to `--text-2xl` and actions stack. Shared views use
  `.content-header`; tool-local mastheads (`.ov-masthead`, `.acms-masthead`,
  `.css-masthead`) mirror the same rule rather than inventing a second
  grammar (dense `.is-compact` variants may omit the closing rule). When present,
  the eyebrow names the page's context or section in plain language — never
  internal architecture codes (such as "Component A") — and does not merely
  repeat the H1; pages within a module use a consistent set of context labels.
- **KPI ledger.** A page's headline numbers are a ruled row, not a wall of
  cards: value in `--font-display` (`--text-3xl`), tight leading and display
  tracking, tabular; label at `--text-xs` in `--font-body`, weight 600,
  `--tracking-wider` uppercase, `--color-text-muted`; delta/meta in mono. Hairline
  separators only; no per-metric border or shadow. The WOS overview strip
  (`.ov-stats` without `.is-ledger`/`.is-compact`), the AOOS overview stats row,
  and the ACMS/CSS stats rows use this same ledger; `.ov-kic`,
  `.ix-stat-icon` and `.ov-stat-ic` icon tiles are legacy ornament still present
  in older views — remove them as those surfaces are touched and never add new
  ones. Cards
  are reserved for interactive units and compact in-panel stat tiles; page-level
  metric rows never use cards. Dates in ledger figures stay unbroken
  and scale down to fit rather than wrap.
- **Empty-state kit.** A collection with no data shows a one-line italic
  Spectral headline, one sentence of *why* in italic Spectral at
  `--leading-relaxed` within `--measure-narrow`, and where applicable one
  primary action, seated by a short `--rule-gold` rule. Tool-local empties
  (`.acms-empty`, `.css-empty`, `.tools-empty`) share that editorial voice,
  while table-cell empties stay left-aligned. Panels collapse to their
  content height — a blank dashboard never reserves five empty rectangles —
  and empty charts show italic copy over a dashed baseline instead of
  reserving a chart's height.
- **Editorial table.** One table component: captions are Spectral italic `--text-sm` `--color-text-muted`; empty-body rows (`.is-empty`) centre an italic message; rows size from content plus `--space-*` padding, never a fixed `height` (§10.12); row-based list instruments take the density tokens — `--row-h-default` (44px) editorial, `--row-h-instrument` (34px) for instrument tables, `--row-h-compact` (30px) on small screens — as `min-height`. Hairline row rules,
  2px `--color-border-strong` head rule, numeric columns right-aligned and tabular, dates
  and IDs in mono, hover `--color-state-hover` with a `--transition-fast` row
  background transition. Columns degrade by priority (tags → date →
  description) and the table scrolls inside its card before it ever clips.
  Sortable headers carry `aria-sort` on the `<th>` and a real `<button>`
  inside it; selectable rows carry a real checkbox/radio in a selection
  cell (or `aria-selected` when the table uses `role="grid"`); the table has a
  `<caption>` or an adjacent heading + `aria-labelledby`; the scroll
  wrapper sets `overscroll-behavior: contain`.
- **Plate footer.** `.plate-footer` — full-bleed 1px `--rule` top border,
  separated from the content above by `--space-16` (64px), content on the
  navbar's `.wrap` rails, 12px mono in `--muted`; 60px tall on document
  plates. Pin it to the bottom on short pages via a flex-column page with
  `main { flex:1 }`, never by overriding the top separation with
  `margin-top:auto` or padding-only borders. The left `Autoregia` home link is optional: keep it
  only where the footer already carries that home lockup (or it genuinely
  helps); never inject it just to fill the slot. The right side carries
  useful navigation only — `About`, `Docs`, or a page-specific useful
  link — and stays right-aligned when there is no left item. Never put
  counters, live status, build meta or page-name sentences in a footer.
  Every standalone plate uses this one pattern; centered and floating
  footers are retired.
- **Reading prose.** Rendered markdown (`.policy-body`, `.doc-body`, `.md-body`, `.scratch-doc`) shares one editorial grammar: blockquotes set in italic Spectral `--text-md` with a 2px `--gold-ink` left rule; `hr` is a centred 64px `--rule-gold` terminal; list markers use `--gold-ink`; prose tables sit on white with hairline borders; external links carry an `.ext-link-mark` external-link icon and a visually hidden “(opens in a new tab)” note from the shared markdown renderer (`/ui/js/md.js`). Internal relative and fragment links never open a new tab.
- **Chart grammar.** Bars 10–12px, direct
  labels in a fixed gutter, no category rainbow; status hues are reserved for
  status. Static chart cards never gain a hover shadow; empty charts collapse
  rather than holding empty space. Category series draw from the four
  dedicated chart tokens `--chart-1` … `--chart-4` (defined in `tokens.css`,
  each ≥ 3:1 on paper and surface, deliberately separate from domain status /
  class tokens) and a surface with more than four series
  folds the tail into “Other” and says so in the card note rather than
  drawing a folded bar that can outrank the leader. Donut and ring charts
  always pair with a legend and never place labels on the ring. SVG charts carry `role="img"` and a data-bearing
  `aria-label`. Colour is bound through `data-*` CSS hooks, never hex in JS.

### 7.12 Component state matrix

The shared catalog implements default, hover, focus-visible, active, disabled,
busy (`aria-busy`), and selected/expanded (`aria-pressed` / `aria-expanded`) in
`components.css`; a module that re-invents a control mirrors them.
Every interactive catalog component declares the applicable states of this
matrix — an undeclared state is an unstyled state. The lint verifies the
shared catalog declares them; component-level coverage is review-checked.

| State | Treatment |
| --- | --- |
| default | rest |
| hover | border/ink one step deeper and interactive cards gain `--shadow-sm`; never a layout shift or lift on reading surfaces |
| focus-visible | 2px Oxford ring, 2px offset (§8.3) — always, never removed |
| active | accent-deep border; no transform on reading surfaces |
| disabled | `--ink-5` glyphs, a `--color-text-muted` label (still ≥ 4.5:1), `aria-disabled`, default cursor — the state is visible on text-only controls too |
| loading | in-place spinner or skeleton, `aria-busy`; the element keeps its width |
| selected | accent or gold left rule; tint stays within the §2.1 semantic budget; table-row selection uses an inset Oxford rule |

Links and cards-as-links are the documented exemption: they carry hover,
focus-visible and active only — no disabled, busy or selected states. Reading
surfaces never lift; instrument surfaces may (§9).

### 7.13 Right aside (minimap)

Placement, focus, caching, refresh and action-scoping contracts live in §5.4;
this table is the class-level component inventory.

| Part | Class | Spec |
| --- | --- | --- |
| mount | `.minimap[data-minimap]` | empty `aside` with `aria-label`; the runtime builds the rest |
| rail | `.minimap-strip` | 52px column, `--paper`, hairline `--color-border` left, tiles from the header down |
| tile | `.minimap-tile` | 32×32 (`--control-h-md`) button on fine pointers (lifts to `--target-min` 44px on coarse pointers), `--icon-lg` registry glyph in `--ink-3`; hover `--oxford` on `--oxford-tint`; expanded `--oxford-deep` + `2px --gold` inset left rule |
| tooltip | `.minimap-tooltip[aria-hidden]` | visual duplicate of the tile's accessible name in mono `--text-2xs`, paper + hairline; shown on hover/focus, Esc dismisses, hoverable; never on the drawer's tab row; not the accessible name or an `aria-describedby` target |
| badge | `.minimap-badge` | `--color-danger`, `--text-2xs`, tabular, pill, `99+` cap |
| panel | `.minimap-panel` | `role="dialog"` (`aria-modal` follows breakpoint), `--aside-panel` wide, `--paper`, hairline left, `--shadow-lg`, offset by `--header-height` |
| head | `.minimap-panel-head` | mini app name as an `h2` in mono `--text-xs` `--tracking-widest` `--gold-ink`, optional header status pill, close control right (target-min) |
| status | `.minimap-panel-status` | header pill beside the close control: app status (counts/active state) or transient `Loading` / `Updating…` / `Error`; no in-body loading labels or section counts |
| live | `.mm-live` | visually hidden `role="status" aria-live="polite"` region outside the repainted body |
| body | `.minimap-panel-body` | one per mini app, `--space-3` / `--space-4` padding, first child top margin 0, scrolls, `overscroll-behavior: contain`; `aria-busy` while loading/acting |
| foot | `.minimap-panel-foot` | persistent footer bar for external destinations (`Open WOS →`, `Open ACMS →`, `Open the brief →`, `Open AOOS →`), right-aligned, metadata-driven from the app registry; hidden for apps without one |
| skeleton | `.mm-skeleton` | first paint: shimmer rows only (motion-guarded); no in-body loading label |
| row | `.mm-row` | Row title (`--font-display`, `--text-base`, weight 400, `--leading-snug`, `--ink-1`) + Meta role (mono `--text-2xs`, weight 400, uppercase, `--tracking-wider`, muted, tabular), hairline separated; links underline their title on hover; no bold/muted row variants |
| body copy | `.mm-reading`, `.mm-empty`, `.mm-error`, `.mm-ws-log-msg`, `.mm-ws-opt-type`, `.mm-capture-state` | Inter `--text-sm`, weight 400, `--leading-normal`; empty/option-empty italic, errors warning ink |
| empty | `.mm-empty` | Inter italic `--text-sm` `--color-text-muted` — a panel is never silently blank |
| error | `.mm-error` + `.mm-linkbtn` | Inter `--text-sm` warning ink with an inline Retry action; stale content stays visible while updating |
| section label | `.mm-ws-sec-label`, form labels | editorial eyebrow: Inter `--text-xs`, weight 600, uppercase, `--tracking-widest`, `--gold-ink` |
| meta | `.mm-row-meta`, `.mm-foot`, `.mm-ws-mini-top`, `.mm-ws-rail-ticks`, `.mm-ws-sec-count`, `.mm-ws-chip`, `.mm-ws-opt-id`, `.mm-ws-log-time` | DM Mono `--text-2xs`, weight 400, uppercase, `--tracking-wider`, muted, tabular |
| button | `.mm-btn` | Inter `--text-sm`, weight 500, sentence case (no mono/uppercase), `--radius-md`, `--control-h-md` min-height; quiet variant oxford on tint |
| link action | `.mm-foot-link`, `.mm-linkbtn` | Inter `--text-sm`, weight 500, sentence case, oxford, underline on hover |
| form control | `.mm-capture` fields, `.mm-ws-combo-input` | Inter `--text-md` (16px), `--leading-normal`, `--color-border-control` hairline, `--radius-md`, muted placeholder (no italic), Oxford focus + `--ring-focus` |
| work-session title | `.mm-ws-title` | Row title: Spectral `--text-base`, weight 400, `--leading-snug`, `--ink-1`; chips/times/IDs use the Meta role |
| fab | `.minimap-fab` | below 1100px only; 44px pill, `--paper`, `--shadow-md`; `aria-expanded` mirrors the panel |
| scrim | `.minimap-scrim` | drawer only, `var(--scrim-drawer)`, click to close; background is inert and page scroll is locked while open |

The rail is chrome, not content: it takes no surface tint, and the only gold it
carries is the expanded tile's rule and the panel's eyebrow. States follow
§7.12; the panel animates in under `prefers-reduced-motion` guard only.
All mini apps use the semantic token names (`--font-display`, `--font-body`,
`--font-mono`) directly — never the document-plate aliases (`--serif`,
`--sans`, `--mono`, `--rule`, `--muted`, `--surface`), because app shells do not
load `standalone.css`. Typography stays in the Autoregia register: display
serif for titles, Inter for UI labels, controls, buttons and body copy, DM
Mono only for identifiers, timestamps, counts and keyboard/meta micro-text.
Every mini app uses only the minimap component roles — chrome, row title,
body, label, meta — mapped to the §4.2 primitives (display serif for row
titles, Inter for UI labels, controls and dense body copy, DM Mono for
identifiers, timestamps, counts and keyboard/meta micro-text), with no
per-app font families, sizes or weights; raw font sizes and literal font
stacks are not used.

---

## 8. Interaction Model

### 8.1 Keyboard Shortcuts

A baseline set every application surface must honor (tool-specific actions may extend it):

| Shortcut               | Action                         |
| ----------------------- | ------------------------------ |
| `Ctrl/Cmd + K`          | Open Command Palette           |
| `Ctrl/Cmd + Shift + N`  | Quick Capture (Scratchpad)     |
| `N`                     | New primary entity / record    |
| `Esc`                   | Close modals / palette         |
| `Enter` (in palette)    | Select first / active result   |
| `↑` / `↓` (in palette)  | Navigate results               |
| `/`                     | Focus global search            |

**Shortcut guards (WCAG 2.1.4):** single-character shortcuts are inert while
an editable element has focus, and never fire with Ctrl/Cmd/Alt/Shift held —
they must not shadow platform shortcuts (§10.2).

**Palette scope:** `Ctrl/Cmd + K` is required on every application-shell surface (§7.6); the palette reuses the shared
`/ui/css/command-palette.css` grammar. Active navigation links carry
`aria-current="page"` (or `"location"` for in-page section rails).

### 8.2 Progressive Disclosure

Essential metadata first; advanced sections collapse (`.meta-section` with chevron). Long detail renders within a reading-measure manuscript column; diagnostics, provenance, and configuration are hidden behind disclosure or modals.

### 8.3 Focus Conventions

`:focus-visible` renders a 2px Oxford outline, `2px` offset, `--radius-xs`. Inputs additionally gain the `--ring-focus` glow. Focus is always visible and always Oxford-tinted.

### 8.4 Widget patterns (APG)

Beyond dialogs (§10.6), these patterns are in use and are specified here so
no surface re-invents them:

| Pattern | Contract |
| --- | --- |
| combobox (autocomplete search fields) | input `role="combobox"` where suggestions exist, `aria-expanded`, `aria-controls` → listbox; options `role="option"` + `aria-selected`; the active option is carried by `aria-activedescendant` while focus stays in the input; ↑/↓ move, Enter selects, Esc closes, Tab closes; the panel is dismissible, hoverable, persistent (§10.13). A plain search control (§7.4) stays a native `<input type="search">` without combobox semantics |
| disclosure (contents rails, meta sections) | native `<details>`/`<summary>` preferred, or a real `<button aria-expanded aria-controls>`; never both nested; a chevron icon, never a `+`/`−` glyph (§6); `open` may be set from the viewport at load only |
| tabs | `role="tablist"` / `tab` / `tabpanel`; roving tabindex; ←/→ move, Home/End jump; only the selected tab is in the tab order |
| listbox | single-select lists: `role="listbox"` + `role="option"`; selection follows focus only when the list is the primary control |
| menu (overflow actions) | `role="menu"` + `menuitem`; ↑/↓ move, Esc closes and returns focus to the trigger; never used for navigation |
| tooltip (`role="tooltip"`) | trigger has `aria-describedby` pointing at the tooltip; shown on hover/focus, dismissed with Esc without moving the pointer, hoverable, and persistent until dismissed or blur (§10.13); never relied on as the only accessible name; the shared `.tooltip` style follows this contract, while the minimap's visual hint duplicates the tile's accessible name and stays `aria-hidden` (§5.4, §7.13) |
| data table | `<caption>` (or `aria-labelledby` on the table); `<th scope="col">` / `scope="row"`; sortable `<th aria-sort="ascending\|descending">` contains a real `<button>` naming the sort; numeric cells `.num` + tabular; row selection uses a real checkbox/radio in a selection cell (or `aria-selected="true"` only when the table uses `role="grid"`); scroll wrapper `.data-table-scroll` is focusable if it scrolls and sets `overscroll-behavior: contain`; result count live region (`role="status"`) |
| form validation & error summary | every field has a visible label; required fields marked in text (`Required`) not colour alone; on submit, an `.error-summary` (`role="alert"`, `aria-labelledby`) lists each error as a link to the field and receives focus when errors exist; each invalid field has `aria-invalid="true"` and `aria-describedby` pointing at its `.form-error` message; activating a summary link moves focus to its field; errors must name what failed, why, and what to do next; never clear user input |
| pagination / filter bar | `.filter-bar` uses native buttons in a labelled group (`aria-label` or `fieldset`/`legend`); active filter uses `aria-pressed="true"` or `aria-current="page"` for pager; the result count and current range are a polite live region; pager buttons are `min-height: var(--target-min)`; at the ends they use `aria-disabled="true"` (keeping focus) rather than the `disabled` attribute; filters never trigger navigation on change without an explicit Apply or immediate result update announced in the live region |

A surface that implements one of these without its contract is
non-conformant, however it looks.

---

## 9. Motion

- **Entrance:** `fadeIn` (scrim/overlay reveal) uses `--ease-out-soft`; `slideUp`, `fadeInUp`, `modalIn`, `paletteIn` (content and panel entrances) use `--ease-out-expo` — 120–360ms.
- **Staggered reveals:** `.animate-in` + `.delay-1` … `.delay-5` (50ms steps) for list/dashboard entrance.
- **Micro-interactions:** button hover lift (`translateY(-1px)`), card shadow growth, link-arrow nudge on hover, chevron rotate on disclosure — all `--transition-fast`.
- **Guard:** all non-essential animation is disabled under `@media (prefers-reduced-motion: reduce)` (`.animate-in`, `.modal` → `animation: none`).
- **View switches:** `.view.active` enters with a 4px rise and fade (`viewIn`, `--ease-out-expo`), guarded by the global reduced-motion rule.

**Principles.** (1) Motion explains a change — an element appearing, moving
or changing state — and never runs for decoration. (2) Reading surfaces stay
still: no entrance animation on prose or on an index of documents; instrument
surfaces may stagger list entry (`.animate-in`, 50ms steps). (3) One easing
per intent: `--ease-out-expo` for content and panel entrances,
`--ease-out-soft` for state changes and scrim/reveal fades,
`--ease-spring` only for a control being thrown. (4) Nothing travels
more than ~24px and nothing lasts longer than `--transition-slow`.

**Guard placement.** The universal reduced-motion guard lives once in
`base.css` (app shells) and once in `standalone.css` (document plates)
(`animation-duration`/`transition-duration` 0.01ms, delays 0s); the lint
fails if either guard is missing. A tool surface that loads neither file
must not animate.

---

## 10. Platform & Accessibility

> **Normative baseline: WCAG 2.2 AA** (W3C), the **ARIA Authoring Practices
> Guide (APG)** for the widget patterns in §7, and standard usability
> heuristics (Nielsen). Conformance is judged per surface; deviations are
> tracked under the §11.4 policy.

### 10.0 Conformance matrix (WCAG 2.2 AA)

"WCAG 2.2 AA" is a checklist, not a slogan. Every A/AA criterion that applies
to this system is listed with the rule that satisfies it and how it is
checked. `lint` = `ui_audit.py --lint`, which
reads `spec/ui.policy.json`; `docs` = `ui_audit.py --docs` (design.md ↔
ui.spec ↔ tokens.css ↔ policy.json reconciliation); `audit` = the browser
pass (overflow, console errors, widths 320–1440); `review` = human review at
PR time.

| Criterion | Rule | Check |
| --- | --- | --- |
| 1.1.1 Non-text content | §10.5 — icon-only controls `aria-label`; decorative icons `aria-hidden`; informative SVG `role="img"` + label | review |
| 1.2.1 Audio-only and video-only (prerecorded) | N/A — no prerecorded audio/video is part of the product surface | review |
| 1.2.2 Captions (prerecorded) | N/A — no prerecorded audio/video is part of the product surface | review |
| 1.2.3 Audio description or media alternative (prerecorded) | N/A — no prerecorded audio/video is part of the product surface | review |
| 1.2.4 Captions (live) | N/A — no live audio/video is part of the product surface | review |
| 1.2.5 Audio description (prerecorded) | N/A — no prerecorded audio/video is part of the product surface | review |
| 1.3.1 Info and relationships | §10.5 — landmarks, real heading order, `<label for>`, table headers/scope | review |
| 1.3.2 Meaningful sequence | §10.5 — DOM order matches reading order | review |
| 1.3.3 Sensory characteristics | §7.3 / §10.5 — instructions never rely on shape, colour, size or position alone; status has text + icon/label | review |
| 1.3.4 Orientation | §10.7 — portrait and landscape both usable | audit |
| 1.3.5 Identify input purpose | §10.17 — `autocomplete` on personal-data inputs | review |
| 1.4.1 Use of colour | §7.3 / §10.1 — colour is never the only carrier of meaning; badges, charts, queues and states pair tint with text, label or rule | review |
| 1.4.2 Audio control | N/A — no auto-playing audio | review |
| 1.4.3 Contrast (minimum) | §10.1 — sanctioned pairs; gold text is `--gold-ink` | lint |
| 1.4.4 Resize text | §10.7 — 200% text resize/zoom without loss; root uses tokens | audit (widths) + review (zoom) |
| 1.4.5 Images of text | §4.4 — text is text; no rasterized labels | review |
| 1.4.10 Reflow | §10.7 — 320px, no page-level horizontal scroll | audit |
| 1.4.11 Non-text contrast | §10.1 / P-03 — control boundaries and meaningful graphics ≥ 3:1 | lint |
| 1.4.12 Text spacing | §10.12 — no fixed-height text containers | review |
| 1.4.13 Content on hover or focus | §10.13 — dismissible, hoverable, persistent | review |
| 2.1.1 Keyboard | §10.2 — every action operable | review |
| 2.1.2 No keyboard trap | §10.2 / §10.6 — Tab and Esc always reach or leave; modal focus restored | review |
| 2.1.4 Character shortcuts | §10.2 — inert in editable targets; never with Ctrl/Cmd/Alt/Shift | review |
| 2.2.1 Timing adjustable | §10.8 / §10.14 — auto-updating instruments expose pause; transient toasts are status messages, persistent for errors; no action is time-limited | review |
| 2.2.2 Pause, stop, hide | §10.8 — auto-updating instruments expose a pause control; motion respects `prefers-reduced-motion` | review |
| 2.3.1 Three flashes or below threshold | N/A — no flashing content | review |
| 2.4.1 Bypass blocks | §10.10 — skip link on every page | lint + review |
| 2.4.2 Page titled | §10.5 — meaningful `<title>` | review |
| 2.4.3 Focus order | §8.3 / §10.6 — DOM order, modal trap, `inert` background, no programmatic focus jumps | review |
| 2.4.4 Link purpose (in context) | §10.5 — link text or `aria-label` names the destination | review |
| 2.4.5 Multiple ways | §12 / §8.1 — navigation, search, command palette and indexes provide more than one route to pages | review |
| 2.4.6 Headings and labels | §10.5 — headings describe their section; labels describe purpose | review |
| 2.4.7 Focus visible | §8.3 / §10.3 — Oxford ring on every interactive element | lint + review |
| 2.4.11 Focus not obscured (minimum) | §10.11 — `scroll-padding-top` wherever chrome is sticky | review |
| 2.5.1 Pointer gestures | N/A — no multipoint or path-based gestures | review |
| 2.5.2 Pointer cancellation | §10.6 — activations trigger on up-event (native buttons), can be aborted, and no essential action fires on down-event | review |
| 2.5.3 Label in name | §10.16 — visible label contained in the accessible name | review |
| 2.5.4 Motion actuation | N/A — no device-motion or user-motion input | review |
| 2.5.7 Dragging movements | §10.7 — any drag/resize/reorder affordance has a single-pointer button/click alternative (move/rotate controls, keyboard nudge); none is drag-only | review |
| 2.5.8 Target size (minimum) | §10.4 — ≥ 24×24 fine pointer, 44×44 coarse (`--target-min`), spacing prevents mis-hits | lint + audit + review |
| 3.1.1 Language of page | §10.5 — `lang` on `<html>` | review |
| 3.1.2 Language of parts | §10.17 — `lang` on passages in another language | review |
| 3.2.1 On focus | §8.3 / §10.6 — focus never triggers a change of context | review |
| 3.2.2 On input | §8.4 / §10.8 — changing a value never submits or navigates without warning; filters announce results | review |
| 3.2.3 Consistent navigation | §12 — chrome repeats in the same place per archetype | review |
| 3.2.4 Consistent identification | §7 — same component name and behaviour everywhere | review |
| 3.2.6 Consistent help | §10.16 — About/Docs in one place per archetype | review |
| 3.3.1 Error identification | §10.8 / §8.4 — failures name the field and what failed | review |
| 3.3.2 Labels or instructions | §10.5 / §7.4 — a placeholder is never the label; hints are programmatic | review |
| 3.3.3 Error suggestion | §10.8 / §8.4 — errors say what to do next | review |
| 3.3.4 Error prevention (legal, financial, data) | §10.6 / §8.4 — destructive or irreversible data actions confirm in-app, name consequence, offer undo where domain allows, and never lose user input | review |
| 3.3.7 Redundant entry | §10.16 — forms reuse previously supplied information instead of asking again; multi-step flows carry values forward | review |
| 3.3.8 Accessible authentication | §10.17 — no cognitive test; OAuth/password managers are the pattern | review |
| 4.1.2 Name, role, value | §10.5 / §8.4 — APG contracts (§7, §10.6) | review |
| 4.1.3 Status messages | §10.14 — `role="status"` / `aria-live`, no focus steal | review |

Criteria not applicable to an Autoregia surface are listed explicitly as
N/A and must be revisited if a surface introduces audio, video, motion
input or flashing content. The matrix is reviewed whenever a surface adds
a new interaction type.

### 10.1 Contrast (WCAG 1.4.3, 1.4.11)

The normative pair matrix is **data**: `spec/ui.policy.json` `contrast.pairs`
(text pairs at ≥ 4.5:1, non-text pairs at ≥ 3:1, including the raised,
warm-chrome and tinted surfaces). `ui_audit.py --lint` checks every pair against
`tokens.css`; a pair used in a component that is not in the matrix is a
conformance bug to file, never an exception to invent.

- Body text ≥ **4.5:1** against its background; text ≥ 24px (or ≥ 18.66px
  bold) ≥ **3:1**; UI component boundaries and meaningful graphics ≥ **3:1**.
- On `--paper` / `--color-surface` the text steps are `--ink-1` (13.69 /
  14.32:1), `--ink-3` (6.88 / 7.20), and `--ink-4` (5.46 / 5.71); the same
  steps are checked on `--color-surface-2`, `--color-surface-1`,
  `--color-surface-warm`, `--oxford-tint`, `--gold-tint` and `--oxford-bg`.
  `--ink-0` is checked on every text surface, and `--oxford-deep` on
  `--oxford-tint` / `--oxford-bg`; `--paper-on-accent` is checked on both
  `--oxford` and its `--oxford-deep` hover fill, and on the danger, success
  and ink fills (below). `--class-identity` is checked on paper and surface
  (via the shared `--plum` primitive).
- **Control boundaries** use `--color-border-control` (`--ink-5`: 3.42 on
  paper, 3.58 on surface, 3.17 on inset). `--color-border` (ink-8, 1.28:1 on
  paper) is a divider only and never the boundary of an interactive control.
- `--ink-5` and `--ink-6` are never readable text; `--ink-5` is the control
  boundary and decorative glyph tint.
- `--gold` (`#A8854A`, 3.28:1) is a **non-text accent** (rules, borders,
  icons); gold text uses `--gold-ink` (`#7C5C22`, 5.88:1 on paper, 5.38 on
  gold-tint, 5.15 on oxford-tint).
- Warning text on `--color-warning-light` uses `--color-warning-ink`
  (`#8F5A1E`, 5.15:1); the base warning (`#B4742A`, 3.67:1 on paper) is a
  surface/icon color only.
- Text on accent fills uses `--paper-on-accent` — 9.35:1 on `--oxford`, and
  passing on `--oxford-deep`, `--color-danger`, `--color-success` and
  `--ink-0`/`--ink-1` (the sanctioned fill pairs in `policy.json`); never
  inline an ad-hoc hex.
- `ui_audit.py --lint` re-checks the full matrix on every run.

### 10.2 Keyboard (WCAG 2.1.1, 2.1.4)

- Every action is reachable and operable by keyboard; no focus traps —
  Tab and Esc can always move focus out.
- Single-character shortcuts (§8.1: `N`, `/`) must (a) be **inert while
  focus is in any editable target** (input, textarea, select,
  contenteditable), and (b) **never fire when Ctrl/Cmd/Alt/Shift is held** —
  modifier combinations must not shadow user-agent or platform shortcuts
  (copy, print, reload).
- The §8.1 baseline is mandatory on every app shell; tool-specific
  shortcuts are documented in the command palette.

### 10.3 Focus visibility (WCAG 2.4.7)

The §8.3 Oxford ring is mandatory on **every** interactive element — links,
buttons, palette rows, cards-as-links, chips, close buttons. Removing the
outline (`outline: none`) without an equivalent visible indicator is a
violation.

### 10.4 Target size (WCAG 2.5.8)

Pointer targets — icon buttons, chips, keycap-like pills, modal close
buttons — are at least **24×24 CSS px**, spaced so adjacent targets cannot
be mis-hit. The floor is the token `--target-min`: 24px on fine pointers and
**44px** under `@media (pointer: coarse)` (policy P-08), which gives
dense desktop chrome and touch compliance from one declaration. Controls size
from `--control-h-sm/md/lg` (28 / 32 / 40px on fine pointers; all lift to
44 / 44 / 48px on coarse pointers); chips and keycaps carry a 24px hit area
via padding and negative margin. On coarse pointers shared buttons, inputs,
selects, textareas, navigation rows and minimap tiles meet `--target-min`; an
icon-only control also needs a 44px minimum width. Inputs lift to 16px text
(`--text-md`), including the shared search control (§7.4).

### 10.5 Names, roles, labels (WCAG 1.1.1, 1.3.1, 3.3.2, 4.1.2)

**Charts.** ECharts canvas charts load `/ui/js/charts.js` immediately after
the library; it enables ECharts' `aria` option so every chart exposes a
generated description of its series. Chart axis labels use `--ink-4` (AA) and
never drop below 11px mono; all other chart text (data labels, tooltips)
respects the 10px JS floor checked by the lint.

- Icon-only controls carry `aria-label` (a `title` is the floor, not the
  pattern); decorative icons are `aria-hidden`.
- Every input has a programmatic label (`<label for>` or `aria-label`) —
  placeholder text alone is not a label.
- Informative SVGs (diagrams, charts) get `role="img"` + `aria-label`; the
  landing control-loop plate is the in-repo pattern.
- Landmarks: `<main>` on every page, `<nav>` for navigation, and the `<header>` / `<footer>` landmarks supplied by the page's archetype (§12); every page has `lang` and a meaningful `<title>`.

### 10.6 Dialogs & destructive actions (APG; heuristics: error prevention, user control)

- Modals follow the **APG dialog pattern**: `role="dialog"` +
  `aria-modal="true"` + accessible name; focus moves into the dialog on
  open, is trapped while open, and **returns to the invoking element** on
  close; `Esc` and scrim click close (§7.5). While a **modal** dialog is open,
  the background page is made `inert` by the shared helper and restored on close
  so Tab and assistive technology cannot escape the top-most dialog. The
  modal fits the dynamic viewport (`85dvh` with a `vh` fallback) and contains
  its own scroll (`overscroll-behavior: contain`).
- Non-modal dialogs — for example the minimap panel beside the rail
  (§5.4, §7.13) — use `role="dialog"` + accessible name + `aria-modal="false"`,
  do not make the background `inert`, and close on `Esc` with focus restored to
  the control that opened them. Only the minimap drawer below 1100px is modal
  and takes the full modal contract.
- Nested dialogs stack in open order: only the top-most dialog handles Esc
  and Tab; background inertness is restored once the last dialog closes.
- Native `confirm()` / `alert()` / `prompt()` are **not permitted** in
  product flows. Destructive actions use the in-app modal: an explicit
  statement of consequence and a clearly-marked destructive button; prefer
  undo (toast) where the domain allows.

### 10.7 Reflow, zoom & touch input (WCAG 1.4.4, 1.4.10, 1.3.4)

Usable at 200% zoom and at 320px CSS width without loss of content or
page-level horizontal scroll; wide data tables scroll inside a scoped
container, never the page chrome. Both portrait and landscape orientations
remain usable. Shell and modal heights use `dvh` with a `vh` fallback where
browser chrome would otherwise clip the bottom of the surface.

Text inputs, selects and textareas render at `--text-md` (16px) — including
under `@media (pointer: coarse)` — so iOS Safari does not zoom the page on
focus; the shared search control (§7.4) is the one fine-pointer exception,
keeping its compact `--control-h-search` (34px)/`--text-sm` geometry until
`@media (pointer: coarse)` lifts it to `--target-min` (44px) and 16px text. On coarse pointers inputs
meet `--target-min` (44px) and 16px text. Other inputs use
`min-height: var(--control-h-md)` where they are not inline text, so they
remain `min-height` containers under §10.12 text-spacing overrides.
Dragging is never the only way to resize, rotate or reorder: provide
single-pointer controls or keyboard nudge in addition to any drag gesture.

### 10.8 Async feedback, validation & errors (heuristics: visibility of system status)

HTTP failures render a branded error surface (404 / 403 / 405 / 500) with
the same paper/oxford tokens as the rest of the system; `/api/` paths return
JSON (`{error, status}`) instead of HTML. The shared error handler is
installed on the root app and every mounted sub-app (`app/app.py`).

Every asynchronous surface renders **loading**, **empty** (§7.8), and
**error** states — never a silent blank. Optimistic updates are reverted
visibly on failure. Errors are persistent until the user dismisses them:
`AUTOREGIA.toast(..., {persistent: true})` or an in-form `.error-summary`.
Auto-updating instruments expose a pause/stop control (WCAG 2.2.2); transient
toasts are status messages, persistent for errors, and no action is
time-limited.

Form validation follows §8.4: on submit, when errors exist, an
`.error-summary` (`role="alert"`) receives focus and lists links to each
invalid field; every invalid field gets `aria-invalid="true"` and
`aria-describedby` pointing at its `.form-error`; messages state what
failed, why and what to do next; user input is never cleared. Changing a
value never triggers a navigation or context change without warning.

### 10.9 Retained platform rules

- **Offline-first:** fonts are self-hosted once in `/ui/fonts/` and icons are
  in the shared registry; no runtime CDN dependencies for core UI.
- **Light `color-scheme`:** `base.css` and `standalone.css` declare
  `color-scheme: light` on `html` so native controls, scrollbars and form
  widgets stay on the editorial palette even when the OS is in dark mode.
  There is no dark theme.
- **Reduced motion:** respected (§9).
- **Reduced transparency:** the paper-grain overlay (`body::before`) is
  hidden and every backdrop blur (`[class$="-overlay"]`, `.modal-overlay`,
  `.cmd-palette-overlay`, `.scratchpad-overlay`, `.minimap-scrim`) is
  disabled under `@media (prefers-reduced-transparency: reduce)`.
- **High contrast:** `prefers-contrast: more` deepens `--color-border-control`
  (to `--ink-4`), `--color-border` and `--color-text-muted` in `tokens.css`; no
  surface re-declares those overrides.
- **Forced colors:** `forced-colors: active` hands control and divider
  boundaries to the platform palette (`CanvasText`); component rules in
  `base.css` and `standalone.css` add badge borders, underlines and a
  `Highlight` focus ring.
- **Data legibility:** tabular figures on all numeric data (§4.4); reading
  measure enforced on prose.

### 10.10 Bypass blocks (WCAG 2.4.1)

Every page's first focusable element is a skip link to its main region
(e.g. `<a class="skip-link" href="#main">`), visually hidden until focused.
The target `<main>` carries a matching id and `tabindex="-1"` so focus
actually lands there; the literal id may differ (e.g. `#mainContent`) as long
as the skip link and target match.

Implemented: the shell and plate layers style `.skip-link`, every page in
`app/` carries it as the first body element, and the lint fails a page without
one.

### 10.11 Focus not obscured (WCAG 2.4.11)

Sticky chrome must never cover a focused element. Any surface with a sticky
header, rail or bar sets

```css
html { scroll-padding-top: calc(var(--header-height) + var(--space-4)); }
```

and anchored targets carry an equal `scroll-margin-top`. Both shared layers
set this rule (`base.css`, `standalone.css`), so shells and plates inherit
it without per-surface declarations. Below `760px` the header and plate nav
wrap to a second row; both layers raise `scroll-padding-top` to
`calc(var(--header-height) + var(--control-h-search) + var(--space-8))` so
the wrapped chrome still cannot cover a focused target. Document plates keep
`.topnav` at
`--header-height` (58px) or override `scroll-padding-top` to their own nav
height; a taller nav may not leave focused targets obscured.

### 10.12 Text spacing (WCAG 1.4.12)

Layouts must survive the user overrides line-height 1.5, letter-spacing
0.12em, word-spacing 0.16em, paragraph spacing 2em. Rule: text containers use
`min-height`, never a fixed `height`; single-line controls (inputs, table rows,
chips, keycaps) size to content plus padding.

### 10.13 Content on hover or focus (WCAG 1.4.13)

Hover- or focus-revealed content (tooltips, action labels, the search panel)
is **dismissible** without moving the pointer (Esc), **hoverable** — the
pointer can travel onto it without it closing — and **persistent** until
dismissed or the trigger loses focus. The minimap hint implements this as a real element
rendered by `aside.js` (Esc dismisses it, it is hoverable, and it duplicates the
tile's `aria-label`, so it is `aria-hidden` and not an `aria-describedby`
target — §5.4/§7.13); the shared `.tooltip` style uses `role="tooltip"` +
`aria-describedby`. CSS-only `::after` tooltips cannot satisfy the dismissible
requirement.

### 10.14 Status messages (WCAG 4.1.3)

Toasts, result counts, pager status, liveness lines ("updated Ns ago") are
announced with `role="status"` / `aria-live="polite"` and never steal focus.

### 10.15 Print

*Fine print craft* includes paper. The shared layers (`base.css` for app
shells, `standalone.css` for plates) define one `@media print` contract:
chrome (nav, footer, rails, search, pager, contents rail) hidden; background
white, text black; prose at 11pt / `--leading-relaxed`; `break-after: avoid`
on headings; external link URLs shown; tables and figures fit the page. AGS
adds its chapter-specific print block on top of that contract.

### 10.16 Cross-cutting AA behavior

- **In-surface view changes** — SPA/hash view switches update `document.title`,
  move focus to the new view's heading (or main region), and announce the view
  name in a polite live region; browser back/forward restores view and scroll.
- The §10.0 matrix is the normative checklist; each row cites the section that
  defines the rule (§7–§8, §10.1–§10.14, §12). Where a matrix row and a
  section disagree, that disagreement is a bug against this spec (§11.6).

### 10.17 Internationalization

- The interface language is English; a passage in another language carries
  `lang` (WCAG 3.1.2) — Lebrija's Spanish content is the live case.
- Dates, times, numbers and plurals are formatted with `Intl.DateTimeFormat`,
  `Intl.NumberFormat` and `Intl.PluralRules` (or `Intl.MessageFormat`/an i18n
  message formatter) against the page's locale. Hand-rolled month/plural
  arrays are a conformance error; the WOS and landing-plate arrays have been
  replaced with `Intl` date formatting.
- No text is assembled from fragments that assume English word order.
- Right-to-left is out of scope until a surface needs it; then logical
  properties (`margin-inline`, `padding-inline`) are the rule.

### 10.18 Heuristic review rubric (Nielsen)

Every surface review walks the ten heuristics and records a finding or an
explicit "not applicable" — this rubric is the standing form of that review.

| Heuristic | What to check on a surface |
| --- | --- |
| Visibility of system status | liveness lines, save/sync state, loading (§10.8) |
| Match between system and the real world | labels use the domain's words, not internal ids |
| User control and freedom | Esc closes; undo where a destructive act exists |
| Consistency and standards | same component, same behaviour, every surface (§7, §8.4) |
| Error prevention | destructive acts confirm (§10.6); disabled states are honest |
| Recognition rather than recall | affordances visible (keycaps, `/` hints), not memorised |
| Flexibility and efficiency | keyboard path for every action; shortcuts guarded (§8.1) |
| Aesthetic and minimalist design | nothing on the page that does not carry meaning (§1) |
| Help users recognise and recover from errors | every failure names what failed and what to do |
| Help and documentation | About/Docs reachable from every page (§12) |

---

## 11. Implementation Conventions

### 11.1 Stack

> UI is built with **vanilla CSS, JS, and HTML**. Libraries are permitted; **frameworks are not.** (Per the MAD technical element set; applies project-wide.)

Exceptions for data-rich visualization surfaces (e.g., PKTS) may adopt a charting library (Apache ECharts) — but must do so *within* this design system: chart palettes, typography, and grid must reference the tokens in §3–§4, not introduce an alien theme.

### 11.2 CSS File Split (normative)

The design system has a **shared layer** and a **per-tool layer**.

**Shared layer — one copy, served globally** from `app/support/ui/` at
`/ui/` (route in `app/app.py`; `ui` must never be added to
`prefix_assets.py` SEGMENTS — it is global, not per-tool):

```
/ui/css/tokens.css        # §3 tokens — the single source of truth (values)
/ui/css/fonts.css         # @font-face, self-hosted (/ui/fonts/*.woff2)
/ui/css/base.css          # reset, typography, type roles (.type-*), grain, eyebrow, kbd
/ui/css/standalone.css    # alias layer for document plates (--ink, --accent, …)
/ui/css/layout.css        # app shell: header, sidebar, grids, icon elements
/ui/css/components.css    # §7 component catalog
/ui/css/views.css         # generic view primitives (charts, docs, toasts)
/ui/css/responsive.css    # responsive contract
/ui/css/shell.css         # shared refinements, after responsive.css and before aside.css
/ui/css/aside.css         # §5.4 minimap rail + panel
/ui/css/command-palette.css # §7.6 shared command palette
/ui/css/search.css       # §7.4 standard search control (loaded last when present)
/ui/js/ui.js              # shared confirmDialog/toast (§11.5)
/ui/js/icons.js           # shared icon registry (§6)
/ui/js/aside.js           # §5.4 minimap behaviour
/ui/js/md.js              # shared markdown helper
/ui/js/charts.js          # chart accessibility bridge (ECharts aria)
/ui/styleguide.html       # living component + token reference
```

Every surface links the shared layer instead of defining its own tokens or
font faces. **App-shell canonical load order:** tokens → fonts → base →
layout → components → views → `[command-palette.css]` → the tool's own
stylesheets → responsive → shell → `[aside.css]` → `[search.css last]` when
the surface carries a search control. **Document-plate canonical load
order:** tokens → fonts → `[base.css]` → standalone → `[aside.css]` → the page
rules → `responsive.css` → `[search.css last]` when the surface carries a
search control. A minimal plate may omit `base.css`; `standalone.css` also
carries the bypass-block rule so it still applies. A document plate keeps its page rules in one inline
`<style>` block; an external project (spec/external-projects.md) instead
links its own project stylesheets in that slot.
There are **no per-module copies** of the token set; changing a token is a
one-file edit. No tool owns a second copy of the shared shell:
`/ui/css/layout.css`, `/ui/css/components.css` and `/ui/css/views.css` exist
only in the shared layer; tool-local `static/css/views.css` (route views) and
optional `static/css/layout.css` (shell deltas) are scoped overrides, never
forks; the lint reports any fork. Surfaces that carry a search control link
`/ui/css/search.css` last so no page-local input rule can fork its geometry.

**Per-tool layer** — each app shell's `static/css/` keeps only what is
genuinely its own:

```
css/
├── views.css             # view/route-specific styles (tool-owned)
├── layout.css            # optional shell deltas only (grid rows, header shape)
└── <tool>.css            # optional additive delta (wos.css, pwts.css, gss.css, …)
```

The command palette styles live only in the shared layer
(`/ui/css/command-palette.css`) so every shell with a palette uses the same
overlay grammar; a per-tool `command-palette.css` is a lint error. A tool's
own `layout.css` keeps only shell deltas (grid rows, header shape) on top of
the shared layout — never a fork of it.

Standalone document plates keep one self-contained `<style>` block for page
rules only — tokens and fonts come from the shared layer. They do not load the
app-shell catalog (`layout.css`, `components.css`, `views.css`, `shell.css`);
page-local components follow the §7 grammar using the same tokens. External
project document plates link their project stylesheets in the same slot
(spec/external-projects.md).

### 11.3 Naming

- Custom properties: `--category-role` / `--category-role-modifier` (e.g. `--color-text-secondary`, `--status-active`).
- Component classes: `.btn`, `.card`, `.modal`, `.cmd-palette` — single-purpose, token-driven, no utility-framework shorthand.
- Custom elements: `<*-icon>` per tool, backed by a shared icon registry.

### 11.4 Per-Project Deviation Policy

A sub-project may **extend** the token set or component catalog (new views, domain-specific visualizations) but may **not contradict** it. Divergent themes (dark neon, saturated marketing, generic dashboard chrome) are out of scope and must be refactored to converge on this standard. (The former PKTS dark/cyan prototype was the motivating example; it was reconciled onto the canonical palette and shell.) Accessibility gaps or deviations are recorded in the same project deviation note, with the criterion and owner, rather than silently accepted.

### 11.5 Shared JS behaviors

Duplicated behavior is drift. `confirmDialog` (§10.6) and `toast` live in
`/ui/js/ui.js` (`AUTOREGIA.*`); the icon registry in `/ui/js/icons.js`
(`AUTOREGIA.ICONS` + `defineIconElement`). Tools keep thin aliases
(`AO.toast = …`) so call sites never reference the shared namespace
directly. What is **never** shared: page chrome markup (§12) — behaviors and styles
share, DOM ownership does not. The shared minimap is the sole runtime-built
chrome exception (§5.4).

### 11.6 Reference Implementation

The MAD implementation (`app/module/mad/static/`) is the reference for
composition and the canonical token consumer — when in doubt about how a
component is assembled, read MAD.

**Tie-break (normative).** `tokens.css` wins on values, this spec wins on
intent, `spec/ui.policy.json` wins on enforcement. Where implementation and
spec disagree, the disagreement is a bug filed against this spec; neither
side is silently overruled.

### 11.7 Performance budget

- **Fonts** — self-hosted, `font-display: swap`; the shared layer declares
  the licensed faces (Spectral 300/400/500/600 + 400/500 italic, Inter
  400/500/600, DM Mono 300/400/500) and browsers fetch only the weights a
  surface actually sets. App shells and document plates preload the Spectral
  400 and Inter 400 faces; read-only readers and embedded trainers rely on
  `font-display: swap`; subsetting is optional.
- **Third-party weight** — no render-blocking vendored css/js on a surface
  that does not use it. Vendored libraries load only where they are needed:
  GSS loads KaTeX for its scratchpad math; the AGS chapter reader does not.
  WOS lazy-loads ECharts (~1 MB) through `WOS.ensureCharts()` only when a
  chart view (Dashboard, Sources, Representation) is opened.
- **Layout stability** — fonts and images reserve their box; CLS target
  < 0.1.
- **Interaction** — no main-thread work over 50ms on navigation or keypress;
  INP target < 200ms.
- **Stylesheets** — the shared layer (§11.2) plus a tool's own `views.css` and
  optional additive delta (and `layout.css` shell deltas where kept); inline
  `<style>` is for document plates and embedded trainers only (§11.2).

---

## 12. Context Chrome

> Every Autoregia page must have a **navbar** and a **footer context** — both provide
> context. What may never be shared is **page chrome markup**: each page
> implements its own nav, footer and surroundings outright — no injected
> script, no served fragment. The shared minimap mount is the one explicit
> exception: it is runtime-built chrome owned by `/ui/css/aside.css` +
> `/ui/js/aside.js` (§5.4, §7.13). Stylesheets and JS *behaviors* are the
> opposite: they share via `/ui/css/` and `/ui/js/` (§11.2, §11.5).

**Scope.** §12 binds root plates and standalone document pages, and is
satisfied by the app shell (§5.2). A **read-only module** — a mounted
sub-system whose surfaces only read (a reader, an index, a library) — has a
smaller contract of its own: a context nav (the parent lockup + the module's
own index) and a footer on the shared `.plate-footer` pattern (§7.11). The
serif `Autoregia` lockup is **not** required in its nav. AGS is the reference.

**Archetypes.** Four surface archetypes share the contract: an **app shell**
(sticky header + warm sidebar + scrolling main; links the shared layer and
keeps only deltas and views), a **standalone document page** (self-contained
inline page rules — or linked project stylesheets for an external project —
on the shared tokens/fonts/standalone layer), a **read-only module** (contextual nav + shared plate footer; AGS is the reference), and an
**embedded trainer** (standalone page plus a vendored engine).

- **Landmarks:** root plates, standalone document pages and read-only modules
  use `<nav>` for the navbar and `<footer>` for the footer. App-shell surfaces
  use `<header class="app-header">`, a sidebar containing a `<nav>`, and a
  footer context — `<footer class="app-footer">` where the shell carries one,
  otherwise the sidebar colophon/foot (`.sidebar-colophon`, `.side-foot`)
  closing the sidebar.
- **Navbar styling:** follows the root landing's `topnav` — sticky bar on
  paper with a hairline bottom border; serif `Autoregia` lockup linking to
  `/` (optionally carrying the Autoregia mark); any right-hand links are
  optional and set in sans-serif with an accent hover-underline.
- **Navbar content:** left to the page author. A navbar may be lockup-only;
  when right-hand links are present they are contextual to the page's own
  project rather than a bare global list of systems. The About/Docs plates
  remain reachable somewhere in the page chrome (§10.16).
- **Standalone pages** (§12): self-contained inline `<nav>` +
  `<footer>` in the page's own HTML/CSS (page rules only — tokens and fonts
  come from `/ui/css/`; external projects follow `spec/external-projects.md`).
  A bare back-link breadcrumb alone does not satisfy the navbar requirement.
- **App-shell surfaces** (§5.2): the sticky header and warm sidebar (with its
  `<nav>`) — closed by the `.sidebar-colophon` / sidebar foot (§7.10) — satisfy
  both requirements; no additional chrome is required, and a shell that
  carries a page footer uses `<footer class="app-footer">`. Each app shell
  places About/Docs in one consistent location (sidebar footer, header or
  command palette) — one place per shell, never both nav and footer, never
  neither (§10.16).
- A page without navbar and footer context is non-conformant, regardless of
  archetype.
- **Link integrity:** every chrome link points at a route the unified server
  actually serves; chrome is never a source of dead links.
- **Lockup:** the brand lockup links to `/` on root plates; tool-owned assets
  must use `/index.html` (prefix stamping rewrites bare `href="/"` to the
  tool prefix) — never a bare `#`.
- **New-tab links** are visibly marked with an external-link icon from the
  shared registry (§6) and carry an accessible name so the behavior is not a
  surprise (§10.5).

---

## 13. Design-System Governance

**Versioning.** The standard is versioned with the repository; `design.md`
carries the reconciliation stamp (date + the `spec/ui.spec` revision it was
checked against). A breaking change — a token renamed or removed, a component
contract changed — is recorded in `log.md`, keeps a deprecated alias for at
least one release cycle, removes it only after every surface that used it has
migrated, and records the removal in `log.md`. Nothing is deleted silently.

**Change process.** A change to this spec is a change to the system's
contract: propose it in the same commit as the surface that needs it, keep
rule and implementation in one diff, and record an architectural decision in
`log.md` when it alters a principle (§1–§2) or a token tier (§3.11).

**Enforcement.** Four tiers, stated honestly — three machine-assisted and
one human review:

| Tier | What | How |
| --- | --- | --- |
| machine | contrast pair matrix, raw font-size units, gold-as-text, control boundaries across shared and module CSS, light-only `color-scheme`, reduced-transparency and reduced-motion guards, focus-outline stripping, coarse target rules, shared component states, icon-size and breakpoint ratchets, shell duplication | `ui_audit.py --lint` |
| docs | policy tokens resolve in `tokens.css`; `design.md` restates no token table; breakpoint/icon lists match `policy.json`; `/ui/` hashes and token export are current | `ui_audit.py --docs` |
| browser | overflow, console errors, failed fetches at 320–1440, axe-core | `ui_audit.py --check --axe [--views]` |
| review | everything marked `review` in §10.0 — semantics, keyboard, states, print | human, at PR time |

`make audit-ui` runs lint + docs + browser. CI runs the same three machine
tiers on every push to `main` and every pull request
(`.github/workflows/ui.yml`), plus axe-core. The tiers
are enforced, not aspirational: a lint failure blocks the merge.

---

## 14. Policy Register

Policies are the enforced rules (policy IDs are cited across this spec); the
constants they check live in `spec/ui.policy.json`.

| ID | Policy | Enforced by |
| --- | --- | --- |
| P-01 | Text pairs ≥ 4.5:1, non-text ≥ 3:1, tinted surfaces included | machine (`policy.json.contrast.pairs`) |
| P-02 | Sanctioned text-on-surface pairs pass their thresholds; raw gold, warning and `--ink-5` text is rejected (coverage of all pairs is review) | machine + review |
| P-03 | Interactive controls in shared and module CSS use `--color-border-control`; `--color-border` is a divider | machine + review |
| P-04 | Every `font-size` is a `--text-*` token, or a sanctioned exception: `clamp()`, prose-relative `em`, print `pt`, or third-party vendored css | machine (px/em/rem scan; other units review) |
| P-05 | Type floor: 12px UI text, 11px labels, 10px mono metadata; JS/chart `fontSize` ≥ 10px | machine (raw units + JS floor) + review |
| P-06 | Shared-layer spacing uses `--space-*` only (linted); optical nudges use `--space-px` / `--space-0-5`; tool/plate spacing follows the scale by review | machine + review |
| P-07 | Icons use the 4px set 12/16/20/24/32; zero off-grid in markup and JS `icon()` calls | machine |
| P-08 | Targets: `--target-min` 24px fine / 44px coarse; controls from `--control-h-*` (including `--control-h-search` for the shared search control); tokens consumed by the shared layer | machine + review |
| P-09 | Breakpoints: `360 · 480 · 640 · 760 · 900 · 980 · 1100 · 1240` only — CSS, pages and JS `matchMedia`; zero off-list | machine + review (non-px syntax) |
| P-10 | Focus is 2px Oxford with 2px offset; no `:focus` rule strips the outline without a replacement | machine + review |
| P-11 | Motion guarded under `prefers-reduced-motion` in `base.css` and `standalone.css`; ≤ 360ms; ≤ 24px travel | machine + review |
| P-12 | Light-only theme; `base.css` and `standalone.css` declare `color-scheme: light`; no `prefers-color-scheme` branch; native controls never follow OS dark chrome; `prefers-contrast` and `forced-colors` honoured | machine + review |
| P-13 | Token tiers point one way: primitive → semantic → alias → component | review |
| P-14 | One definition per value (aliases reference a token rather than duplicating a hex; domain semantic aliases of one value are permitted, §3.8); retired aliases (`--color-text-faint`, `--faint`) are removed, not kept | machine + review |
| P-15 | Nav + footer (or shell); the skip link is the first body element on every page and points at a `tabindex="-1"` target | machine + review |
| P-16 | Sentence case; verb-first button labels; error anatomy "what failed → why → what to do" | review |
| P-17 | Interactive components declare the states of §7.12; the shared catalog's states are linted and component coverage is reviewed | machine + review |
| P-18 | Change = spec + implementation in one diff; deprecated alias kept one cycle | review |
| P-19 | Every `/ui/` CSS/JS reference carries its content hash; matching versions are immutable, everything else no-cache | machine |
| P-20 | Canvas charts enable ECharts `aria` via `/ui/js/charts.js`; axis labels are `--ink-4` and ≥ 11px | machine + review |
| P-21 | Row density is tokenised for row-based lists (`--row-h-default` / `--row-h-instrument` / `--row-h-compact`), never a fixed row height | review |
| P-22 | Command palette styles exist only at `/ui/css/command-palette.css`; no per-tool copy | machine |
| P-23 | Third-party libraries load only where used: no eager KaTeX in AGS chapters, no eager ECharts in the WOS shell | machine |
| P-24 | Active navigation carries `aria-current`; HTML active anchors are linted, runtime state is covered by axe | machine + review |
| P-25 | `prefers-reduced-transparency: reduce` removes the paper grain and disables every overlay backdrop-filter | machine + review |
| P-26 | Coarse pointers (`pointer: coarse`) lift shared targets to `--target-min` (44px), controls to 44/44/48px, and inputs including the search control to 16px text (`--text-md`); the search control keeps its compact `--control-h-search` (34px)/`--text-sm` geometry on fine pointers | machine (token guards + shared input rule) + review |
| P-27 | Forms use the error-summary + `aria-invalid`/`aria-describedby` contract; sortable tables use `aria-sort` and real buttons; validation states are demonstrated in `/ui/styleguide.html` | machine + review |

**Living references.** `/ui/styleguide.html` renders every token, type role,
component and state; `spec/ui.tokens.json` is the generated token export,
checked by `export_tokens.py --check` in the lint. **Cache stamping:**
`app/support/tools/version_assets.py` rewrites every `/ui/` css/js reference
to `?v=<content-hash>`; the `/ui/` route serves a matching hash as
`immutable` and everything else `no-cache`. **Voice & content** rules are
normative in §15.

**Today's standing decisions, recorded as policy:** the minimap rail toggle
persists in `localStorage['gss.rail']` and is applied before first paint;
icon-only actions carry `aria-label` + `title`; the Situation brief uses
sentence-case question labels; the GSS header row spans both workspace
columns so actions hug the right edge; the GSS editor fills the viewport
height.

---

## 15. Voice & Content

The editorial register is part of the system, not a per-page choice.

- **Capitalisation.** Sentence case for headings, labels, buttons, and empty
  states — *The situation*, *New scratchpad*, *Save changes*. Uppercase is a
  styling decision owned by `.eyebrow` / `.type-label`, never typed into content.
  The brief's question labels follow the same sentence-case rule (§14).
- **Buttons.** Verb + object, in the user's language: *Save changes*,
  *New scratchpad*, *Delete document* — never *Submit*, *OK*, *Yes*.
  Destructive buttons name what is destroyed.
- **Errors.** Three parts, in order: *what failed*, *why* (if known), *what to
  do next*. No error codes without a sentence. Examples:
  `Could not save — the server did not answer. Your text is kept locally; we will retry.`
- **Empty states.** One line of *why*, one sentence of *what to do*, one
  primary action. Never a blank panel (§7.8).
- **Tone.** Quiet, exact, unhurried — the scholarly substrate of §1. No
  exclamation marks, no marketing adjectives, no anthropomorphism of the
  system ("I" is not the agent).
- **Dates, times, numbers, plurals.** Format with `Intl.DateTimeFormat` /
  `Intl.NumberFormat` / `Intl.PluralRules` against the page locale; never hand-rolled month or
  plural arrays (§10.17).
- **Terminology.** One name per concept across surfaces: *scratchpad*,
  *observation*, *document*, *incident*, *reading*. Each sub-system's domain
  vocabulary lives in its own spec under `spec/`; there is no second UI
  glossary.


---

## 16. Migration Guide (legacy → canonical)

| Legacy value | Canonical token |
| --- | --- |
| `--parchment: #f7f3ea` | `--paper: #FAFAF6` |
| `--gold: #b8893a` | `--gold: #A8854A` |
| `--green: #4ade80` | `--color-success` / `--color-success-light` |
| `--yellow: #fbbf24` | `--color-warning` / `--color-warning-light` |
| `--red: #f87171` | `--color-danger` / `--color-danger-light` |
| `--blue: #60a5fa` (buttons) | `--oxford` |
| `--ink: #1c1916` (legacy plates) | `--ink-1` |
| `--ink-soft: #4a443d` | `--ink-2` |
| `--muted: #7a736a` | `--ink-4` |
| `--rule: #d8d0c4` | `--ink-8` |
| `--rule-soft: #e8e1d4` | `--ink-9` |
| `--surface: #fffdf8` | `--color-surface` (`#FFFFFF`) |
| raw `#FAF1E6` (text on accent) | `--paper-on-accent` (§10.1) |
| `--bg: #1a1a1e` (dark themes) | `--paper` (`#FAFAF6`) |
| serif without `Spectral` | `Spectral`-first stack |
| `-apple-system`-first sans | `Inter`-first stack |

---

## References

- [Autoregia](../README.md) — workspace overview & VSM mapping.
- [MAD — README](mad/README.md) / [spec](mad/spec.md) — conceptual foundations, functionality, and the reference composition this spec promotes project-wide.
- [PKTS — client spec](pkts/client.spec) — analytical surface to be reconciled with this standard.
- [Personal Viable System Model (PVSM)](https://app.notion.com/p/Personal-Viable-System-Model-PVSM-2bcc0f5171ec80878d83d041ea5723f6)
- [Lucide Icons](https://lucide.dev) — icon source set.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) (W3C Recommendation) — the
  accessibility conformance target (§10).
- [ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/) —
  widget patterns: dialog, disclosure, combobox (§7, §10.6).
- [Ten Usability Heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/)
  (Nielsen Norman Group) — the usability baseline cited in §10.


