# Autoregia Design System

> The working style front page for every Autoregia surface — root pages,
> sub-system apps, and standalone document pages. It states **where each
> rule lives**; it restates no rule and no token value.

**Normative source:** [`spec/ui.spec`](spec/ui.spec) — foundations, components,
interaction, accessibility, governance, policy register, voice.
**Machine-checkable policy:** [`spec/ui.policy.json`](spec/ui.policy.json) —
contrast pairs, icon set, breakpoints, targets; read by `ui_audit.py --lint`.
**Values:** [`app/support/ui/css/tokens.css`](app/support/ui/css/tokens.css) —
the single token file.
**Reference implementation:** [`app/module/mad/static/`](app/module/mad/static/) —
for composition; the canonical token consumer.
**Tie-break:** `tokens.css` wins on values, `ui.spec` wins on intent,
`policy.json` wins on enforcement. A disagreement is a bug filed against the
spec, never a local exception.

**Reconciled:** 2026-12-14 — `design.md` demoted to front page; rules moved to
`spec/ui.spec`; constants extracted to `spec/ui.policy.json`; contrast,
targets, icons, breakpoints and type roles reconciled with `tokens.css`.

---

## 1. Philosophy

The interface is a **scholarly substrate**, not an application dashboard:
`academic journal × private study × fine print craft`. Warm parchment, deep
binding red, a signature gold hairline, hairline borders, editorial uppercase
labels. Beauty comes from *typography, spacing, and composition* — never from
decoration.

**Out of scope, everywhere:** dark telemetry themes, saturated marketing
palettes, generic dashboard chrome, decoration gradients, web-font CDNs.
The system is light-only by design (§3.10 of the spec); contrast preferences
and forced colors are honoured.

---

## 2. Where the rules live

| If you need… | Read |
| --- | --- |
| Token values and their tiers | `app/support/ui/css/tokens.css`; `spec/ui.spec` §3 |
| Colour, typography and roles, spacing, rails, icons | `spec/ui.spec` §3–§6 |
| Component catalog, states, editing tables, minimap | `spec/ui.spec` §7 |
| Shortcuts, focus, APG widget contracts | `spec/ui.spec` §8 |
| Motion vocabulary and guards | `spec/ui.spec` §9 |
| WCAG 2.2 AA matrix, contrast, targets, i18n, print | `spec/ui.spec` §10 |
| File split, naming, shared JS, performance budget | `spec/ui.spec` §11 |
| Context chrome (nav + footer, or app shell) | `spec/ui.spec` §12 |
| Versioning, deprecation, enforcement tiers | `spec/ui.spec` §13 |
| Policy register — the enforced rules | `spec/ui.spec` §14 + `spec/ui.policy.json` |
| Voice, labels, errors, empty states | `spec/ui.spec` §15 |
| Legacy → canonical value map | `spec/ui.spec` §16 |

The four archetypes are defined in `spec/ui.spec` §12:

- **App shell** — sticky header + warm sidebar + scrolling main, links the
  shared layer, keeps only deltas and views. Used by `mad`, `pkts`, `pwts`,
  `wos`, `gis`, `aoos`, `loop`, `ate` and the tools under it (`ctes`, `gcal`,
  `sarl`, `sopcs`, `acms`, `css`, `gss`), `acsms`, `pks`.
- **Standalone document page** — self-contained `<style>` for page rules only:
  root plates, `about`, `docs`, `gwob`, `pks` landing, `acsms` landing.
- **Read-only module** — contextual nav + shared plate footer: `ags`.
- **Embedded trainer** — `pks/learn/lebrija` (standalone + vendored engine).

---

## 3. Conformance

| Surface | Archetype | State |
| --- | --- | --- |
| `mad`, `pkts`, `pwts`, `wos`, `gis`, `aoos`, `loop` | app shell | lint + docs green; browser audit per push |
| `ate`, `ctes`, `gcal`, `sarl`, `sopcs`, `acms`, `css`, `gss` | app shell | lint + docs green (tool-local icon/breakpoint debt tracked) |
| `ags` — policy index + chapter reader | read-only module | conforms to the module chrome |
| `pks`, `pks/learn/lebrija`, `gwob`, `acsms` | standalone | conforms |
| `index.html`, `about.html`, `docs.html` | standalone | conforms |

