# Autoregia Design System

> Entry point to the Autoregia design-system specification. This page maps
> the normative documents; it summarizes intent and contains no token values;
> `spec/ui.spec` remains normative.
> **Reconciliation stamp.** 2026-12-29 · `spec/ui.spec` revision 2026-12-29.

**Normative specification:** [`spec/ui.spec`](spec/ui.spec) — foundations,
components, interaction, accessibility, governance, policy register, voice.
**Machine policy:** [`spec/ui.policy.json`](spec/ui.policy.json) — contrast
pairs, icon set, breakpoints, targets; enforced by `ui_audit.py --lint --docs`.
**Values:** [`app/support/ui/css/tokens.css`](app/support/ui/css/tokens.css) —
the single token file.
**Living reference:** [`/ui/styleguide.html`](/ui/styleguide.html) — rendered
tokens, type roles, components and states.
**Token export:** [`spec/ui.tokens.json`](spec/ui.tokens.json) — generated
W3C-style export checked by lint.
**Reference implementation:** [`app/module/mad/static/`](app/module/mad/static/)
— composition reference and canonical token consumer.

**Tie-break.** `tokens.css` wins on values, `spec/ui.spec` wins on intent,
`spec/ui.policy.json` wins on enforcement. A disagreement is a bug filed
against the specification, never a local exception.

---

## 1. Philosophy

The interface is a **scholarly substrate**, not an application dashboard:
`academic journal × private study × fine print craft`. Warm parchment, deep
binding red, a signature gold hairline, hairline borders, editorial uppercase
labels. Beauty comes from *typography, spacing, and composition*. Sanctioned
editorial craft — hairline rules, gold terminal/divider marks, ledger accents,
and state affordances such as keycap surfaces and awaiting-placeholder stripes
— is part of that composition; ornament without hierarchy or state,
gratuitous color, and decorative gradients are prohibited.

**Out of scope, everywhere:** dark telemetry themes, saturated marketing
palettes, generic dashboard chrome, decorative gradients, web-font CDNs.
The system is light-only by design; contrast preferences and forced colors
are honoured (`spec/ui.spec` §10.9).

---

## 2. Where the rules live

| If you need… | Read |
| --- | --- |
| Token values and their tiers | `app/support/ui/css/tokens.css`; `spec/ui.spec` §3 |
| Colour, typography and roles, spacing, rails, icons | `spec/ui.spec` §3–§6 |
| Semantic surface tones (focal, editorial, instrument) | `spec/ui.spec` §2.1 |
| Component catalog, states, editing tables, minimap | `spec/ui.spec` §7 |
| Shortcuts, focus, APG widget contracts | `spec/ui.spec` §8 |
| Motion vocabulary and guards | `spec/ui.spec` §9 |
| WCAG 2.2 AA matrix, contrast, targets, i18n, print | `spec/ui.spec` §10 |
| File split, naming, shared JS, performance budget | `spec/ui.spec` §11 |
| Context chrome (nav + footer, or app shell) | `spec/ui.spec` §12 |
| Versioning, deprecation, enforcement tiers | `spec/ui.spec` §13 |
| Policy register — the linted rules | `spec/ui.spec` §14 + `spec/ui.policy.json` |
| Voice, labels, errors, empty states | `spec/ui.spec` §15 |
| Legacy → canonical value map | `spec/ui.spec` §16 |
| Rendered tokens, roles, components, states | `/ui/styleguide.html` |
| Generated design-token export | `spec/ui.tokens.json` |

The four archetypes are defined in `spec/ui.spec` §12:

- **App shell** — sticky header + warm sidebar + scrolling main; links the
  shared layer, keeps only deltas and views.
- **Standalone document page** — self-contained `<style>` for page rules only,
  shared tokens/fonts/standalone layer.
- **Read-only module** — contextual nav + shared plate footer.
- **Embedded trainer** — standalone page plus a vendored engine.

| Surface | Archetype |
| --- | --- |
| `mad`, `pkts`, `pwts`, `wos`, `gis`, `aoos`, `loop` | app shell |
| `ctes`, `gcal`, `sarl`, `sopcs`, `acms`, `css`, `gss` | app shell |
| `acsms` | app shell |
| `ags` — policy index + chapter reader | read-only module |
| `pks/learn/lebrija` | embedded trainer |
| `pks`, `gwob` | standalone |
| `ate` — toolbox hub/index plate | standalone |
| `index.html`, `about.html`, `docs.html` | standalone |
| `projects/<id>/` — external project document plates (`spec/external-projects.md`) | standalone |

---

## 3. Conformance

A surface conforms when it links the shared layer for its archetype, carries
no local token or component fork, and passes the four enforcement tiers of
`spec/ui.spec` §13:

1. **Machine** — `ui_audit.py --lint`: contrast matrix, type/colour
   discipline, platform rules (light `color-scheme`, control boundaries,
   reduced transparency and motion guards, focus-outline stripping, coarse
   targets and 16px inputs), shared component states, icon-size and
   breakpoint ratchets, shell duplication.
2. **Docs** — `ui_audit.py --docs`: policy tokens resolve in `tokens.css`;
   `design.md` restates no token table; spec/policy lists match; `/ui/` asset
   hashes and token export are current; the living style guide covers the
   required landmarks, components and states.
3. **Browser** — `ui_audit.py --check --axe`: overflow, console errors, failed
   fetches and axe-core WCAG 2.2 AA at 320 / 390 / 768 / 1024 / 1280 / 1440
   on every surface.
4. **Review** — criteria marked `review` in `spec/ui.spec` §10.0, checked at
   PR time.

The three machine tiers — lint, docs reconciliation, and browser — are run
locally (`make audit-ui`); GitHub Actions only builds and pushes the container
image. The review tier is applied at PR time. A change to a rule ships the
specification and its implementation in one diff.

---

## 4. Standards coverage

| Standard | Where | Coverage |
| --- | --- | --- |
| WCAG 2.2 AA | `spec/ui.spec` §10.0 matrix, §10.1–10.18 | every applicable A/AA criterion listed; lint covers contrast; browser covers reflow widths and axe; the rest is review |
| ARIA APG | §10.6 dialogs, §8.4 widget patterns | contracts written; enforced by review |
| Nielsen heuristics | §10.18 | standing rubric, walked per surface review |
| Hand-tuned type scale | §4.2 | `.type-*` role classes in `base.css`; raw font sizes lint-checked |
| W3C Design Tokens | §3.11 | tier rule; `spec/ui.tokens.json` generated from `tokens.css` and checked by lint |
| Print | §10.15 | contract; AGS is the reference implementation |
| Internationalization | §10.17 | `Intl` dates; no hand-rolled month arrays |
| Performance | §11.7 | font preloads; content-hashed immutable assets; lazy third-party loads |
| Governance | §13–§14 | versioning, deprecation, four enforcement tiers, policy register |

---

## 5. Links

- [`spec/ui.spec`](spec/ui.spec) — the normative specification.
- [`spec/ui.policy.json`](spec/ui.policy.json) — machine-checkable policy.
- [`/ui/styleguide.html`](/ui/styleguide.html) — the living style guide.
- [`spec/ui.tokens.json`](spec/ui.tokens.json) — generated token export.
- [`app/support/ui/css/tokens.css`](app/support/ui/css/tokens.css) — token source of truth.
- [`spec/todo/`](spec/todo/) — personal notes, not system docs.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) · [ARIA APG](https://www.w3.org/WAI/ARIA/apg/) · [Lucide](https://lucide.dev) · [Nielsen heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/).
