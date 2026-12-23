# External projects

External projects are independently owned repositories that Autoregia serves
read-only inside its own shell. They use the standalone document-page archetype
(`design.md` §2, `spec/ui.spec` §12) with one variant: page rules live in the
project's linked stylesheets instead of an inline `<style>` block (`ui.spec`
§11.2). The first converting project is
[`fin-research`](../projects/fin-research/), mounted at
`/ate/tool/market-research/`.

## Repository contract

- Add the repository as a git submodule at `projects/<id>/`. When the
  repository directory differs from the public tool id, set
  `"project": "<directory>"` on the ATE `TOOLS` entry so the URL id stays
  stable.
- The mounted site is the submodule's `public/` directory; its entry point is
  `public/index.html`.
- Register one ATE `TOOLS` entry in `app/module/ate/server.py` with the final
  `href` `/ate/tool/<id>/`. No `app/module/ate/tool/<id>/server.py` is needed:
  ATE's `_load_static_project` serves the static tree, redirects directory
  URLs to a trailing slash, and rejects path traversal.
- Never add the submodule to `prefix_assets.py` `TOOLS`. URL prefixes are not
  rewritten in external projects; internal page links stay relative and the
  shared `/ui/` links stay absolute.
- `version_assets.py` stamps `projects/*/public/**/*.html` with `/ui/`
  content hashes; `ui_audit.py` includes those pages in lint, docs and the
  browser surface registry.
- CI checks the private submodule out with `submodules: recursive` and the
  `SUBMODULE_TOKEN` repository secret. The submodule commit must be pushed to
  its own remote before a fresh parent clone can resolve the gitlink.

## UI conversion checklist

1. **Shared layer.** Link, in order:
   `/ui/css/tokens.css`, `/ui/css/fonts.css`,
   `/ui/css/standalone.css`, optional `/ui/css/aside.css` when the project
   carries the minimap, the project stylesheets, then
   `/ui/css/responsive.css`, and `/ui/css/search.css` last when the project
   carries a search control. Include the Spectral and Inter preloads.
2. **No parallel design system.** Delete project token variables, vendored
   fonts, `@font-face`, theme modules, dark-mode branches and
   `prefers-color-scheme`. The site is light-only and uses canonical
   `--text-*`, `--space-*`, radius, shadow, motion, z-index and colour tokens.
3. **Shared chrome.** Every page starts with the skip link, carries the
   Autoregia `topnav` lockup plus a module context link, and exposes the
   project's navigation — a `placenav` with `aria-current="page"`, or an
   equivalent documented project navigation that marks the current page with
   `aria-current="page"` where applicable. The page gives its `<main>` a real
   skip target (`<main id="main" tabindex="-1">`, or another documented unique
   id such as `mainContent`, with the skip link's `href` matching it), and
   ends with the shared `.plate-footer` after `</main>`. On long reading
   pages keep **only `topnav` sticky**: `placenav` sits in normal flow below it
   so generic chrome does not stack into two sticky bars. A page's table of
   contents either occupies a real layout column (never a fixed overlay over
   charts or headers) or is reachable from the active-section jumper in the
   sticky header. Never render two `Breadcrumb` landmarks on one page.
4. **Component ownership.** The project keeps only its notebooks, layout and
   domain controls. It does not load or copy the app-shell catalog
   (`components.css`, `layout.css`, `shell.css`, `views.css`); document
   components follow the §7 grammar in page-local classes. Do not re-declare
   tokens, focus rules, the plate footer, navbar or minimap. A project-specific
   extension is documented in its `design.spec`, which defers to `spec/ui.spec`
   and `spec/ui.policy.json`.
5. **Type and colour.** No raw `font-size` values outside the sanctioned P-04
   exceptions (fluid `clamp()` bounds, prose-relative em, print pt, third-party
   vendored css); use tokens or prose-relative em. Breakpoints come from the closed list
   (360, 480, 640, 760, 900, 980, 1100, 1240). Gold is text only as
   `--gold-ink`. Charts use the shared font families: axis labels at least
   11px in `--ink-4`, and all other chart text at least 10px. **Canvas text
   sizes are measured after layout**: never CSS-shrink or stretch a fixed-pixel
   `<canvas>` bitmap (`width="920"` scaled to a 318px box renders 11px labels at
   ~3.8px). Size the backing store from `getBoundingClientRect()` ×
   `devicePixelRatio`, reset the transform with `setTransform`, and draw in CSS
   pixels. Reference `var(--token)` names only if they exist in `tokens.css`,
   `standalone.css` or the project's own stylesheets.
6. **Accessibility.** Every input has a label; icon-only controls have an
   accessible name; scrollable tables are keyboard reachable (add `tabindex="0"`
   when the frame actually overflows, not to every wrapper); chart legends
   are not hidden from assistive tech; `aria-sort` sits on the column header,
   not the sort button; reduced motion is honored. Interactive canvas series
   are keyboard-inspectable (for example Left/Right arrows stepping a labelled
   readout) and never distinguish compared lines by colour alone — use
   distinct colours **plus** dash patterns and/or direct labels. Series hover
   rows carry series names and omit non-drawn `NaN` values rather than `—`
   placeholders.
7. **Quality gates.** Run `version_assets.py`, `make test`, and
   `ui_audit.py --lint --docs`; then run the browser/axe pass at 320, 390,
   768, 1024, 1280 and 1440 for the project surfaces (see the AGENTS.md
   post-change checklist). Add a project surface entry for every new
   reviewed page class. For Market Research (`fin-research`), also run its
   detector/source and scroll/canvas gates: `make test` and
   `make audit PYTHON=../../env/bin/python` from `projects/fin-research`
   (`bin/test-pattern-notebooks.mjs` and `bin/audit-notebooks.py`, which check
   scrolled TOC overlap, deep-scroll section jump visibility, canvas DPR
   backing-store sizing, mobile touch overflow and keyboard chips).
8. **Commit order.** Commit and push the project conversion in the
   submodule, update the parent gitlink to that commit, then commit the
   parent integration (`TOOLS`, audit/version tooling, workflows, docs, log).