The machine tier is the source of truth for this table: `make audit-ui`
(lint + docs + browser). A surface's status is whatever that command says,
not a claim in a document.

**Surface notes** (detail in `log.md`):

- **MAD rebuild (2026-12).** Records are captures (content fixed, notes and
  relations append-only); the dashboard is a ruled KPI ledger over a records
  table and a year step plot; Record Summary is a period instrument; the
  representation views open in modals addressed by `#representation=<card>`.
- **WOS dashboard (2026-12).** One focal oxford-tint hero, six white
  instrument stat cells, the Highlighted card and Key Insights lead in the
  editorial gold tone, the Needs-attention queue last; live refresh is
  explicit and reduced-motion guarded.
- **The Situation (2026-12).** Server-composed brief (`GET /api/situation`)
  rendered as a modal on the landing plate; absent sub-systems render
  `no reading` and are named once in the colophon; tensions only from read
  facts.
- **GSS (2026-12).** Scratchpad with a shared minimap rail, a persistent
  details-rail toggle, icon-only document actions in a header row that spans
  both workspace columns, and an editor that fills the viewport height.

---

## 4. Tracked debt

Debt is recorded here, not hidden in prose. The lint **ratchets** the first
two — the off-list count may not grow.

- **Icon sizes** — 161 off-grid `size="N"` attributes in module markup
  (target set: 12/16/20/24/32). The shared layer, GSS, and new components are
  on the grid.
- **Breakpoints** — 44 off-list media widths in module and plate css; the
  shared layer is on the closed list.
- **Skip link** — `.skip-link` ships in `base.css` (visually hidden until
  focused); the anchor is not yet the first focusable element on every surface
  (ui.spec §10.10).
- **Command palette** — required on shell surfaces with global navigation;
  tool-local `/ate/tool/*` surfaces do not carry one yet (ui.spec §7.6).
- **Internationalisation** — `Intl` migration incomplete; the Situation modal
  still carries date arrays (ui.spec §10.17).
- **Third-party weight** — AGS loads KaTeX on every chapter with no math in
  the corpus (ui.spec §11.7).
- **Deprecated alias** — `--color-text-faint` equals `--color-text-muted`;
  kept one cycle (ui.spec §13, P-14).
- **Document plates** — layout px grandfathered (ui.spec §5.1); AGS and some
  plates still use `em` in rendered prose, which is the sanctioned exception.

---

## 5. Standards coverage

| Standard | Where | State |
| --- | --- | --- |
| WCAG 2.2 AA | `spec/ui.spec` §10.0 matrix, §10.1–10.18 | every applicable A/AA criterion listed; lint covers contrast; browser covers reflow widths; the rest is review |
| ARIA APG | §10.6 dialogs, §8.4 widget patterns | contracts written; enforced by review |
| Nielsen heuristics | §10.18 | standing rubric, walked per surface review |
| Modular type scale | §4.2 | roles replace the ratio claim; raw font sizes lint-checked |
| W3C Design Tokens | §3.11 | tier rule; machine export optional |
| Print | §10.15 | contract; AGS is the reference implementation |
| Internationalization | §10.17 | policy; `Intl` debt tracked above |
| Performance | §11.7 | budget documented; no size check in CI yet |
| Governance | §13 | versioning, deprecation, three enforcement tiers; CI wired |

---

## 6. Links

- [`spec/ui.spec`](spec/ui.spec) — the normative specification.
- [`spec/ui.policy.json`](spec/ui.policy.json) — machine-checkable policy.
- [`app/support/ui/css/tokens.css`](app/support/ui/css/tokens.css) — the token source of truth.
- [`spec/todo/`](spec/todo/) — personal notes, not system docs.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) · [ARIA APG](https://www.w3.org/WAI/ARIA/apg/) · [Lucide](https://lucide.dev) · [Nielsen heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/).
