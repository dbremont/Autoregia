# Log

> A guide that connect reality ([Nature](https://app.notion.com/p/Nature-554701ca10264f4091f1e9e8fd7aec04?pvs=21) ) -  with its representation ([Modelado](https://app.notion.com/p/Modelado-a6727ea210124fb9a00ff6bb5bcf7cd5?pvs=21), [Computacion](https://app.notion.com/p/Computacion-d20204a3de774ceca5cdc90a12e469ef?pvs=21),  [Formal System](https://app.notion.com/p/Formal-System-41d02881d0544314b0e7ad3e6ada608a?pvs=21), [Algorithm](https://app.notion.com/p/Algorithm-617ee00b46ea444799ea7a4945d72921?pvs=21),  [Observer](https://app.notion.com/p/Observer-24bc0f5171ec8060b8f3d55b4b766042?pvs=21) and [Representation](https://app.notion.com/p/Representation-4afbffa763ec46eeb10d8c87c248edf1?pvs=21) )

> **Reality** is the total set of phenomena, entities, and processes that exist or occur, **independently of an observer’s perception or conceptualization**, and which can, in principle, interact, change, or produce effects.

> Physics is a training ground for rigorous modeling because it enforces precise, testable, and feedback-rich representations of reality. The value lies in transferring this epistemic discipline—rather than its specific models—into more complex domains like social systems. [Why study physics?](https://app.notion.com/p/Why-study-physics-32ac0f5171ec80308107ccd0987455ef?pvs=21)

> Conceptual Model:

> [Conceptual Model: Philosophia Naturalis](https://app.notion.com/p/77e5241481084270b1ba038bb708971d?pvs=21)

> ...

## Index

### 2026 — Minimap actions are scoped to the rows on screen and run optimistically

**Question.** "Mark all seen" in the World Observation and Cluster Status mini
apps acknowledged the whole store, and the WOS notification endpoints took
9–11 seconds because each call materialized every observation. How should the
minimap act without surprising the user or stalling?

**Decision.**
1. **Scope to rendered rows.** The dialog sends the ids of the rows currently
   displayed; `all: true` remains an explicit API-client/test mode, never the
   UI path. Buttons read `Mark 8 shown seen` / `Acknowledge 8 shown`.
2. **Optimistic, reversible actions.** Rows, count and rail badge change at
   once; the button gets an `aria-disabled` busy state; a persistent live
   region announces the result; failure restores the previous state.
3. **View-backed notifications.** `_notification_payload()` uses the
   `by_time` view counts and page reads instead of `store.all()`. Seen state
   records effective timestamps (`seen_at`) so the unread count is exact and
   unknown ids cannot skew it.
4. **Cache, refresh, focus.** Each mini app paints its last state then
   refreshes on open; polling only runs while open and visible; repaints
   preserve scroll and the focused control via `data-focus-key`. The panel is
   a labelled dialog, focus enters on open and returns to the trigger; the
   mobile drawer is modal with an inert background and a Tab trap.

**Rationale.** A bulk action whose visible label names fewer rows than it
modifies destroys trust, and a 10-second POST is indistinguishable from a dead
control. Scoping the action, updating locally, and making the server read only
the required view rows keeps both correctness and perceived speed.

**Trade-offs accepted.** A shown batch cannot advance the global watermark, so
the seen-id set is bounded at 2000 ids and compacted by trimming oldest
timestamps; older unread items require another explicit shown batch. Cached
panels can show stale content briefly while the background refresh runs, marked
`Updating…`.

**Implements.** [`app/support/ui/js/aside.js`](app/support/ui/js/aside.js) ·
[`app/support/ui/css/aside.css`](app/support/ui/css/aside.css) ·
[`app/module/wos/server.py`](app/module/wos/server.py) ·
[`spec/ui.spec`](spec/ui.spec) · [`app/support/tools/ui_audit.py`](app/support/tools/ui_audit.py).

### 2026 — Existing host converted to the cluster on its existing CouchDB volume

**Question.** The host still ran standalone `autoregia` and `couchdb`
containers, while `make deploy-cluster` targeted Compose-managed containers and
an empty `couchdb_data` volume. How do we convert without losing the 80
databases?

**Decision.**
1. **Attach the data volume, don't copy it.** The Compose logical volume
   `couchdb_data` now names the existing `couchdb-data` volume. The new
   CouchDB container mounts the same host volume; no transfer and no duplicate.
2. **Free the names without deleting.** Stop the standalone app and CouchDB,
   rename their containers to `*-precluster`, and keep the old volume intact.
3. **Pin the image during conversion.** `COUCHDB_IMAGE` parameterises the
   Compose CouchDB image; the migration ran `couchdb:3.5@sha256:7219…` (3.5.2.1)
   rather than pulling 3.5.3, so the on-disk format is unchanged.
4. **Verify data before cleanup.** All 80 database names matched, total doc
   counts moved only by live writes, and the new volume inspected as
   `couchdb-data`. The precluster containers and the 525 MB volume backup stay
   as rollback until manually removed.
5. **No `down -v`.** `deploy-cluster-down` keeps the volume; an explicit
   migration is required to move CouchDB into Compose ownership in the future.

**Rationale.** A named volume is already a host-level mount, not container
state. Copying 1.1 GB only to keep a Compose name would add risk and disk use
without protecting anything the backup does not already protect.

**Trade-offs accepted.** The new Compose CouchDB writes to the same volume, so
rollback to the old container is safe only while the CouchDB version stays
3.5.2.1; restore the backup if upgrading. Compose still warns that the volume
was not created by Compose, which is expected for an adopted volume.

**Implements.** [`ops/cluster/compose.yml`](ops/cluster/compose.yml) ·
[`spec/cluster.md`](spec/cluster.md) · [`AGENTS.md`](AGENTS.md).

### 2026 — Deployment is a cluster, with an app-only scope

**Question.** Autoregia ran as one host-networked container beside CouchDB,
Nitter and Redlib, while CTES queue workers lived inside the Flask process.
Should the whole cluster move to Swarm, and should every tool become its own
container?

**Decision.**
1. Make the declared cluster the deployment unit. `make deploy-cluster`
   owns `couchdb`, `autoregia`, `redis`, `nitter`, `nitter-redis`, `redlib`,
   `ctes-worker` and `ctes-runtime-heavy` from `ops/cluster/compose.yml`.
   `make deploy-autoregia` is the part deploy: it checks the external
   CouchDB, starts only the app, and never creates, restarts or removes the
   store. Every other `deploy-<part>` starts only its component.
2. The cluster uses a dedicated CTES worker (`worker.py`, same image,
   `CTES_QUEUE_WORKER=0` in the app) and a warm heavy runtime
   (`Dockerfile.ctes-runtime` + `runtime_agent.py`). `wos-ivs` and
   `wos-semantic` declare `runtime: heavy`; the app-only deploy has no heavy
   profile and falls back to lexical WOS scoring.
3. Do not give CTES the Docker socket in the cluster, worker or heavy
   scopes. The isolated per-run runner remains a later profile with its own
   socket policy.
4. Segregate at the image and build level: the IVS model lives in the heavy
   image's own layer before `COPY app`, the model path is in `.dockerignore`,
   the app image is reused by the worker, and the app image carries no model.
5. Declare `market-research` as a no-container ACMS node served by Autoregia;
   make Nitter, Nitter's Redis and Redlib optional cluster members. Keep
   `epistecnica` outside the cluster.

**Rationale.** A single-host personal system needs less orchestration, not
more. Swarm changes service discovery and networking but does not make image
layers cache or make a cluster smaller. Splitting cluster scope from app scope
lets the data plane stay independent while heavy dependencies and parallel
workers remain optional.

**Trade-offs accepted.** The Compose stack bind-mounts the CTES packages
directory so a runtime registration is visible to the worker and heavy
runtime; a production multi-node profile will need a named volume and a
bootstrap step. The app-only deploy reaches CouchDB through the Compose
service name (or `AUTOREGIA_COUCHDB_URL`), and the cluster deploy still uses
the `couchdb-data` volume.

**Implements.** [`ops/cluster/compose.yml`](ops/cluster/compose.yml) ·
[`Dockerfile`](Dockerfile) · [`Dockerfile.ctes-runtime`](Dockerfile.ctes-runtime) ·
[`worker.py`](app/module/ate/tool/ctes/worker.py) ·
[`runtime_agent.py`](app/module/ate/tool/ctes/runtime_agent.py) ·
[`spec/cluster.md`](spec/cluster.md) · [`spec/ctes/spec.md`](spec/ctes/spec.md) ·
[`spec/acms/spec.md`](spec/acms/spec.md)

### 2026 — A three-family typography system with DM Mono

**Question.** The shared UI had drifted into every surface recombining type
primitives, carrying stray 700 weights, raw tracking/leading values and five
copies of the font files. IBM Plex Mono also read as a coding face rather than
an editorial one.

**Decision.**
1. Keep three functional families only: Spectral for editorial display/prose,
   Inter for UI/body, and DM Mono for IDs, data, code and timestamps. Stack
   fallbacks are the primary family plus the generic `serif`/`sans-serif`/
   `monospace`; no platform-specific family names remain.
2. Adopt a deliberate role scale: display `--text-4xl`/1.10, headline
   `--text-3xl`/1.20, title `--text-2xl`/1.20, subtitle `--text-xl`/1.35,
   body `--text-md`/1.60, secondary `--text-base`/1.50, caption 12/1.40,
   label 11/1.40, micro 10/1.40. Weights are 400/500 plus 600 for emphasis.
3. Normalize tracking and leading to tokens across first-party CSS, remove
   `font-weight: 700`, remove per-module font copies, replace hardcoded chart
   font names, and regenerate the token export and `/ui/` asset hashes.
4. Add a typography lint pass for families, weights, tracking, leading and
   per-module font files so the standard cannot silently drift again.
5. Market Research follows the same shared type system and pin.

**Rationale.** A knowledge interface needs an editorial voice, a UI voice and
a technical voice. That is three roles, not three unrelated aesthetics. DM Mono
keeps the technical voice without the coding-font texture of IBM Plex Mono.

**Trade-offs accepted.** Some small-label tracking shifts to the shared token
scale, and all surfaces take the new display/heading proportions. The default
generic fallbacks can still resolve to platform fonts when a glyph is missing;
that is the only remaining platform variance.

**Implements.** [`tokens.css`](app/support/ui/css/tokens.css) ·
[`fonts.css`](app/support/ui/css/fonts.css) ·
[`base.css`](app/support/ui/css/base.css) ·
[`standalone.css`](app/support/ui/css/standalone.css) ·
[`styleguide.html`](app/support/ui/styleguide.html) ·
[`ui_audit.py`](app/support/tools/ui_audit.py) ·
[`spec/ui.spec`](spec/ui.spec) ·
[`projects/market-research/`](projects/market-research/)

### 2026 — External projects as submodules on the shared UI layer

**Question.** Market Research already existed as an external static site, but
it carried its own tokens, fonts, theme toggle, topbar and footer. How should
an outside project enter Autoregia without becoming an exception to the UI
standard?

**Decision.**
1. `market-research` is a git submodule at `projects/market-research` and is
   served read-only from `public/` by the generic ATE static-project adapter
   at `/ate/tool/market-research/`; its TOOLS entry now points at the real
   mount instead of a placeholder.
2. Convert the site to the shared `/ui/` layer: tokens, fonts, standalone
   aliases and responsive contract are linked on every page; the local
   token/font/theme files are deleted. The site is light-only, uses the
   canonical type scale, breakpoints and palette, and carries the shared
   skip link, topnav, placenav and plate footer.
3. Keep project ownership narrow: `public/main/styles.css` owns notebook
   components and chrome composition; place stylesheets own only their own
   layout/controls; `public/design.spec` is a project extension that defers
   to `spec/ui.spec`. All 54 pages are converted, and the project README now
   describes the mounted `/ui/` setup.
4. `version_assets.py` stamps `/ui/` refs in `projects/*/public/**/*.html`,
   `ui_audit.py` lints those files and adds market-research surfaces, and the
   workflows checkout submodules recursively through a `SUBMODULE_TOKEN`
   repository secret. A small ATE static-mount test joins `make test`.

**Rationale.** A submodule keeps the outside project independently owned and
pinned while the static adapter gives it one predictable URL and no live
service to run. The shared `/ui/` conversion is the only way the project can
claim the same design system; mounting the old standalone site unchanged
would have preserved a second visual language inside Autoregia.

**Trade-offs accepted.** The submodule must be pushed before a fresh clone or
CI can resolve the parent gitlink. The converted site is no longer
self-contained for standalone nginx preview: `/ui/` assets and the Autoregia
context links assume the Autoregia mount. Market Research loses its own dark
theme and vendored font payload in exchange for one canonical light layer.

**Implements.** [`projects/market-research/`](projects/market-research/) ·
[`public/design.spec`](projects/market-research/public/design.spec) ·
[`ate/server.py`](app/module/ate/server.py) ·
[`test_ate_static.py`](app/module/ate/test_ate_static.py) ·
[`ui_audit.py`](app/support/tools/ui_audit.py) ·
[`version_assets.py`](app/support/tools/version_assets.py) ·
[`ui.yml`](.github/workflows/ui.yml) ·
[`deploy.yml`](.github/workflows/deploy.yml) ·
[`AGENTS.md`](AGENTS.md)

### 2026 — Shared shell beauty uplift: editorial masthead and one ledger grammar

**Question.** The UX/UI audit found the surfaces cohesive but visually flat:
application headers read as utility bars, WOS rendered its six overview
figures as icon cards, and GIS clipped its index table at 1440 and the whole
home at 390. The user rejected treating the shared template as a defect and
asked to raise the beauty of the one template rather than fork per-system
layouts. A follow-up polish pass extended the same editorial register across
remaining tables, charts, cards, empty states and custom mastheads without
changing layout or behavior.

**Decision.**
1. Keep one shell. Beautify the shared layer: `.content-header` in
   `layout.css` becomes the single editorial masthead (display title at
   `--text-3xl`/weight 500, hairline with a 64px `--rule-gold` terminal,
   stacked actions below 640px); `shell.css` moves the active nav item to an
   Oxford-tinted selected state with an Oxford left rule, adds a short gold
   rule to the shared empty state, and turns WOS’s six-figure `.ov-stats`
   overview strip into the same ruled KPI ledger used elsewhere. Icon tiles
   above ledger numbers (`.ov-kic`, `.ix-stat-icon`, `.ov-stat-ic`) are
   hidden as ornament, static chart cards no longer lift, and shared table
   hover uses `--gold-tint`.
2. Fix GIS clipping in CSS only: `.home` and its children get `min-width: 0`
   with `minmax(0, 1fr)` columns, and the index table’s track widths and
   `min-width` fit the main column at 1440 while still scrolling inside its
   card on phones.
3. Polish the remaining surfaces in CSS only: headings balance and prose/card
   copy wraps `pretty`; tabular figures cover tables and chart/KPI values;
   interactive cards deepen their border and gain `--shadow-sm` on
   hover/focus across shared cards and standalone portal plates; tool-local
   mastheads (WOS/CTES, ACMS, CSS) mirror the shared hairline + gold-terminal
   rule; KPI labels settle on one `--font-body` uppercase voice at `--text-xs`
   with tighter value rhythm; table rows transition to `--gold-tint`; empty
   states get an italic Spectral voice, a gold rule in feeds, and collapsed
   chart height.
4. Document the masthead, ledger, card-state, table/chart and empty-state
   rules in `spec/ui.spec` §4.4/§7.2/§7.8/§7.11 and demonstrate the masthead
   and ledger in `/ui/styleguide.html`.

**Rationale.** Beauty in this register comes from typography, rhythm,
hairline craft and one consistent composition — not from new per-screen
layouts. A single ledger grammar makes WOS read in the same print register as
GIS and MAD, and fixing GIS at the layout source removes clipping without
touching behavior. Extending the same grammar to the remaining surfaces
removes the last utility-register corners without adding a second visual
system.

**Trade-offs accepted.** WOS loses its decorative icon tiles in exchange for
ruled figures and more room for values. No routes, copy, markup structure,
JavaScript behavior, component semantics or design tokens changed; targeted
per-system CSS is touched only where shared rules do not reach (ACMS/CSS, the
tool-local ledgers and the standalone portal plates).

**Implements.** [`base.css`](app/support/ui/css/base.css) ·
[`components.css`](app/support/ui/css/components.css) ·
[`layout.css`](app/support/ui/css/layout.css) ·
[`shell.css`](app/support/ui/css/shell.css) ·
[`views.css`](app/support/ui/css/views.css) ·
[`styleguide.html`](app/support/ui/styleguide.html) ·
[`spec/ui.spec`](spec/ui.spec) ·
[`gis/views.css`](app/module/gis/static/css/views.css) ·
[`wos.css`](app/module/wos/static/css/wos.css) ·
[`ctes.css`](app/module/ate/tool/ctes/static/css/ctes.css) ·
[`acms.css`](app/module/ate/tool/acms/static/css/acms.css) ·
[`scheduler.css`](app/module/ate/tool/css/static/css/scheduler.css) ·
[`aoos/views.css`](app/module/aoos/static/css/views.css) ·
[`acsms/views.css`](app/module/acsms/static/css/views.css) ·
[`ags.css`](app/module/ags/static/css/ags.css)

### 2026 — AGS is an index of grounding notes, not a file browser

**Question.** The AGS notes navigator copied a file-tree/search model the
corpus did not need, and the `/ags/` plate framed the whole system as
“Policy.” The agent needs a compact AGS index and a readable policy chapter,
not a second file manager or a book-contents treatment.

**Decision.**
1. `/ags/` is the **AGS index**, not a “Policy” page: the masthead names the
   grounding system; policy is the document type implemented today.
2. The corpus renders as compact note cards — note icon, title, short
   summary — four across. The browser measures the viewport, keeps at least
   one full row, and paginates the rest client-side. Search is a GET form
   under the masthead, over title, summary, tags, keywords, and body, with
   `@tag` filters and gold term marks. No tree, folder view, word counts, or
   raw `.md` links.
3. Chapters move to clean URLs at `/ags/policy/<slug>`; the chapter shell
   keeps the article measure, TOC, focus, print, and previous/next pager.
   `/ags/policy/<slug>/source` is the only raw view; the chapter footer
   carries `About` and `Docs`, not raw markdown.
4. The index is server-rendered from front matter `order`, `summary`, `group`
   and `tags`; one summary per note. The chapter body still uses the shared
   `/ui/js/md.js` renderer.
5. Old `/ags/notes/…` and `/ags/policies/*.html` URLs 301. `index.md` is
   removed; seven policy chapters are the corpus.
6. The navbar carries the Autoregia mark and the AGS context; the footer is
   Autoregia on the left with `About` and `Docs` on the right. The
   right-side global links are removed from the navbar.

**Rationale.** Seven documents do not need a file browser. The four-up card
index makes each note legible at a glance, and viewport-fit rows keep the
index composed on a laptop or phone instead of leaving a fixed page size
half-empty. The mark carries the global identity without turning the navbar
into a second menu; the footer is a quiet colophon. The chapter reader remains
a proper document. The old navigator's tree, folder view, and per-file
chrome were scale machinery imported from Epistecnica, not requirements of
this corpus; search survives as one quiet field under the masthead.

**Trade-offs accepted.** Search is server-side GET rather than instant
filtering, so it is addressable and works without JavaScript; pagination is
client-side, so a no-JS reader sees every card and no pager; the chapter body
remains client-rendered by the shared markdown renderer, so a no-JS reader
gets the source endpoint instead of the body.

**Implements.** [`app/module/ags/server.py`](app/module/ags/server.py) ·
[`index.html`](app/module/ags/index.html) ·
[`chapter.html`](app/module/ags/chapter.html) ·
[`static/css/policy.css`](app/module/ags/static/css/policy.css) ·
[`static/js/index.js`](app/module/ags/static/js/index.js) ·
[`static/js/search.js`](app/module/ags/static/js/search.js) ·
[`static/js/chapter.js`](app/module/ags/static/js/chapter.js) ·
[`notes_index.py`](app/module/ags/notes_index.py) ·
[`spec/ags/policy.md`](spec/ags/policy.md) ·
[`test_ags.py`](app/module/ags/test_ags.py)

### 2026 — AGS notes: a read-only markdown navigator, copied as a model

**Question.** The AGS policy corpus was seven standalone HTML pages served
statically. The agent needed to browse, read, and search the grounding notes
as files — the Epistecnica file display system — without importing its
scale machinery, its theme, or a second markdown renderer.

**Decision.**
1. AGS becomes a mounted subsystem (`app/module/ags/server.py` in
   `SUBSYSTEMS`); the root `/ags/` plate routes are removed.
2. The corpus moves to `app/module/ags/notes/` as tagged markdown: front
   matter `tags` (controlled facets + first corpus tag), `summary`, `order`,
   `keywords`; title from the first `#`. The seven policy pages are converted
   once by a text-parity-checked tool and their legacy URLs 301 to the notes.
3. The navigator at `/ags/notes/` is read-only: a tree, `?p` / `?dir` / `?q`
   state, `@tag` filters, full-text search over one in-process index, and the
   shared `/ui/js/md.js` renderer. No build step, no generated index, no DB.
4. Search and rendering stay client-side; the server owns only the index,
   raw markdown, images, and safe path resolution.
5. The design follows `design.md` and the `/ui` shell — no foreign theme,
   no vendored marked/MathJax, no pins/changelog/QA surfaces from the source.
6. `thresholds.json` moves to `app/module/ags/data/` (machine data, not a
   note) and the Situation reads it there.

**Rationale.** The source system's useful core is its model — files as truth,
an index over them, URL-addressable navigation, tags in front matter, one
reader — not its 47 MB of generated indexes or its dark ambient theme.
Autoregia already owns a safe markdown renderer and a design system; copying
the model into ~600 lines keeps the corpus auditable and the surface
consistent with every other sub-system.

**Trade-offs accepted.** No in-browser editing (the repository is the
editor); no per-file changelog or pins; search is client-side, which is right
for a corpus this size and would need revisiting only if it grew by orders of
magnitude. Old policy bookmarks take one redirect hop.

**Implements.** [`app/module/ags/server.py`](app/module/ags/server.py) ·
[`notes_index.py`](app/module/ags/notes_index.py) ·
[`notes/`](app/module/ags/notes/) ·
[`notes.html`](app/module/ags/notes.html) ·
[`static/js/notes.js`](app/module/ags/static/js/notes.js) ·
[`spec/ags/notes.md`](spec/ags/notes.md) ·
[`ags_policies_to_md.py`](app/support/tools/ags_policies_to_md.py) ·
[`app/app.py`](app/app.py) · [`situation.py`](app/support/situation.py)

### 2026 — AGS is drawn once, in Grounding System

**Question.** The Forma plate carried AGS twice: the Grounding System tile
was clickable as a whole and showed no chip, while the Feedback card carried
the `AGS` chip. Every other system appears once, as a named chip inside its
card. Which card owns AGS?

**Decision.**
1. Grounding System keeps AGS: the card becomes a normal card (no tile-wide
   link) with an `AGS` chip at `translate(0,31)`, matching MAD · GWOB · PKS ·
   GIS · ACSMS · AOOS · ATE.
2. Feedback loses the `AGS` chip and becomes an unlinked stage card
   (`observe · adapt`) — outcome assessment, not a system surface.
3. The plate's `aria-label` stops attributing Feedback to AGS; Grounding
   System remains the one AGS chip.

**Rationale.** One system, one chip: the diagram should show where a system
lives, not link the same tool from two cards. Grounding is the agent's
substrate (identity · stance); feedback is a stage the loop passes through.

**Trade-offs accepted.** Feedback is no longer a click target — the `/ags/`
entry point moves from the right-hand card to the grounding card. The earlier
"AGS owns Feedback" entry stays as history; some stages stay unexternalized.

**Implements.** [`app/index.html`](app/index.html) (Forma SVG)

### 2026 — The Situation is a brief about the agent, not a mock dashboard

**Question.** The landing plate carried a "Situation" card of invented state —
`Thu 4 Jul`, `117/112 h`, `62/100 energy`, `1.4k/2.4k EUR`, two AGS policy
violations, and the note *"no system implements this stage yet"*. Meanwhile
MAD, AOOS, WOS, PKTS, PWTS, GIS, ACSMS and PKS held exactly that state behind
working APIs. Should the card stay a vision, or become a reading?

**Decision.**
1. **The Situation is composed, never written.** `app/support/situation.py`
   reads the mounted sub-systems in-process (`compose_from_mounts`) and returns
   one brief: posture, reading, seven sections, up to four tensions, and the
   sources that answered. Served at `GET /api/situation` (`?format=text` for a
   plain-text brief an agent can read without a browser).
2. **The subject is the agent, not the services.** Sections are faculties —
   what you noticed (WOS), what you want (MAD intents), what you took on and did
   (AOOS), how you are attending (PKTS · PWTS), what you know (GIS · PKS), what
   you are becoming (ACSMS). GWOB is the observation gateway; it labels the
   two observation rows rather than being a system in its own right.
3. **Tensions only where the data supports them**, in the order a person needs
   them: acting without stated intent, a committed intent with no action, a
   declared capacity ceiling exceeded, neglect (`target_per_week` vs
   `last_practiced`), blocked actions, stale instruments, stale world, aging
   work. The card carries three; the rest stay in the reading and sections.
5. **Presentation is a note, not a dashboard.** The card keeps the same
   information — three tensions, seven readings, sources — and changes only
   how it is set. Two families with jobs: **sans states** (answers, evidence,
   captions, 14/12 px), **serif judges** (title 20, claims 16, questions 14),
   **mono cites** (11 px). Claims carry severity by colour (ink-0 for the
   sharpest, ink-3 for the rest), not by size. The seven readings sit on a
   `216px / 1fr / 64px` grid — question · answer · source — and the header is
   fixed while only the body scrolls, with a bottom fade when it does. The
   ledger stacks at 860 px (not 640), source links carry a 28 px target, and
   the bands are `h3` over a `ul`. No uppercase, no pills, no boxed table;
   three rules: the header hairline, the band's left rule, the gold colophon.
   The card is 880 px wide and fits a 900 px-tall window.
6. **The card is a modal**, summoned from the action rail or `/#situation`;
   the inline-vs-modal viewport heuristic (and its `sit-inline` body class)
   is gone, and so is the nav twin. The Forma plate's Situation Model chip is
   no longer dashed with "no dedicated system yet": it is a solid card
   reading `this view`.
7. **Absence is reported.** A subsystem that does not answer yields
   `no reading`, a lower `reporting n/6`, and no tension built from it.

**Rationale.** The old card asserted an over-commitment and a sleep-floor
breach no system ever measured. A brief is only worth reading if every claim
can be traced and withheld when unread — and Autoregia already held the facts.

**Trade-offs accepted.** The brief speaks in the agent's voice from template
rules, not interpretation: no model writes the reading, so it cannot explain
*why*. `capacity_hours_week` stays null until declared in policy, so capacity
appears as a statement rather than a violation. The modal caches for 60 s.

**Implements.** [`app/support/situation.py`](app/support/situation.py) ·
[`app/support/test_situation.py`](app/support/test_situation.py) ·
[`app/app.py`](app/app.py) (`/api/situation`) ·
[`app/module/ags/policies/thresholds.json`](app/module/ags/policies/thresholds.json) ·
[`app/index.html`](app/index.html) · [`Makefile`](Makefile)

### 2026 — Forma: equal bands, feedback observes the World

**Question.** The new three-band Forma still read slightly wrong: the Feedback
line left Execution while the observation target is the World, the Adaptation
& Improvement band was narrower than the Deliberative Cycle, and the perceive
and reads returns crossed each other.

**Decision.**
1. **Feedback observes the World**: the dashed `observe` edge now runs World →
   Feedback, in the same right-hand column as `act` (Execution → World). One
   vertical chain: Execution → World → Feedback.
2. The **Adaptation & Improvement Cycle band** is now the same width as the
   Deliberative Cycle (948), shares the same label position (x=60) and the same
   `cyc-lbl` treatment; its three cards are spread across it, and Feedback sits
   outside it on the right, mirroring Execution above.
3. **No crossings**: `reads` is a clean route from Agent Knowledge to the
   Situation Model; `perceive` is the outer frame return (World right → around
   the plate → Perception left); `act` and `observe` share the right column;
   `adaptations` is a short horizontal inside the band's right edge.
4. ViewBox grows to 1400×860 to hold the outer return, with legend and folio
   moved below it.

**Rationale.** The picture now states the loop in three clean readings: the
Deliberative Cycle acts on the World, the World feeds Feedback, and the bottom
band adapts. Equal band widths make the two cycles read as peers rather than a
primary panel and an afterthought.

**Trade-offs accepted.** The perceive return is long (an outer frame), and the
plate is taller.

**Implements.** [`app/index.html`](app/index.html) (Forma SVG)

### 2026 — Forma reads as three bands

**Question.** The Forma plate packed the World, the agent band and Feedback
into one lower row; the World sat at the far left while Execution acted on it
from the far right, and the band caption (“The Agent · what the agent is,
knows, and can do”) floated above the cards instead of naming a cycle.

**Decision.**
1. Split the lower half into **three bands**: Deliberative Cycle (row 1),
   **World alone** (row 2, under Execution), and the **Adaptation & Improvement
   Cycle** (row 3: Grounding System · Agent Knowledge · Capability Growth ·
   Feedback).
2. Rename the band to **Adaptation & Improvement Cycle** and style its label
   like “Deliberative Cycle” — inside the band, top-left, uppercase gold —
   instead of the centered register caption.
3. Reroute the edges for clarity: `act` is now a short Execution → World
   vertical; `perceive` is the long World → Perception return; `observe` runs
   around the World on the right; `reads` leaves Agent Knowledge for the
   Situation Model; `adaptations` stays a short Feedback → Growth arrow.
   Rounded joins and consistent stroke caps throughout.
4. Grow the viewBox to 1400×800; legend and folio move down with the band.

**Rationale.** The plate now reads top-to-bottom as loop → world → adaptive
capacity. The World is neither an agent nor a cycle, so it gets its own line;
the band label states what the four cards actually form.

**Trade-offs accepted.** The perceive return crosses the reads line once
(unavoidable in a closed loop with World on the right). Row 2 is sparse by
design — one card and the return line.

**Implements.** [`app/index.html`](app/index.html) (Forma SVG)

### 2026 — Intent Management moves into MAD; AOOS shows intents read-only

**Question.** AIAS was a separate subsystem with its own database, a mutable
`status` field and a scheduler, while MAD already provided immutable records,
append-only annotations, tags and typed links. If Intent Management is a
record discipline, why is it a second system?

**Decision.**
1. Remove AIAS: module, spec, database, subsystem mount, landing chip, search
   source, docs rows and every cross-reference. `/aias/` 404s.
2. An intent is a **MAD record**: `record_type: "Intent"`, content/detail/tags
   immutable, lifecycle as `kind:"lifecycle"` annotations
   (`Generated → Selected → Committed → Fulfilled/Dropped`), status **derived**
   from the latest one.
3. MAD serves the **Active Intent Set** at `/api/intents/active-set` — counts
   and grouped intents, computed, no scheduler. The Forma Intent Management
   chip points at **MAD**.
4. **AOOS gains a read-only Intents view**: it fetches MAD, groups Triage /
   Active / History, shows tags and linked actions. It writes nothing.
5. The intent→action link is **manual metadata**: `committed-to` /
   `fulfilled-by` on the MAD record, pointing at an `ACT-…` id. MAD's relation
   composer now accepts an external action id, so the link is one user edit,
   not an integration.
6. ACMS retires its `/aias/` mount check; existing databases drop
   `t-mount-aias` at startup.

**Rationale.** A second store for commitments duplicates the record system and
drifts from it. Treating intent as a record type keeps the audit trail natural
(annotations) and lets AOOS read the commitments without owning them.

**Trade-offs accepted.** No scheduler and no scoring — the Active Intent Set is
the set of records whose latest lifecycle annotation is Selected/Committed.
Lifecycle annotation text is the state (validated by convention, not a schema).
The AOOS view is deliberately read-only; creating, selecting and dropping stay
in MAD.

**Implements.** `app/module/mad/intents.py` · `app/module/mad/server.py` ·
`app/module/aoos/static/js/intents.js` · `app/module/mad/static/js/record.js` ·
`app/index.html` · `spec/`

### 2026 — PRAS is removed; AGS owns Feedback; the Forma band is retitled

**Question.** The control loop carried a Feedback subsystem (PRAS) that wrote
deliberations about intention–outcome gaps. The Landing's Forma diagram still
drew an "Agent" card with AGS and GIS inside, a PRAS chip in Feedback, and
uppercase eyebrow labels (`WORLD`, `AGENT`) that no other card used. Which of
these still describe the model?

**Decision.**
1. Remove PRAS entirely: module, spec, subsystem mount, deliberations, search
   source, in-app links, AIAS/AOOS/ACSMS copy, loop mock organ, and every
   cross-reference. `/pras/` 404s; the subsystem list drops to 11.
2. **AGS owns the Feedback stage**: the Feedback card shows AGS, and the specs
   describe feedback as grounding — comparing the observed outcome against
   intention and detecting drift — rather than a deliberation corpus.
3. The Forma lower band retitles its first card **Grounding System**
   (`identity · stance`) and links the whole tile to `/ags/`; **GIS moves to
   Agent Knowledge** beside PKS; the Feedback chip becomes AGS.
4. Remove the `num-sub` eyebrow labels (`WORLD`, `AGENT`) and their
   `card-top-sub` divider; every lower-band card now uses the same gold top
   rule as the upper band.
5. The ACMS seed drops its `/pras/` mount check; existing databases retire
   `t-mount-pras` at startup so no probe chases a 404.

**Rationale.** A feedback *tool* that no interface calls is a concept, not a
system; grounding already compares outcome with intention, so the stage keeps
its meaning with AGS. The diagram now states one thing per card and one accent
per band.

**Trade-offs accepted.** The PRAS deliberations are deleted, not archived
(confirmed). Historical log entries still mention PRAS. The loop's mock
feedback events are attributed to AGS, so the dashboard keeps a Feedback stage
without a dedicated tool.

**Implements.** `app/module/ate/tool/acms/` (seed + retirement migration) ·
`app/index.html` (Forma SVG) · `app/about.html` · `app/docs.html` ·
`spec/` · `app/module/loop/data/` · `AGENTS.md`

### 2026 — CES is removed; CTES is the execution tool

**Question.** The toolbox carried two execution surfaces: the Computation
Execution System (CES, an environments/sessions runner) and CTES (task
lifecycle, queue, runs, audit). CTES had absorbed the work, WOS already
delegates to it, and CES's plate, API and DOM contract were maintenance
without a consumer. What should the toolbox keep?

**Decision.**
1. Delete the CES tool (`app/module/ate/tool/ces/`), its static assets, data,
   tests and its conceptual spec (`spec/ces/`).
2. Remove it from the ATE registry, `make test`, `prefix_assets`, the UI audit
   surfaces and the docs plates. `/ate/tool/ces/` now 404s.
3. Re-point every cross-reference to CTES (specs for CTES, GCAL, SARL, SOPCS,
   AIAS, ACSMS; the loop's mock organs; tool copy), rather than leaving
   dangling links or CES-shaped prose.

**Rationale.** A toolbox with two execution tools splits the mental model and
the maintenance. CTES is the one that runs, journals and audits work; keeping
CES meant documenting an environment broker nobody calls. Removing the tool
also removes the confusing "who executes?" question from every sibling spec.

**Trade-offs accepted.** No compatibility redirect: the tool is gone, not
renamed, so old CES links 404 by design. Historical log/design entries still
mention CES as history.

**Implements.** `app/module/ate/server.py` · `Makefile` ·
`app/support/tools/{prefix_assets,ui_audit}.py` · `spec/` ·
`app/about.html` · `app/module/loop/data/`

### 2026 — ATE is a toolbox of cards, not a table

**Question.** The toolbox plate listed every tool as a full-width row — a
table of contents that read like a spreadsheet. Nine tools, each with an icon,
a name and a sentence, were presented as prose rows that had to be read one by
one, and the chrome (tool links in the navbar, a breadcrumb) repeated what the
page itself was for.

**Decision.**
1. Render each tool as a **compact card** — icon, id, name, three-line
   summary, category — in a four-up grid (three at 1024, two at 780, one at
   520). The card is the index; scanning replaces reading.
2. Give the registry an `icon` and a `category` per tool; icons come from the
   shared `/ui/js/icons.js` registry, categories drive the filter.
3. Add a **filter**: free-text search (id, name, summary) plus category chips,
   live count, empty state, `/` focuses the search. Client-side only.
4. Left-align the masthead: eyebrow, `h1` with the real name, then a
   blockquote description on a 2px gold rule. No centered lockup, no divider.
5. Trim the chrome: navbar is brand + About/Docs only; the tool links and the
   `← Index` breadcrumb go away. `/` serves the static plate again — the
   registry-driven navbar generator is deleted with the links.

**Rationale.** Nine tools fit in two rows of cards; recognition beats
sequential reading, and the page’s own content is the index. Repeating the
tool list in the navbar made the plate a second navbar plus a table.

**Trade-offs accepted.** This departs from `ui.spec` §12’s “siblings in the
navbar”: the cards *are* the index, the navbar keeps the parent (Autoregia)
and About/Docs. A tool with no destination stays a non-link card.

**Implements.** [`app/module/ate/static/index.html`](app/module/ate/static/index.html) ·
[`app/module/ate/server.py`](app/module/ate/server.py) (icon + category per tool)

### 2026 — ACMS: the cluster monitor takes its real name (and the plate gets audited)

**Question.** ACIMS described itself as "Computation Infrastructure
Monitoring" while the thing it observes is a **cluster** of containers and
services. The acronym also collided with the existing ACSMS. At the same
time, a design audit of the ATE plate (`/ate/`) found the toolbox's own
front door had drifted: `/ate/index.html` 404s, the navbar listed six of nine
tools, the footer missed the shared rails, and one card linked to `#`.

**Decision.**
1. Rename the tool to **ACMS — Autoregia Cluster Monitoring System**: id,
   folder, CSS prefix, JS global, test module, database, spec and docs.
2. Keep the shipped URL alive: `/ate/tool/acims/*` 302s to
   `/ate/tool/acms/*`. Legacy environment variable names (`ACIMS_*`) remain
   accepted for one release, with `ACMS_*` winning when both are set.
3. Replicate the `acims` database into `acms` with CouchDB `_replicate` and
   leave `acims` untouched as an archive (same precedent as `mad` from `pbs`).
4. Fix the plate at its root cause rather than its symptoms: the navbar is
   **generated from the tool registry** by the server, so it cannot drift;
   `/ate/index.html` becomes a canonical alias; the footer adopts
   `.plate-footer` on the navbar rails; cards use real heading levels; a
   registry entry with no destination renders as a non-link "link pending"
   card; the fetch has an error state and escapes its data.
5. Retone interaction to oxford (hover, affordance) and keep gold for the
   editorial eyebrow/rule, per `design.md` §2.4. Restore the `← Index`
   breadcrumb the dead `.back` styles were written for.

**Rationale.** A name is a claim: "computation infrastructure" describes a
host, "cluster" describes what ACMS actually models — nodes, dependencies and
root causes. And a plate whose chrome is a hand-maintained copy of the
registry is a plate that will be wrong; generating the navbar from the same
registry the cards read removes the class of defect, not just this instance.

**Trade-offs accepted.** The full internal rename touches every selector and
package name (mechanical, covered by tests and the UI audit). A rename with a
one-letter neighbour (ACMS ↔ ACSMS) needs the expansion spelled out in cards
and docs. The plate's navbar now depends on the server rendering the page
rather than serving the file raw — a deliberate exchange of "static file" for
"cannot drift".

**Implements.** [`spec/acms/`](spec/acms/) ·
[`app/module/ate/tool/acms/`](app/module/ate/tool/acms/) ·
[`app/module/ate/static/index.html`](app/module/ate/static/index.html) ·
[`app/module/ate/server.py`](app/module/ate/server.py)

### 2026 — ACIMS models the cluster, not the host

**Question.** ACIMS phase 1 observed a machine: resource gauges plus a register
of checks. But the Autoregia substrate is not a machine, it is a **cluster of
cooperating nodes** — the application container, the document store, the
cache, the mirrors that feed WOS. How should the monitor be re-centred so that
"is the cluster working?" has one answer instead of twenty check verdicts?

**Decision.**
1. Make the **node** the unit of observation. A node declares a `container`,
   a set of child checks and the nodes it `depends_on`; the seed declares
   Autoregia, CouchDB, Redis, Nitter, Nitter's Redis and Redlib. Membership is
   explicit — other containers on the host are named as unmanaged, never
   absorbed.
2. Add a **Docker plane** (`docker_view.py`) behind a read-only socket mount:
   container state, health, restarts, uptime, and per-node CPU/memory/net
   stats. Whitelisted fields only; `Config.Env` is never read. No mutating
   call exists anywhere in ACIMS.
3. Split the verdict: `own = worst(container, dependencies)` and
   `reported = worst(own, child checks)`. Incidents follow **own**, so a
   failing check cannot keep its own symptom suppressed, while a container
   that takes the node down collapses its children with `caused_by`.
4. **One root cause, one incident.** A node incident suppresses its child
   incidents from the register; a down dependency degrades its dependents
   (nitter without its Redis is degraded, not failed). Recovery releases the
   children and resolves the node incident.
5. Rebuild the plate around it: **Cluster** is the landing surface (node
   cards, dependency strip, root-cause queue, Docker state), with a node
   detail page; Targets becomes **Checks**, scoped by node; incidents gain a
   `Caused by` column and hide suppressed rows unless viewing *all*.

**Rationale.** Cluster monitoring is not "more checks"; it is a different
unit of accounting. The observer must know which container the checks belong
to, and which failure explains which. Otherwise a restart produces an alarm
storm that describes symptoms and hides the cause.

**Trade-offs accepted.** The socket is read-only but still broad read access
in principle; the whitelist and the no-env rule contain it, and a
socket-proxy can be substituted later. Nodes without a container (a host
Redis, Nitter's own cache) are judged on thinner evidence — stated in their
descriptions rather than faked. Unrelated containers are invisible until
declared.

**Implements.** [`spec/acims/spec.md`](spec/acims/spec.md) ·
[`docker_view.py`](app/module/ate/tool/acims/docker_view.py) ·
[`nodes.py`](app/module/ate/tool/acims/nodes.py) ·
[`engine.py`](app/module/ate/tool/acims/engine.py) ·
[`data/seed.json`](app/module/ate/tool/acims/data/seed.json)

### 2026 — ACIMS: the substrate gets an observability surface

**Question.** Every organ reports on its own substance, and none of them is
responsible for the ground they all stand on. When the disk fills, CouchDB
stops answering or a scheduler thread dies, the failure is noticed in passing
or not at all. Where should the machine's own state become a durable,
inspectable object?

**Decision.**
1. Build **ACIMS** as an ATE tool (`app/module/ate/tool/acims/`, mounted at
   `/ate/tool/acims/`) — the toolbox is where instruments live, and a new
   tool needs no `SUBSYSTEMS` or `prefix_assets` change.
2. Split the reading into two planes: continuous **resource gauges** (CPU,
   load, memory, swap, disks and inodes, I/O, cgroup footprint) and declared
   **checks** (http / system / tcp / couchdb / redis / filesystem), joined by
   a `gauge` probe kind so a disk or memory threshold opens an incident.
3. Label **scope** on every container reading: `/proc` describes the host,
   the cgroup describes the process. Never conflate them.
4. Keep history **in memory for an hour** and fold each completed minute into
   one CouchDB document per metric per hour (`[avg, min, max]`, 7 days); prune
   raw probes per target. Retention is bounded, not sample-driven, because
   the monitor shares the disk it watches.
5. Damp flapping with `failure_threshold` / `recovery_threshold`; a missing
   reading is **unknown** and holds the previous verdict. One open incident
   per target, deduplicated by severity, resolved with a duration.
6. Never write outside the `acims` database: read-only with respect to every
   system it watches.

**Rationale.** Observability must be cheap, honest and durable. A
per-sample document store would make the monitor a disk-growth problem; a
threshold without damping turns a restart into an incident storm; and an
observer that mutates its subjects cannot be trusted to report on them.

**Trade-offs accepted.** A restart loses up to a minute of fine-grained
history (rollups survive). Container per-process metrics and other
containers' internals are out of reach without a Docker socket, so dependencies
are observed through their published ports and APIs. The seeded disk
thresholds make a nearly-full disk a red dashboard, by design.

**Implements.** [`spec/acims/spec.md`](spec/acims/spec.md) ·
[`app/module/ate/tool/acims/`](app/module/ate/tool/acims/) ·
[`test_acims.py`](app/module/ate/tool/acims/test_acims.py) ·
registry entry in [`app/module/ate/server.py`](app/module/ate/server.py)

### 2026 — WOS tests own their database, and refuse to run otherwise

**Question.** A single-file run of ``test_briefs.py`` imported ``wos.server``
before any suite had set ``COUCHDB_DB_PREFIX``. The module-level ``Store``
bound to the live ``wos`` database, the fixture wiped it, and the observation
corpus fell from ~9,000 documents to 386 plus 22,700 tombstones. How should a
shared pytest process be arranged so that no WOS suite can ever bind — let
alone wipe — a non-test database?

**Decision.**
1. ``app/module/wos/conftest.py`` owns the environment: it sets
   ``COUCHDB_DB_PREFIX=wos_test_``, inserts the import paths and drops a stale
   ``wos_test_wos`` before any test module is imported. Single-file runs are
   therefore as safe as ``make test``.
2. Earlier suites (CTES, CSS, GCAL) import the shared storage layer first, and
   ``couchdb_store.DB_PREFIX`` is frozen at import. ``pytest_collection_finish``
   rebinds ``wos.server.store`` to a ``wos_test_``-prefixed store once every
   suite has imported its own, then restores the constant and the environment
   so GIS/ACSMS/PKS keep their prefixes.
3. The ``client`` fixture asserts ``srv.store.db_name.startswith("wos_test_")``
   and refuses to wipe anything else — a hard stop, not a warning.
4. The fixture imports the server lazily, so the offline content suite still
   runs without CouchDB; the DB-bound suites keep their module-level skip.

**Rationale.** Prefix discipline set per test module is not enough when one
process shares module state: whichever suite imports the storage layer first
decides the prefix for everyone. Centralising the lifecycle in the directory's
``conftest.py`` puts the invariant where pytest cannot miss it, and the
assertion turns a silent catastrophe into a failing test.

**Trade-offs accepted.** The conftest reaches into ``wos.server``'s module
globals to rebind the store and re-run ``_ensure_search_layer``; a future
refactor that makes the store a per-request dependency would remove that.
Suites that need the shared storage layer before WOS still run under their own
prefix, which is the intended behaviour.

**Implements.** `app/module/wos/conftest.py`, `app/module/wos/test_wos.py`,
`app/module/wos/test_briefs.py`, `app/module/wos/test_summaries.py`.

### 2026 — WOS: the model reading as a validated contract, presented by Summary

**Question.** "Take it to a model" was a page column: export, prompt and
paste-back sat next to the findings, and the pasted answer was archived as an
opaque text blob rendered as markdown. How should the model's reading become a
first-class surface object — presentable, traceable, and honest about where it
came from — without WOS ever calling an LLM?

**Decision.**

1. The loop moves into a modal (`model-loop.js`): export, editable prompt and
   paste-back live in one dialog built on the shared `AUTOREGIA.dialog`. The
   Summary page presents only readings.
2. The model must answer in a pinned JSON contract, `wos.brief.v1`:
   four fixed question sections (`new`, `changed`, `implications`, `takeaways`),
   each claim carrying `refs` (observation ids it rests on) and `certainty`
   (the model's own 0-1 confidence that the sentence is correct).
3. The pasted answer is validated twice — structurally in the modal for live
   feedback, authoritatively by `wos/brief.py` on the server. Over-length text
   is clamped; structural garbage is refused with a path-naming error.
4. Refs are classified once at save time against the store: `in_window`,
   `outside_window`, `missing`. The classification is stored with the brief,
   so the UI never re-verifies and never implies a live lookup.
5. Briefs persist in the `BRIEFS` document (cap 40), separate from the legacy
   free-text `SUMMARIES` archive, which remains for plain readings.
6. The four cards follow the §2.4 tone budget: one `--oxford-tint` focal card
   (What's new?), one `--gold-tint` editorial card (Key takeaways), the rest
   white. Certainty renders as a neutral mono meter, never a status colour;
   `--warning` is reserved for refs the store cannot find.

**Rationale.** A reading the human can act on needs provenance and trust
markers, not chat scrollback. Traceability chips make every claim checkable in
one click; the certainty field makes the model's confidence visible while
naming it as an estimate, not a measurement. Validation at the boundary keeps
the archive clean without trusting the model's formatting discipline.

**Trade-offs accepted.** The contract is strict — four sections, capped
claims, plain text only — so richer model outputs must fit it or be saved as
plain readings. Ref classification is a snapshot; an observation deleted later
keeps its stored class. Certainty is never aggregated into a verdict.

**Implements.** `app/module/wos/brief.py`,
`app/module/wos/static/js/model-loop.js`, `app/module/wos/static/js/summary.js`,
`/api/briefs` in `app/module/wos/server.py`.

### 2026 — WOS: asynchronous observation massage as a bounded batch projection

**Question.** Observation bodies arrive with ragged blank lines and raw URLs,
but the reader modal should not clean or parse text. Where should presentation
enrichment run, and how should it be stored without duplicating the corpus into
one oversized document?

**Decision.**

1. Add a CTES `wos-enrich` handle that accepts only an `ids` batch; there is no
   incremental “process everything” mode.
2. CSS owns the cadence: `WosEnrich` asks WOS for a bounded pending chunk and
   submits one task, skipping while one is active.
3. CTES trims whitespace, collapses repeated blank lines and extracts URLs with
   offsets; raw observations stay immutable.
4. Store each result in its own `ENRICH-<OBS-id>` sidecar and keep coverage in a
   metadata-only `ENRICH-index` document.
5. WOS joins `clean_body` and `links` only for the visible page; the modal is a
   dumb renderer of those fields, with no IVS decomposition and no source-links
   button.

**Rationale.** The whole corpus is too large for a single sidecar document, and
the web process should not do per-render cleanup. Batch selection stays with the
scheduler; processing stays in CTES; storage stays proportional to observations.

**Trade-offs accepted.** Until a batch runs, the modal shows the raw body. Link
metadata is limited to URL, host and label; no network title fetch is performed.

**Implements.**
[enrich.py](app/module/wos/enrich.py) ·
[projection](app/module/wos/enrich_projection.py) ·
[CTES handle](app/module/ate/tool/ctes/packages/wos-enrich/main.py) ·
[CSS target](app/module/ate/tool/css/targets.py) ·
[modal](app/module/wos/static/js/search.js) ·
[spec](spec/wos/spec.md)

### 2026 — CSS: Computation Scheduling System

**Question.** “ATE Jobs” was a bad name for the scheduler, and the old job
vocabulary made it look like another executor rather than the scheduling layer
between tools and CTES.

**Decision.**

1. Rename the tool to **CSS — Computation Scheduling System**.
2. Move `/ate/tool/jobs/` to `/ate/tool/css/`; keep a redirect for old links.
3. Rename the model: job → **schedule**, job run → **run**.
4. API paths become `/api/schedules`, `/api/runs`, `/api/audit`, `/api/self`.
5. Database becomes `css`; schedules, runs and audit are retained there.
6. Update the seeded WOS schedules and all WOS docs references.
7. Keep CTES as the executor: schedules submit work; CTES runs it.

**Rationale.** A scheduler is not a job tool. CSS names the layer and makes the
relationship explicit: CSS schedules, CTES executes.

**Trade-offs accepted.** Existing `ate_jobs` development data is not migrated;
the CSS DB seeds fresh. Old `/ate/tool/jobs/` links redirect.

**Implements.**
[css server](app/module/ate/tool/css/server.py) ·
[targets](app/module/ate/tool/css/targets.py) ·
[css UI](app/module/ate/tool/css/static/js/app.js) ·
[ATE registry](app/module/ate/server.py) ·
[AGENTS.md](AGENTS.md)

### 2026 — WOS: Information Value Score as a CTES projection

**Question.** WOS observations carry source scores and tone, but no reading of
how much informational value an item has.  The rubric (novelty, specificity,
factual density, evidence, explanation, prediction, surprise, analysis,
uniqueness) needs corpus context and an optional embedding, so it cannot run
in the WOS web process.

**Decision.**

1. Add `wos/ivs.py` — a deterministic nine-dimension scorer with weighted
   composition, strong-signal boosts and anti-quantity caps.
2. Store the result in the `IVS-current` sidecar (plus `IVS-META`), never in
   the raw observation. WOS only reads and joins it.
3. Run the scorer in the CTES `wos-ivs` subprocess. Ingest sends the exact
   observation IDs it just wrote. The CSS `WosIvs` schedule feeds bounded
   chunks of missing IDs and waits for the active projection; it never
   recomputes the archive. `POST /api/ivs/recompute` is the explicit full
   rebuild path.
4. Reuse the semantic atlas's `potion-base-8M` through a direct
   `tokenizers`/`safetensors` loader (≈60 MB in the task, not the web
   process); fall back to lexical scoring when the model is absent.
5. Add the committed 36-case benchmark and `make ivs-eval` (MAE, Spearman,
   false-high and monotonic-pair gates).

**Rationale.** The score is a materialized projection: observations are the
log, IVS is a consumer offset, and CTES is the worker.  Event-driven IDs keep
WOS thin, make ingest idempotent, and avoid scanning the archive on every poll.

**Trade-offs accepted.** Scores are pending for the projection interval; the
incremental embedding novelty is corpus-now rather than exact-prior (the
rebuild path is chronological); the embedding model adds ~28 MB to the image
and ~60 MB to the task subprocess.

**Implements.** [`app/module/wos/ivs.py`](app/module/wos/ivs.py),
[`app/module/wos/ivs_projection.py`](app/module/wos/ivs_projection.py),
[`app/module/ate/tool/ctes/packages/wos-ivs/`](app/module/ate/tool/ctes/packages/wos-ivs/),
[`spec/wos/spec.md`](spec/wos/spec.md).

### 2026 — ATE Jobs: a scheduler with a run ledger and audit

**Question.** The WOS collector was a standalone process outside the container;
it drifted to the wrong port and silently stopped feeding CTES. ATE had no
general place to see recurring work, its runs or its failures.

**Decision.**

1. Add `/ate/tool/jobs/` — a small scheduler with persisted jobs, run history,
   audit, enable/pause and run-now.
2. Targets are registered callables, not arbitrary shell commands.
3. The scheduler leases due jobs, backs off failures, and retains runs/audit.
4. Seed `wos-sweep`: every 60s it submits every due WOS source to CTES as
   `wos-poll`.
5. Remove the host collector from the normal path; the job runs inside the
   unified app process (reloader child).
6. Add `JOBS_SCHEDULER=0` / `JOBS_SCHEDULER_ALWAYS=1` controls.

**Rationale.** Scheduling belongs with the other ATE capabilities; execution
stays in CTES. The job ledger answers “what ran, when, and why did it fail?”
without reading container logs.

**Trade-offs accepted.** In-process scheduler is single-node. Job targets are
code-registered, so adding a target is a deploy, not a UI form. Long jobs run
serially in the scheduler thread.

**Implements.**
[jobs server](app/module/ate/tool/jobs/server.py) ·
[targets](app/module/ate/tool/jobs/targets.py) ·
[jobs UI](app/module/ate/tool/jobs/static/js/app.js) ·
[ATE registry](app/module/ate/server.py)

### 2026 — WOS retires the inline poll path

**Question.** Manual WOS Poll buttons still fetched inside the WOS web process;
only collector polls went through CTES. `nitter-alfiemart` therefore never
appeared in the execution queue.

**Decision.**

1. `POST /wos/api/poll` and `POST /wos/api/sources/<id>/poll` now enqueue a
   `wos-poll` CTES task and return `202` with the task.
2. Sources and Settings poll buttons watch the task and refresh source status
   when it finishes.
3. No HTTP route calls `poll_one` inline; it remains only as an internal source
   implementation helper for tests.
4. The CTES callback updates WOS cursor/history; CTES owns fetch, run, journal
   and result.
5. Update WOS/CTES docs, README, specs and UI copy.

**Rationale.** One poll lifecycle: schedule or click → durable task → run →
callback. There is no second execution path to explain or debug.

**Trade-offs accepted.** WOS collection now depends on CTES availability.
Manual polling returns a task, not immediate counts.

**Implements.**
[wos/server.py](app/module/wos/server.py) ·
[wos collector](app/module/wos/collector.py) ·
[sources.js](app/module/wos/static/js/sources.js) ·
[settings.js](app/module/wos/static/js/settings.js) ·
[ctes server](app/module/ate/tool/ctes/server.py) ·
[spec/wos/spec.md](spec/wos/spec.md)

### 2026 — CTES: push callbacks and pull-follow APIs; WOS polls are tasks

**Question.** Emitters need to hand work to CTES without polling, while
operators still need to follow a task and fetch its result.

**Decision.**

1. Add optional task callbacks: signed, allowlisted, retried three times and
   recorded on the task. Callback failure never changes task state.
2. Add `events?after_seq=N` and `result` endpoints; task events now carry a
   monotonic `seq`; submit/detail responses include task/event/result links.
3. Add `wos-poll`; the WOS collector submits due source reads directly to
   CTES with a callback to `POST /wos/api/poll/result`.
4. Run poll tasks in a separate worker lane so a long semantic job cannot
   starve collection.
5. WOS `/api/poll/result` updates source cursors, errors and poll history
   idempotently by task id.
6. Redlib source uses local-first/public fallback; a non-browser user agent is
   used for the public instance.

**Rationale.** Push is best for collectors; pull is best for people and
reconciliation. Both share the same durable task journal.

**Trade-offs accepted.** Callback delivery is at-least-once with retries; WOS
must be idempotent by task id. Public Redlib fallback is less private and
rate-limited. Manual polls now enqueue through CTES as well.

**Implements.**
[server.py](app/module/ate/tool/ctes/server.py) ·
[wos-poll](app/module/ate/tool/ctes/packages/wos-poll/) ·
[wos collector](app/module/wos/collector.py) ·
[wos server](app/module/wos/server.py) ·
[redlib.py](app/module/wos/sources/redlib.py) ·
[spec/ctes/spec.md](spec/ctes/spec.md)

### 2026 — WOS: Reddit through a private Redlib container

**Question.** Add a self-hosted Reddit source without turning WOS into a
Reddit client or exposing the reader to Reddit directly.

**Decision.**

1. Add `ops/redlib`, a pinned Redlib v0.40.0 release build with checksum,
   loopback-only Compose service, RSS enabled and `REDLIB_FULL_URL` set.
2. Add a separate `redlib` WOS source. The existing direct `reddit` adapter
   stays; `redlib` reads `/r/<sub>.rss?sort=new` from the local container.
3. Keep per-subreddit specs for source health. Seed 69 unique subreddits
   (the supplied list had one duplicate), at a 1-hour cadence.
4. Store the Redlib link as `native_url`; keep the canonical Reddit URL in
   `raw.reddit_url` for provenance.
5. Document the container, the RSS caveat, `WOS_REDLIB_URL`, and the fact
   that this host currently receives 403 from Reddit, which Redlib surfaces
   as an RSS 500.

**Rationale.** Redlib gives one local proxy and a reader-facing URL. Keeping
individual specs preserves per-subreddit health. Direct polling remains a
separate adapter rather than a hidden fallback.

**Trade-offs accepted.** Redlib is another container and depends on Reddit
reachability. The local host is currently blocked by Reddit (403), so the
sources will be healthy only when the container has working Reddit access or a
proxy.

**Implements.**
[ops/redlib](ops/redlib/) ·
[redlib.py](app/module/wos/sources/redlib.py) ·
[seed.json](app/module/wos/config/seed.json) ·
[Makefile](Makefile) ·
[README.md](app/module/wos/README.md)

### 2026 — WOS keeps the source; CTES takes the heavy derivations

**Question.** Which WOS computations should leave the web process, and how do
readers know what a computed card was computed from and how fresh it is?

**Decision.**

1. Keep polling, fetching, parsing, dedupe and rollup append in WOS. They are
   network/stateful write-path work, not CTES computations.
2. Keep word clouds, trends, composition and co-occurrence in WOS. They are
   cheap reads over rollup buckets, not corpus scans.
3. Delegate corpus-wide work: clustering, semantic atlas and rollup rebuild.
4. Add `wos-rollup` as a CTES handle. WOS request paths no longer run a
   full rollup rebuild; if buckets are stale/missing they queue the rebuild and
   only fall back inline when CTES is unavailable.
5. Add provenance strips to the Clusters and Semantic surfaces: scope, corpus
   size, computed-at, backend, view window, sample/total, and a CTES journal
   link. The CTES task journal shows source, job, scope and observations read.
6. Document the WOS → CTES boundary in WOS and CTES Documentation.

**Rationale.** WOS should be a lean emitter and reader: source ownership and
interactive analytics stay local; anything that scans or rewrites the corpus
becomes a durable, inspectable task.

**Trade-offs accepted.** A missing/stale rollup now shows a rebuilding state
instead of silently blocking an analytics request. Manual and automatic rollup
requests share an idempotency key.

**Implements.**
[wos/server.py](app/module/wos/server.py) ·
[wos/rollup.py](app/module/wos/rollup.py) ·
[clusters.js](app/module/wos/static/js/clusters.js) ·
[semantic.js](app/module/wos/static/js/semantic.js) ·
[wos app.js](app/module/wos/static/js/app.js) ·
[ctes queue.js](app/module/ate/tool/ctes/static/js/queue.js) ·
[wos-rollup](app/module/ate/tool/ctes/packages/wos-rollup/)

### 2026 — CTES: one page grammar across every view

**Question.** The Execution Queue had a clear masthead → ledger → panel rhythm,
but Dashboard, Handler, Self Monitoring, Setting, Documentation and About were
still an older stack of equal stat cards, chart cards and prose. The app felt
like three different tools.

**Decision.**

1. Use the shared CTES page grammar everywhere: masthead, ruled stat ledger,
   `panel()` bodies, explicit empty states and token colours.
2. Dashboard becomes a live overview: Now, Attention, ledger, then outcome
   charts and environment.
3. Handler becomes a register with status counts, dependencies, backend and
   last-run columns; its detail page adopts the same masthead/ledger rhythm.
4. Self Monitoring gets a health verdict and separates store integrity,
   execution health and backend footprint. Document counts now show `task`,
   not the retired `task_spec` surface.
5. Setting groups execution defaults and the read-only environment.
6. Documentation and About adopt the shared `.doc-page` grammar: sticky
   in-page index, short lede, fact rows, key rows, notes and code snippets.

**Rationale.** CTES is an execution instrument. Every page should answer one
question first and then show the evidence for it. Reference pages should be
scannable, not prose walls.

**Trade-offs accepted.** The views are denser, but the density is structured:
one primary panel per question, secondary evidence below, and a reference page
that can be read in seconds or consulted in detail.

**Implements.**
[dashboard.js](app/module/ate/tool/ctes/static/js/dashboard.js) ·
[handlers.js](app/module/ate/tool/ctes/static/js/handlers.js) ·
[self-monitoring.js](app/module/ate/tool/ctes/static/js/self-monitoring.js) ·
[settings.js](app/module/ate/tool/ctes/static/js/settings.js) ·
[app.js](app/module/ate/tool/ctes/static/js/app.js) ·
[views.js](app/module/ate/tool/ctes/static/js/views.js) ·
[ctes.css](app/module/ate/tool/ctes/static/css/ctes.css)

### 2026 — CTES Execution Queue: from archive to live instrument

**Question.** `#queue` was functionally correct but visually dead: five equal
stat cards, completed history mixed with the queue, the task journal inline
below the list, and a sidebar whose group labels floated without rhythm.

**Decision.**

1. Adopt the WOS page grammar: one masthead, one ruled stat ledger, one focal
   **Now** panel, one secondary **Recently finished** panel.
2. Make the queue page answer “what is running now?” in the masthead: live
   working/idle state, updated time, refresh.
3. Never render the journal inline. `#queue/<task>` is a dedicated task-journal
   page with back link, facts ledger, lifecycle, run, payload/log details and
   scoped audit.
4. Add contextual filter counts, clear-filters, meaningful empty states, and
   row affordances (chevron, hover, focus, aria-label).
5. Record `duration_ms` on task docs, with a startup backfill for older tasks.
6. Give the sidebar WOS-style group rules (hairline after each group label),
   consistent spacing, an oxford active rule and `aria-current`.

**Rationale.** A queue is an instrument, not an archive. Active work must be
focal; history must be secondary; a task journal deserves its own page. The
same page grammar as WOS Sources keeps the house style coherent.

**Trade-offs accepted.** The queue page no longer shows the journal inline.
Opening a task is a navigation step, but it preserves list context and makes
the journal readable at every width.

**Implements.**
[queue.js](app/module/ate/tool/ctes/static/js/queue.js) ·
[views.js](app/module/ate/tool/ctes/static/js/views.js) ·
[ctes.css](app/module/ate/tool/ctes/static/css/ctes.css) ·
[app.js](app/module/ate/tool/ctes/static/js/app.js) ·
[server.py](app/module/ate/tool/ctes/server.py) ·
[spec/ctes/spec.md](spec/ctes/spec.md)

### 2026 — CTES: four divisions, singular labels, no template surface

**Question.** The CTES sidebar still carried Templates and grouped Help items
under System. The navigation should read as four divisions, with singular item
names.

**Decision.**

1. Use exactly four groups, in order: **Overview** (Dashboard), **System**
   (Handler, Self Monitoring, Setting), **Execution** (Execution Queue), and
   **Help** (Documentation, About).
2. Remove Templates from the sidebar and delete the `tasks.js` view. The
   task-spec API and historical `task_spec_id` metadata remain (emitter
   contract / migration data), but there is no dedicated UI.
3. Redirect old `#tasks` / `#specs` / `#task` bookmarks to Handler.
4. Keep task-spec references in task journals as plain metadata, not links.

**Rationale.** Registration and infrastructure are System concerns; execution
is one surface; documentation is help. Templates was a second, unused
registration surface and diluted that model.

**Trade-offs accepted.** Task specs remain in the API/DB without an admin UI.
They can only be created or emitted programmatically until a future decision
retires them completely.

**Implements.**
[app.js](app/module/ate/tool/ctes/static/js/app.js) ·
[queue.js](app/module/ate/tool/ctes/static/js/queue.js) ·
[index.html](app/module/ate/tool/ctes/static/index.html) ·
[spec/ctes/spec.md](spec/ctes/spec.md)

### 2026 — CTES: every execution is a task, and the task owns its journal

**Question.** The execution queue and the run journal were siblings, so a
journal could belong to a run with no task. The user's correction: the
Execution Queue has the journal because the journal is related to a task in the
queue.

**Decision.**

1. Make the **task** the primary execution object. Synchronous dispatches now
   create a task envelope (`running` → `completed`/`failed`) and link their run;
   queued tasks already did.
2. Make **Execution Queue** the single execution surface. Selecting a task opens
   its journal inline: lifecycle events, linked run, and task/run audit.
3. Remove the standalone Run Journal view and `runs.js`. `#runs`, `#history`,
   `#log` and `#audit` alias to `#queue/<task>` or `#queue`.
4. Add `GET /api/queue/<id>` enrichment (`run` + scoped `audit`) and a
   `run_id` filter on the queue list so legacy links resolve to the owning task.
5. Backfill pre-task run docs once into deterministic `QTASK-LEGACY-*` task
   envelopes, preserving the one-history invariant.
6. Keep audit API and export, but they are not navigation destinations; audit is
   shown inside the task journal, export stays in the command palette.

**Rationale.** One lifecycle, one parent: queue → task → run → audit. A task
without a run is still meaningful (pending/running/failed before dispatch); a
run without a task is now a migration artifact, not a product concept.

**Trade-offs accepted.** The task list is the history; large histories rely on
state/handle/text filters rather than a separate paged run table. Legacy runs
gain synthetic tasks and therefore appear as tasks, which is deliberate.

**Implements.**
[queue.js](app/module/ate/tool/ctes/static/js/queue.js) ·
[app.js](app/module/ate/tool/ctes/static/js/app.js) ·
[server.py](app/module/ate/tool/ctes/server.py) ·
[test_ctes.py](app/module/ate/tool/ctes/test_ctes.py) ·
[spec/ctes/spec.md](spec/ctes/spec.md)

### 2026 — CTES: the execution surface, not a register of demos

**Question.** The CTES sidebar mixed the register, task templates, the run
journal, audit and export; Execution Queue was hidden on the dashboard; the
product shipped `hello`/`sleepy` demo handles; handler names were lowercase
and dependencies were invisible.

**Decision.**

1. Remove the demo handles from the product packages/seed. Tests create their
   own temporary packages.
2. Name handlers in singular CamelCase (`WosCluster`, `WosSemantic`).
3. Declare `dependencies` in manifests and show them in handler detail.
   Installation is owned by the shared environment or the handle image.
4. Move Handlers and Templates under **System**; make **Execution** the home of
   Dashboard, **Execution Queue**, and **Run Journal**.
5. Remove the standalone Audit view and Export nav item. Audit is a panel inside
   the Run Journal; export remains available from the command palette/API.
6. Add a real Execution Queue view with pending/running/completed tasks, emitter
   and run links; the CTES dashboard also carries a queue card.

**Rationale.** The execution surface should read as one lifecycle: queue →
run → audit. Registration and templates are configuration, not the daily
surface.

**Trade-offs accepted.** Queue and run journal remain two views under one
Execution section rather than one merged table; this keeps the durable queue
and the immutable run journal distinct while putting them in the same place.

**Implements.**
[ctes app.js](app/module/ate/tool/ctes/static/js/app.js) ·
[queue.js](app/module/ate/tool/ctes/static/js/queue.js) ·
[runs.js](app/module/ate/tool/ctes/static/js/runs.js) ·
[handlers.js](app/module/ate/tool/ctes/static/js/handlers.js) ·
[server.py](app/module/ate/tool/ctes/server.py) ·
[spec/ctes/spec.md](spec/ctes/spec.md)

### 2026 — WOS jobs move to the CTES queue

**Question.** WOS was a web server that also did heavy embedding and clustering
work, and its Self Monitoring surface showed generated fixture tasks. A tool
should emit work, not become a compute host; CTES should own execution and the
CTES dashboard should be the truth.

**Decision.**

1. Add a durable CTES async queue (`type: task`) with `POST /api/queue`,
   emitter/labels/idempotency, a lease-based worker, and run linkage. The
   worker executes through the existing runner shim.
2. Add `wos-cluster` and `wos-semantic` CTES handles. They import the WOS job
   modules in the CTES subprocess; the WOS web process does not compute them.
3. Change WOS `/api/cluster` and `/api/semantic/recompute` to submit tasks and
   return `202`; the UI polls `/api/jobs/<id>` and refreshes on completion.
4. Replace WOS Self Monitoring fixtures with a projection of WOS-emitted CTES
   tasks (`emitter=wos`), and link to
   `/ate/tool/ctes/#dashboard` for the full queue/run journal.

**Rationale.** WOS stays a reader/emitter; CTES owns lifecycle, queue state and
monitoring. The CTES dashboard is the global truth; WOS shows its own slice.

**Trade-offs accepted.** The queue is a minimal phase 3: one in-process worker
thread in the unified server, no retry/dead-letter policy yet. Heavy jobs run in
CTES subprocesses, so WOS requests no longer block on them.

**Implements.**
[ctes/server.py](app/module/ate/tool/ctes/server.py) ·
[ctes dashboard.js](app/module/ate/tool/ctes/static/js/dashboard.js) ·
[ctes packages](app/module/ate/tool/ctes/packages/) ·
[wos/ctes_client.py](app/module/wos/ctes_client.py) ·
[wos/server.py](app/module/wos/server.py) ·
[self-monitoring.js](app/module/wos/static/js/self-monitoring.js) ·
[store.js](app/module/wos/static/js/store.js) ·
[clusters.js](app/module/wos/static/js/clusters.js) ·
[semantic.js](app/module/wos/static/js/semantic.js)

### 2026 — WOS Sources: a history view, not a modal

**Question.** The Sources table showed only the latest cursor. The audit trail
and poll attempts were invisible; the row `⋯` menu had no way to inspect them.

**Decision.** Add `GET /api/sources/<id>` returning spec, status, poll history
and config audit. A poll attempt appends a capped (50) event to the source's
state document: time, ok/error, fetched/written/rejected, duration and error.
The `⋯` menu gains **View source history**, which navigates to
`#sources/<id>` — a full page with a back link, status ledger, polling history,
configuration audit and current spec. It is not a modal.

**Trade-offs accepted.** Existing sources have an empty history until their next
poll; configuration audit entries already exist. The row menu listener is
delegated from `document` so it survives table re-renders.

**Implements.**
[server.py](app/module/wos/server.py) ·
[sources.js](app/module/wos/static/js/sources.js) ·
[wos.css](app/module/wos/static/css/wos.css) ·
[test_wos.py](app/module/wos/test_wos.py) ·
[test_wos_content.py](app/module/wos/test_wos_content.py)

### 2026 — WOS time: publication is capped at poll time

**Question.** Some feeds publish a future date (an OpenAlex item dated 2027 was
polled in 2026). Using the publication date put items in the future and made
the stream look wrong. Using the poll date for everything flattened a
backfilled corpus into one day.

**Decision.** Reader-facing time is `min(publication, poll)`. Future-dated
items are read at poll time; normal items keep their historical publication
date. The observation list, dashboard, analytics rollups, search views and
modal all use it. The modal shows **Polled** and **Published** explicitly and
marks a future publication date. Analytics rollups are versioned and rebuilt
from the corpus on schema change.

**Trade-offs accepted.** The rollup rebuild is a one-time cost after the
version bump. A publication date in the past still wins over the poll date, so
history remains meaningful.

**Implements.**
[analytics.py](app/module/wos/analytics.py) ·
[rollup.py](app/module/wos/rollup.py) ·
[server.py](app/module/wos/server.py) ·
[search.js](app/module/wos/static/js/search.js) ·
[views.js](app/module/wos/static/js/views.js)

### 2026 — WOS search: exact totals and paging past 1,000

**Question.** The Observations header said “1,000 in 7 days” and the pager
stopped at 1,000, even though 6,665 observations were stored. The bounded
search window was being presented as a total — and looked like data loss.

**Decision.** Structured recent searches use a reduced CouchDB count view for
an exact total and the same view with `skip`/`limit` for server-side paging.
The UI shows the real total and pages through all observations. Queries that
still use the bounded token path report `capped: true`; the UI says “1,000+”
and marks the window as bounded instead of pretending it is the total.

**Trade-offs accepted.** A structured search performs one count query plus one
page query; facets add a small count query per known source. Token searches
remain bounded for now.

**Implements.**
[server.py](app/module/wos/server.py) ·
[couchdb_store.py](app/support/storage/couchdb_store.py) ·
[store.js](app/module/wos/static/js/store.js) ·
[search.js](app/module/wos/static/js/search.js) ·
[test_wos.py](app/module/wos/test_wos.py)

### 2026 — WOS reader links: Nitter opens Nitter, never X

**Question.** Nitter observations stored `native_url` as `twitter.com/...`, so
“Open original” dropped the reader into X — the exact distraction Nitter exists
to avoid. Old observations already carry `raw.link` / `raw.instance`, so a
migration should not be needed.

**Decision.**

1. Add a read-time `open_url(doc)` policy: Nitter uses `raw.link` (fragment
   stripped), then `raw.instance` + author/status, then canonical `native_url`;
   every other source keeps `native_url`.
2. Expose it on `/api/search`, `/api/observations` and `/api/highlights`, and
   include it in cluster samples.
3. Use it for the observation dialog, copy-link action, dashboard feed and
   cluster sample arrows. Nitter items label the action **Open on Nitter**.
4. Keep `native_url` canonical in the store; no document rewrite.

**Rationale.** Provenance stays intact while the reader-facing path stays on
the configured Nitter mirror. Old and new observations behave the same.

**Trade-offs accepted.** A stored private mirror (`127.0.0.1:8095`) is only
reachable from the host running it. Old cluster aggregates that predate
`open_url` hide the arrow for Nitter samples rather than fall back to X; a
cluster recompute repopulates the field.

**Implements.**
[links.py](app/module/wos/links.py) ·
[server.py](app/module/wos/server.py) ·
[analytics.py](app/module/wos/analytics.py) ·
[search.js](app/module/wos/static/js/search.js) ·
[dashboard.js](app/module/wos/static/js/dashboard.js) ·
[clusters.js](app/module/wos/static/js/clusters.js) ·
[test_wos.py](app/module/wos/test_wos.py)

### 2026 — WOS visual rhythm: chapter readings, ruled ledgers, composed evidence

**Question.** The Representation tabs were coherent but mechanically alike:
four stat cards, a 50/50 pair, a chart, and a large hole wherever one side was
shorter. The tab question was set as helper copy, not as the chapter's voice.

**Decision.**

1. **Open each tab as a chapter.** The question is now display type; a single
   oxford-tint reading answers it before the evidence. Recompute and window
   controls move into the same chapter bar.
2. **Use a ruled KPI ledger on inner surfaces.** Dashboard keeps its live cards;
   Representation, Sources and Self Monitoring use a hairline-separated ledger.
3. **Normalise the card head.** One min-height and one title/cap baseline across
   rows; the title no longer centres itself when there is no action.
4. **Compose the evidence.** Balanced pairs stretch and fill (Trends,
   Composition, Word Cloud); Self Monitoring is a fixed-height master-detail;
   Clusters is an index plus inline profile and one similarity panel; empty
   similarity collapses instead of reserving a tall chart.
5. **Make colour mean something.** Ranked bars use oxford, source bars use
   source colours, cluster charts use cluster colours.
6. **Fix the data behind Flow.** Flow now reads the window’s analytics volume,
   not the paged observation sheet.

**Rationale.** Rhythm is not another ornament. It is the order in which a
reader meets a question, an answer, and its evidence. The Dashboard already had
that order; the inner tabs now share it without becoming copies of the
Dashboard.

**Trade-offs accepted.** Inner tabs are slightly taller because the reading is
always present. The chapter bar adds one focal tint per tab; the Dashboard
remains the only surface with a full hero.

**Implements.**
[analysis.js](app/module/wos/static/js/analysis.js) ·
[views.js](app/module/wos/static/js/views.js) ·
[clusters.js](app/module/wos/static/js/clusters.js) ·
[composition.js](app/module/wos/static/js/composition.js) ·
[flow.js](app/module/wos/static/js/flow.js) ·
[wos.css](app/module/wos/static/css/wos.css) ·
[test_wos_content.py](app/module/wos/test_wos_content.py)

### 2026 — WOS Representation: analysis tabs, no overview and no modals

**Question.** Representation carried an Overview that repeated the Dashboard,
an Anomalies tab whose z-score backend was both niche and noisy, and a modal
drill-down for four cluster views. The tab strip was really a second dashboard
plus a hidden navigation layer.

**Decision.**

1. **Remove the duplicate reading.** Overview is gone — the Dashboard already
   owns the orienting view. Anomalies and its `spike_scores` backend are gone.
2. **Make the tabs the analysis set.** Trends, Emerging, Evolution, Clusters,
   Composition, Flow, Word Cloud, Semantic.
3. **Fold the cluster drill-down into pages, not modals.** Cluster profiles,
   membership over time and centroid similarity live in Clusters; per-cluster
   source mix lives in Composition; emerging-cluster momentum lives in
   Emerging.
4. **Keep one shell.** Every tab renders under the same masthead and tab strip;
   cards are pages, never modal launchers.

**Rationale.** A reader should be able to move across analytical questions
without opening a layer that hides the corpus. The Dashboard answers "what is
happening now"; Representation answers "how else can this corpus be read".

**Trade-offs accepted.** Clusters and Composition are longer pages. The old
deep links to cluster sub-views are aliased onto the merged tabs.

**Implements.**
[analysis.js](app/module/wos/static/js/analysis.js) ·
[clusters.js](app/module/wos/static/js/clusters.js) ·
[composition.js](app/module/wos/static/js/composition.js) ·
[analytics.py](app/module/wos/analytics.py) ·
[test_wos_content.py](app/module/wos/test_wos_content.py)

### 2026 — WOS dashboard: a live instrument with a colour hierarchy

**Question.** The Dashboard had the right cards but every card was white and
the hero was just another white panel. The page read as a static report: no
focal point, no sense of the stream moving, and no colour distinction between
curated material and neutral data.

**Decision.**

1. **Make the Dashboard an instrument.** The hero is a full-width "What's
   happening now?" reading: a serif statement, term chips, a 24h sparkline,
   "Why this?" reasons, and the word cloud as secondary texture. A six-card
   KPI strip carries sources, volume, health, degraded, failing and sentiment;
   Newest and Highlighted observations are 6-column feed rows; Key Insights
   leads with one reading; Source Composition is a share list; Observation
   Flow and Topic Flow keep their charts; a Needs attention queue closes the
   page with failing/degraded sources.
2. **Give the cards a deliberate colour rhythm.** The hero uses
   `--oxford-tint` with a 3px oxford left rule (the ACSMS `hero-card`
   treatment). Highlighted observations uses `--gold-tint`, a gold left rule,
   a gold header/title/caption, gold source pills and white/gold unflag tiles.
   The Key Insights lead card uses the same gold tint and rule, its header is
   gold-ruled, and support rows keep small semantic icon tiles.
3. **Keep the data cards neutral.** Topic Flow, Semantic Space, Observation
   Flow, Source Composition, Newest arrivals and Needs attention stay white.
   Their colour comes from data — a stable cluster palette shared by Topic Flow
   and Semantic Space, source dots, semantic pills — not from card chrome.
4. **Make liveness visible without decoration.** Live pulse, "updated Ns ago",
   a 60s auto-refresh, count-up figures, staggered entry and a reduced-motion
   guard. Timers clear themselves when their cards leave the DOM.

**Rationale.** The Dashboard is a monitoring surface, not a report cover. A
single pink hero, two gold editorial cards and neutral instruments give the
eye a path: what is happening → what was kept → what it means → the evidence.
The gold is reserved for material the observer selected or that the system
singles out, so it reads as editorial emphasis rather than decoration.

**Trade-offs accepted.** Two large gold surfaces (Highlighted and the Key
Insights lead) plus the pink hero use more colour than the rest of WOS. The
gold tint is only safe because text stays ink/gold-ink and charts never sit on
it. The Dashboard still depends on the same analytics/snapshot endpoints; only
its presentation and refresh cadence changed.

**Implements.**
[dashboard.js](app/module/wos/static/js/dashboard.js) ·
[views.js](app/module/wos/static/js/views.js) ·
[wos.css](app/module/wos/static/css/wos.css) ·
[index.html](app/module/wos/static/index.html) ·
[test_wos_content.py](app/module/wos/test_wos_content.py) ·
[ui_audit.py](app/support/tools/ui_audit.py)

### 2026 — GCAL: Google Translate connector and per-connector playground

**Question.** The connector registry was a catalogue you had to leave to try:
you could read a connector's schemas, but exercising it meant creating a
connection and going to the Runner. And the toolbox had no translation channel,
which the multilingual WOS corpus needs.

**Decision.**

1. **Add `gtranslate`** — an API connector for Google Cloud Translation v2
   (Basic). API key in `X-goog-api-key`; actions `translate`, `detect`,
   `languages`; `max_chars` guards a single call and every result reports the
   characters sent. The pricing page informs metering (500k chars/month free,
   then $20/M), not a scraping target: the connector is the channel, CES owns
   the integration.
2. **A playground on every connector card** in `#connectors`. For each
   connector with a connected app, the card renders a scoped form: connection
   → action → schema-generated params → Run → result. Connectors with no
   connection show the Connect path instead. The global Runner remains for
   cross-connector work.

**Rationale.** A connector is an access/communication channel, not an
integration. Letting the registry exercise that channel in place makes the
catalogue honest: the declared actions are runnable, the credentials are
masked, and every run lands in the same execution log and health state.

**Trade-offs accepted.** The registry now runs actions and therefore writes
executions; the playground is scoped to already-connected apps (it never
creates connections implicitly). Translation spend is visible per run but not
budgeted.

**Implements.** [gtranslate.py](app/module/ate/tool/gcal/connectors/gtranslate.py) ·
[connectors/__init__.py](app/module/ate/tool/gcal/connectors/__init__.py) ·
[connectors.js](app/module/ate/tool/gcal/static/js/connectors.js) ·
[gcal.css](app/module/ate/tool/gcal/static/css/gcal.css) ·
[test_gcal.py](app/module/ate/tool/gcal/test_gcal.py) ·
[spec/gcal/spec.md](spec/gcal/spec.md)

### 2026 — WOS surface cleanup and dashboard hierarchy

**Question.** Representation had accumulated tabs that repeated each other or
that nothing read (Spatiotemporal, Recent, Geography, a separate Sources
treemap), and the Dashboard gave every card the same weight, so the eye had no
entry point.

**Decision.**

1. **Drop Spatiotemporal, Recent and Geography.** Their old routes alias to
   `representation/overview`; the modules and script tags are gone. Clustering
   → Projection is also gone: it read the same 2-D layout the Semantic map now
   owns, so its route aliases to `representation/semantic` and Recompute lives
   on the Semantic tab.
2. **Merge the Sources treemap into Composition.** One tab now carries the
   source treemap, the concentration stats, the ranked source list and the
   cluster distribution. The duplicate donut and the separate `treemap` tab are
   gone; `treemap` aliases to Composition.
3. **Remove Top Entity Connections from the Dashboard.** The force graph was
   low-signal; its co-occurrence data stays in analytics, unused by the
   dashboard.
4. **Give the Dashboard a 12-column hierarchy.** Hero "What's happening now?"
   spans 6, Newest and Highlighted 3 each; Topic Flow 5 with Semantic Space 7;
   Key Insights 3, Source Composition 4, Observation Flow 5. DOM order is still
   the reading order; spans only change weight.

**Rationale.** Fewer, non-overlapping tabs make Representation a reading path
instead of a menu. Varied spans give the overview a focal card and put the
densest visual (the map) on the widest slot without adding new chrome.

**Trade-offs accepted.** Old bookmarks to removed tabs land on Overview rather
than a dedicated redirect page. The merged Composition tab is denser than
either predecessor.

**Implements.** [analysis.js](app/module/wos/static/js/analysis.js) ·
[rep-overview.js](app/module/wos/static/js/rep-overview.js) ·
[composition.js](app/module/wos/static/js/composition.js) ·
[dashboard.js](app/module/wos/static/js/dashboard.js) ·
[wos.css](app/module/wos/static/css/wos.css) ·
[app.js](app/module/wos/static/js/app.js)

### 2026 — WOS semantic embedding atlas

**Question.** The dashboard's aggregates answer "what is the stream about?" but
not "what does the whole corpus look like?" — there was no view that placed
every observation on one semantic plane.

**Decision.**

1. **A Representation tab, plus a dashboard preview.** The full atlas lives at
   `#representation/semantic` (tab `Semantic`): a 2-D map, the region ranking,
   composition over time, and derived insights. The Dashboard carries a compact
   `Semantic Space` card in its last cell. The map draws a deterministic,
   region-aware sample (~1,500 points) while every count, growth rate,
   sparkline and evolution share is computed over the full window.
2. **Batch pipeline, stored as a snapshot.** `wos/embedding.py` embeds every
   observation with **Model2Vec static embeddings** (`potion-base-8M`, ~30 MB,
   CPU-only; lexical TF-IDF fallback), clusters in the embedding space, then
   projects with **PCA(2)**. UMAP is opt-in (`WOS_SEMANTIC_UMAP=1`) because its
   numba/scikit stack is a heavy dependency for a once-in-a-while batch. The
   result is one `SEMANTIC-current` document; `GET /api/semantic?hours=` only
   clips it to the requested range.
3. **One cluster source of truth.** Recompute mirrors assignments and the 2-D
   projection into `CLUSTERS-current`, so clicking a region filters
   Observations through the existing `/api/search?cluster=` path.
4. **Labels are editable.** Regions get top-term labels by default;
   `config/topic-labels.json` can override a cluster id with a human name and
   description.
5. **Dependencies stay out of the image.** The batch needs only `numpy` and
   `model2vec`, declared in `requirements-semantic.txt` (deliberately *not*
   `requirements.txt`, which the Dockerfile concatenates). The container serves
   the stored snapshot; `make semantic` refreshes it on the host. The first
   attempt used `fastembed` (bge-small ONNX) and UMAP: ~9 GB RAM, minutes per
   run, and a much heavier image — replaced by static embeddings.

**Rationale.** Static embeddings cost seconds instead of minutes and keep the
batch under 1 GB, which matters more on this host than the extra separation a
transformer would buy. Storing the atlas once and windowing it at read time
keeps the range selector instant and means four ranges never mean four
different maps.

**Trade-offs accepted.** The projected layout is fixed at recompute time and
moves between runs (PCA). Static embeddings are lexical-ish: they cluster by
vocabulary, not by deep semantics, and separate languages by tokens. A full
atlas is a large document (points + assignments), and the first recompute
downloads the ~30 MB model.

**Implements.** [embedding.py](app/module/wos/embedding.py) ·
[server.py](app/module/wos/server.py) ·
[semantic.js](app/module/wos/static/js/semantic.js) ·
[app.js](app/module/wos/static/js/app.js) ·
[wos.css](app/module/wos/static/css/wos.css) ·
[semantic_cli.py](app/module/wos/semantic_cli.py) ·
[requirements-semantic.txt](app/module/wos/requirements-semantic.txt)

### 2026 — WOS topic flow and observation flags

**Question.** The WOS dashboard opened with a Top Topics bar list that repeated
what the word cloud already said, had no view of how topics move through time,
and offered no way for the reader to keep an item they wanted to return to.

**Decision.**

1. **Drop the Top Topics card.** The word cloud ("What's happening now?") is the
   topic summary; a second ranked list of the same terms was noise.
2. **Add Topic Flow.** A stacked area of semantic clusters per bucket, taken
   from the analytics `cluster_volume` section; when clustering has not run it
   falls back to `term_volume` (top terms per day), so the card is never blank
   for lack of a batch job.
3. **Add a highlight flag.** `highlighted`/`highlighted_at_ms` are fields on the
   observation document, written through
   `POST /api/observations/<id>/highlight` and read back through
   `GET /api/highlights` (a `highlighted` view in the `wos-search` ddoc). The
   flag is a single boolean mark — no notes, tags or separate annotation doc.
4. **Order the dashboard as a reading path.** The right rail carries What's
   happening now → Newest arrivals → Highlighted observations; the analytical
   panels follow it. The Observations sheet exposes the flag on every row and
   in the detail dialog (`f` on the focused row).

**Rationale.** Highlights are reader state, so they belong in the shared store,
not in one browser's localStorage. Putting the flag on the observation document
is safe because ingest never rewrites an existing doc (duplicates are rejected),
so a later poll cannot clear the mark. Topic Flow uses the pre-aggregated
analytics blob, so it adds no corpus scan.

**Trade-offs accepted.** The flag lives on the collected record rather than in a
separate overlay; if the observation is ever deleted the flag goes with it.
Topic Flow follows the loaded analytics window instead of sharing Observation
Flow's 24h/7d/30d selector, because cluster counts are materialised per day.

**Implements.** [server.py](app/module/wos/server.py) ·
[dashboard.js](app/module/wos/static/js/dashboard.js) ·
[search.js](app/module/wos/static/js/search.js) ·
[store.js](app/module/wos/static/js/store.js) ·
[wos.css](app/module/wos/static/css/wos.css) ·
[test_wos.py](app/module/wos/test_wos.py) ·
[test_wos_content.py](app/module/wos/test_wos_content.py)

### 2026 — The rails reach the plates: one edge for every header and footer

**Question.** After the shell geometry landed, a measured pass over every surface
(1440px, rail = clientWidth − 24) still found the right line broken in four
places and the left line in five: the GSS `● SAVED` ended at 1400 instead of
1408 (`.save-state { margin-right: 8px }`); AIAS's sidebar sat 16px deep
(`.sidebar-section` re-applied padding around a nav that already had 24);
PRAS, the AGS policy pages and CES re-padded a `.topnav-in` that was already
inside the page wrap (24/28/32px inset); the Lebrija nav centred on the window
while its content centred on the column left of the lesson sidebar (134px
shift); MAD, GIS, AIAS and AOOS had no footer at all. Hub plates also carried
five different content widths (824–936), and CTES/GCAL/SARL two-card rows were
3:2 with the emptier card on the wide side.

**Decision.**

1. **One rail wins over local padding.** A `.topnav-in` inside a page wrap is
   `max-width: none; padding: 0`; the Lebrija nav moved inside `.principal`;
   the GSS guide nav moved inside its wrap. AIAS's sidebar section drops its
   horizontal padding. The GSS status loses its trailing margin.
2. **Hub plates share one 1056px content column**: index, docs, ATE, CES, PKS,
   PRAS, AGS and GWOB. About keeps its 888 reading column + margin TOC; the AGS
   policy documents (664), the GSS guide (764) and Lebrija (816) keep their
   measures and now align their navs to them.
3. **Footers are part of the shell**: MAD, GIS, AIAS and AOOS get the same
   `.app-footer` as the other tools (rule + title + pill + meta), so every shell
   page ends on the same 292/1408 rails.
4. **`.duo-grid` is 1:1**, not 3:2 — the wide side was regularly the emptier
   card (a donut inside 660px).
5. **No phantom rails**: a shell without an aside (PKTS) lets the search follow
   the brand instead of hanging on the aside-derived 292 line.
6. **No centred inner max-width in the shell.** GSS still carried
   `.gss-cols { max-width: 1340px; margin: 0 auto }`, so on a 1920 or 2560
   viewport its editor and metrics rail stopped 128px short of the header's
   right edge. The max-width is gone: the columns fill the main content box at
   every width. This was the 1440px blind spot — at 1440 the 1340px cap never
   engaged, so the rail measured aligned while wide screens broke it.

**Rationale.** A rail is only a rail if the eye can follow it from the header to
the footer. A page that pads its nav "one more time" and a status that stops 8px
short are the same defect: local spacing beating the shared line. The fix is
one rule at a time in the shared layer or the plate's own copy, and a measured
check after.

**Trade-offs accepted.** (a) Hub plates are 200px wider; the editorial landing
pages read more like an index than a broadsheet. (b) The header's right half
stays empty where a tool has no actions — no fake affordances were added.
(c) Lebrija's nav border now spans the content column only, not the window.

**Implements.** [`app/support/ui/css/shell.css`](app/support/ui/css/shell.css),
[`app/support/ui/css/layout.css`](app/support/ui/css/layout.css),
[`app/module/aias/static/css/layout.css`](app/module/aias/static/css/layout.css),
[`app/module/ate/tool/gss/static/css/gss.css`](app/module/ate/tool/gss/static/css/gss.css),
`app/module/ate/tool/gss/static/docs.html`,
`app/module/{pras,ags,ate,pks,gwob}/…` (nav + container rules),
`app/module/pks/learn/lebrija/index.html`,
`app/module/{mad,gis,aias,aoos}/static/index.html` (footers).

### 2026 — One geometry for the shell: header, aside, main and footer share rails

**Question.** Every tool had normalised its header on its own. The brand sat at
one padding, the search pill began on or past the sidebar's border (x=290–955
depending on the tool), the action buttons ended at a different right edge from
the content, the search and the buttons were 36 and 34px tall, and the aside's
warm rail stopped at the colophon instead of running to the page foot. The
five-KPI ledgers (CTES, GCAL, SARL) dropped a lone card onto a second row; the
ACSMS rail rendered under the main column because its template never closed
`.chart-grid-2`; AOOS goal bars were inline spans, so they painted nothing.

**Decision.**

1. **A single gutter — 24px — for header, aside, main, footer and colophon.**
   The header brand occupies `--sidebar-width - gutter` (244px), so the search
   begins exactly on the main column's left rail (292px) and the actions end on
   its right rail (`viewport - 24`). Nothing crosses the sidebar's border.
2. **The search is one pill in `/ui/css/shell.css`**: a static icon cell and a
   borderless input, both 34px tall like a header button, so icon, input and
   buttons share a centreline.
3. **The aside is painted full page height** by `.app-shell::before` (column 1,
   rows 2..-1), so its warm wash and right border continue past the colophon.
4. **The KPI ledgers own their edge cases**: a five-cell ledger stays one row
   of five; a lone trailing cell spans the row; the AOOS `#dashGrid` folds to
   five columns before two.
5. **The brand is the only thing allowed to wrap.** A name without a
   `.brand-kind` wraps (balanced) inside the 244px cell at >700px and becomes
   an ellipsis below; a name with a kind stacks.
6. **Basic breakage fixed in the same pass**: the ACSMS template closes
   `.chart-grid-2` (rail restored beside `dash-main`); the AOOS goal fill is a
   block; the GSS "Focus" button and its dead mode are gone, leaving the save
   status; GSS sidebar items, About/Docs/ATE navs and the Docs jump grid sit on
   their plate's rail.

**Rationale.** The shell is the product: a different left rail on every tool
reads as six products, and a search that starts on the sidebar's line makes the
grid invisible. Fixing the geometry once in the last-loaded stylesheet
(`shell.css`) beats per-tool patches, and it is where the header, aside and
ledger already meet.

**Trade-offs accepted.** (a) The brand column is opaque: a long single-line
name wraps instead of widening the cell, so AIAS reads as two lines at 1440.
(b) On phones the header becomes two rows (brand, then actions) and the search
is hidden below 650px. (c) The AOOS five-column ledger wraps two labels
("Scheduled blocks", "Blocked actions"). (d) The plate widths still differ:
index/docs are 1056, About is 888 plus its margin TOC — each is internally
symmetric, not identical.

**Implements.** [`app/support/ui/css/shell.css`](app/support/ui/css/shell.css),
[`app/support/ui/css/layout.css`](app/support/ui/css/layout.css),
[`app/module/aoos/static/css/views.css`](app/module/aoos/static/css/views.css),
[`app/module/acsms/static/js/dashboard.js`](app/module/acsms/static/js/dashboard.js),
[`app/module/ate/tool/gss/static/js/gss.js`](app/module/ate/tool/gss/static/js/gss.js),
`app/module/ate/tool/gss/static/{index.html,css/gss.css}`,
[`app/about.html`](app/about.html), [`app/docs.html`](app/docs.html).

### 2026 — The brand lockup stacks instead of overrunning the aside

**Question.** Six plates rendered a one-line brand wide enough to run past the
sidebar's right edge (x=268 at 1440): AOOS 362, gcal 364, acsms 345, sopcs 313,
loop 295, ctes 290. WOS had already solved it locally by stacking the
classifying word ("System") beneath the name, and GSS copied that — two
near-identical css blocks in two tools, and no rule for anyone else.

**Decision.**

1. **The lockup is a shell component.** `.brand-name` / `.brand-kind` and the
   stacked `.brand-wordmark` geometry now live once in
   `/ui/css/layout.css`; the copies in `wos.css` and `gss.css` are gone.
2. **Opt-in by markup.** `.header-brand .brand-wordmark:has(.brand-kind)`
   switches the column layout, so a one-line wordmark renders exactly as
   before; a tool joins the lockup by adding a `.brand-kind` child.
3. **Only the overflowing plates were changed**, splitting at the classifying
   word so the full name survives across the two lines: AOOS (Agent Operation /
   Organization System), gcal (General Connector / Abstraction Layer), acsms
   (Capability / Self-Management System, its tagline kept), sopcs (Standard
   Operating / Procedures), loop (Autoregia Agency / Dashboard), ctes
   (Computation Task / Execution). MAD, GIS, AIAS and SARL already fit and were
   left alone; PKTS/PWTS have no sidebar (single-column tab-bar shell).

**Rationale.** The header spans both columns, so a long brand crossing x=268 is
not a collision — it is a misalignment: the name ends above the main column
while the aside below it stops earlier. Moving the classifying word down keeps
the core name at one line, keeps the 58px header intact (28px lockup), and
turns six local hacks into one shell rule.

**Trade-offs accepted.** (a) The stacked kind line is smaller and quieter than
the name, so a two-word kind ("Abstraction Layer") reads as a descriptor, not a
title — deliberate. (b) The accent (`<em>`) stays on the name line, which moved
it from "Execution"/"Procedures" to "Task"/"Operating" in ctes and sopcs.
(c) ACSMS loses its oxford accent word, since "Self-Management" moved to the
mono kind line. (d) `:has()` is required (Baseline 2023+) — fine for the
target browser set.

**Implements.** [`app/support/ui/css/layout.css`](app/support/ui/css/layout.css),
[`app/module/wos/static/css/wos.css`](app/module/wos/static/css/wos.css),
[`app/module/ate/tool/gss/static/css/gss.css`](app/module/ate/tool/gss/static/css/gss.css),
`app/module/{aoos,loop,acsms}/static/index.html`,
`app/module/ate/tool/{ctes,gcal,sopcs}/static/index.html`,
[`spec/ui.spec`](spec/ui.spec) §5.2.

### 2026 — WOS: analytics become incremental, and the corpus gets a vocabulary

**Question.** The corpus passed five thousand observations and the dashboard
stopped working: ``/api/analytics`` took 13.3 s for a seven-day window and
22.5 s for all time, ``/api/sources/status`` 13.1 s, and the collector was
crawling because ``/api/state`` took 11.5 s *per spec* to return one small
document. Measured causes, in order of cost: ``Store.all()`` fetched each
document in its own HTTP request (5,926 GETs, 11.6 s), and the analytics blob
re-tokenised every document on every request (10.9 s for the full corpus).
Separately, the vocabulary was noise — ``model`` **and** ``models``,
``year``/``years``, ``que``, ``los``, ``2026``, ``time``, ``people`` — because
the tokenizer knew one language's stopwords and never folded a plural.

**Decision.**

1. **One bulk read instead of N+1.** ``Store.all()`` uses
   ``_all_docs?include_docs=true`` (0.86 s), and ``docs_range()`` exposes id
   ranges for time-ordered documents. Shared layer, so every sub-system that
   scans its store benefits.
2. **Poll cursors are read by id.** ``/api/state?source_id=X`` does one
   ``get()``; the unfiltered list comes from a ``by_type`` view. The collector
   sweep went from ~25 min to seconds.
3. **Aggregation happens once per document, at write time.** ``rollup.py``
   folds each new observation into ``ROLL-H-<hour>`` (48 h retention),
   ``ROLL-D-<day>`` (90 d) and ``ROLL-ALL``: counts per source and type, tone
   sum and buckets, regions, term/bigram counts and co-occurrence pairs. Ingest
   therefore costs 1–3 reads and writes per batch, not a corpus scan.
4. **Requests merge buckets, never documents.** ``/api/analytics`` reads the
   buckets in the window (two id-range reads), merges counters and assembles
   the same blob the browser already knows. Cluster sections are materialised
   by ``/api/cluster`` (``cluster_agg``) and clipped to the window at read
   time. The blob is cached for 30 s per window, because a sweep moves the
   revision every few seconds and a revision-keyed cache would rebuild on every
   request during a poll burst.
5. **The blob states its own coverage.** Every response carries
   ``coverage {docs, first_ms, last_ms, granularity}`` and the dashboard renders
   "N in window · as of 4m · day buckets" instead of implying a live total. A
   window is bucket-aligned (±1 hour or day), which is what the granularity
   field says.
6. **The vocabulary is normalised and filtered.** Tokens now drop numbers and
   handles, drop function words in every language the corpus carries
   (es/ca/fr/de/it), drop web/publisher boilerplate, and fold plurals
   (``models→model``, ``studies→study``). ``model 633 + models 617`` is now one
   row at 1,255; ``time``, ``people``, ``que`` and ``2026`` are gone.
7. **A rebuild path exists and is honest about its cost.**
   ``python -m wos.rollup_cli`` rebuilds from the corpus (~21 s for 5.7k docs),
   ``--prune`` drops expired buckets, ``--stats`` reports what is stored,
   ``ensure()`` rebuilds automatically when the bucket version changes, and a
   lock keeps ingest from interleaving with a rebuild in the same process.

**Rationale.** A personal instrument that must re-read its whole archive to
draw a word cloud cannot grow. The corpus is append-mostly, so the cheap place
to aggregate is the write, which happens once per item; the read then touches
36 small documents instead of 5,752 large ones. Folding plurals and dropping
function words is not cosmetics — the top-20 list is the dashboard's main
reading surface, and half of it was grammar.

**Trade-offs accepted.** (a) Aggregates are bucket-aligned, so a "24 h" figure
is the last 24 whole hours, and a delete from the store (outside the API) is not
subtracted from the buckets — ``--rebuild`` is the repair. (b) Day buckets are
pruned at 90 days; ``ROLL-ALL`` keeps exact lifetime totals, so a very old
window has totals but no series. (c) Hour buckets are capped hard (1,200 terms,
no pair graph) so a 7-day request stays cheap; co-occurrence comes from day and
lifetime buckets. (d) The 30 s cache can serve a figure up to 30 s old, which
``coverage.last_ms`` exposes. (e) Rebuilding in a separate process while the
collector writes can drop a few items — documented in the module; the lock only
covers one process.

**Implements.** [`app/module/wos/rollup.py`](app/module/wos/rollup.py),
[`app/module/wos/rollup_cli.py`](app/module/wos/rollup_cli.py),
[`app/module/wos/analytics.py`](app/module/wos/analytics.py) (bucket contract,
``compute_from_rollup``, tokenizer), [`app/module/wos/server.py`](app/module/wos/server.py)
(write hook, analytics/status/stats/state endpoints, 30 s cache),
[`app/support/storage/couchdb_store.py`](app/support/storage/couchdb_store.py)
(bulk ``all``, ``docs_range``), [`app/module/wos/static/js/dashboard.js`](app/module/wos/static/js/dashboard.js)
(coverage line), [`app/module/wos/test_wos.py`](app/module/wos/test_wos.py).

### 2026 — WOS: duplicates are rejected and every spec change leaves a trail

**Question.** Two things were invisible in the running system. An observation
served a second time (the same tweet under two watched handles, a feed
re-publishing an entry) was silently **rewritten**: `_write_observations` saw
the existing document id, kept the richer body and `put` it again, so the store
flipped revisions for a copy that was, in practice, identical — and nothing was
logged. And a source could be paused, retimed or removed from Settings (or from
`config/seed.json`) with no record anywhere: the next dashboard was simply
missing a dot, which is indistinguishable from a bug.

**Decision.**

1. **A duplicate is rejected, not merged.** The document id is
   `obs_id(source, native_id)` — a stable hash — so an item can only occupy one
   document. When the id exists the incoming copy is dropped; the first copy
   wins and the store is never rewritten. `/api/ingest` and `/api/poll` return
   `rejected` instead of `merged`.
2. **Every rejection is one log line.** `[WOS] INFO DUP <spec> <doc-id>
   native=<id> already stored <iso> — rejected`. The collector prints the
   summary (`fetched/written/rejected`), so `docker logs autoregia` shows both
   the decision and its count. Measured on the first full sweep: 5,334 written,
   64 rejected (1.19 %).
3. **The logger is scoped, not root.** `logging.getLogger("wos")` with its own
   stdout handler and `propagate = False`. The root logger is configured by the
   CES tool (`[CES] %(levelname)s %(message)s`) at import time, so relying on it
   would have printed WOS lines as `[CES]`.
4. **Spec mutations are audited.** Create / retime / enable / disable / remove
   append to an append-only `SOURCE-AUDIT` doc (capped at 500 entries), log one
   `[WOS] SOURCE <action> <id> — <summary>` line, and are readable at
   `GET /api/sources/audit`. The Self Monitoring view renders them under
   "Source changes" (when · action · source · detail) — the operations view is
   where a decision about the system belongs, next to its task journal.
5. **Disabling is recorded as loudly as removing.** `PATCH {enabled:false}`
   logs `SOURCE disabled`, and a seed spec that is deleted is logged as
   `removed … (seed spec tombstoned)` so a fresh database cannot resurrect it
   silently.

**Rationale.** An archive whose writes are idempotent but silent cannot be
audited, and a monitoring system whose own configuration changes are invisible
would be failing at its first job. Rejecting (rather than merging) also makes
ingest a pure function of the document id: the same batch can be replayed
without changing any stored byte, which is what makes retries safe.

**Trade-offs accepted.** (a) A later copy with a longer body no longer upgrades
the stored one — the merge only ever fired within one source, where the text is
identical, so the loss is theoretical but real. (b) Per-rejection logging is one
line per item; at ~1 % of traffic that is ~60 lines per full sweep, acceptable
at INFO. (c) Removing a spec does **not** delete its observations: they are the
archive, and the audit records why collection stopped.

**Implements.** [`app/module/wos/server.py`](app/module/wos/server.py)
(`_write_observations`, `_audit`, `/api/sources/audit`, scoped logger),
[`app/module/wos/static/js/self-monitoring.js`](app/module/wos/static/js/self-monitoring.js)
(source-change table), [`app/module/wos/static/css/wos.css`](app/module/wos/static/css/wos.css),
[`app/module/wos/config/seed.json`](app/module/wos/config/seed.json),
[`app/module/wos/test_wos.py`](app/module/wos/test_wos.py).

### 2026 — WOS: the stream becomes one sheet, one screen

**Question.** The Observations page was a document that happened to be a list:
20 rows of title + abstract, a filter bar above and a pager three screens below
the fold. Nothing about it told the reader how much of the window they were
seeing, and the only way to reach the next twenty items was to scroll past the
twenty already read. A list whose footer you cannot see cannot tell you where
you are in it.

**Decision.**

1. **The page size is the viewport.** The sheet is a flex column of fixed
   height; after render the list is measured and the page size becomes however
   many one-line rows fit (`clamp` 5–40), which the store then requests from
   `/api/search`. The shell is pinned to `100dvh` only while `#search` is
   mounted (`body.wos-sheet-view`), so the pager is part of the sheet and the
   page never scrolls. A resize re-measures, snaps the offset to the new grid
   and refetches.
2. **A row is a triage line, not a document.** Five fixed columns — when it
   arrived (day label when the day changes, clock otherwise), where it came
   from, what it says, who said it, its score — all on one line. The body text
   moved to a detail dialog with the item's actions: open original, mark
   read/unread, copy link, more from this source.
3. **The source is named next to its colour.** The old row carried two
   unlabelled dots (an unread marker and a source colour); a colour without a
   legend is a test of memory. The dot now sits beside the source name, quiet
   enough not to compete with the title, and unread state is carried
   typographically (weight and ink) instead of by a mark.
4. **Counts come from the server, unfiltered.** `/api/search?facets=1` counts
   the same window with the source filter lifted, so a chip says how many
   items clicking it would show and the row stays stable while a source is
   selected. A second read happens only when a filter is active.
5. **Client-side filters stay honest.** Unread and thread-collapsing are local,
   so they may hide rows *within* a page; the footer then says how many were
   hidden rather than pretending the page is full.
6. **The brand is a name and a kind.** `World Observation` on the first line,
   `SYSTEM` beneath it in mono letter-spaced small caps, inside the existing
   58 px header; the shell's one-line brand stays untouched for other tools.
7. **A dialog bug found on the way.** `AUTOREGIA.dialog` called a bare
   `close()` in its Esc and scrim handlers, which resolves to `window.close`
   and silently does nothing — Esc and scrim-click had never closed a dialog in
   any tool. Both now call `api.close()`.

**Rationale.** "One page is one screen" is a measurement, not a style: the
reader always sees a full page, knows the page's range, and turns to the next
one without scrolling. Putting the abstract in a dialog keeps the list
scannable at 34 px per item and gives the actions somewhere to live. Naming the
source costs a column of quiet mono text and removes the only piece of
decoration on the page that carried information without delivering it.

**Trade-offs accepted.** (a) The first render fetches a skeleton, measures, and
then fetches the real page — one extra round trip on entry, none afterwards.
(b) Unread/threads filtering hides rows inside a page instead of repaging, so a
page can show fewer than its size; the footer says so. (c) The sheet pins the
document height, so a very short viewport scrolls the list internally rather
than the page. (d) The one-line row truncates long titles; the full title is in
the dialog and in the row's `aria-label`.

**Implements.** [`app/module/wos/static/js/search.js`](app/module/wos/static/js/search.js)
(sheet, fit, dialog, keys), [`app/module/wos/static/js/store.js`](app/module/wos/static/js/store.js)
(`setPageSize`, `facets`, offset snapping), [`app/module/wos/server.py`](app/module/wos/server.py)
(`_query_docs`, `facets`), [`app/module/wos/static/css/wos.css`](app/module/wos/static/css/wos.css)
(row anatomy, `wos-sheet-view`, brand lockup),
[`app/module/wos/static/index.html`](app/module/wos/static/index.html) (brand markup),
[`app/support/ui/js/ui.js`](app/support/ui/js/ui.js) (dialog Esc/scrim),
[`app/module/wos/test_wos.py`](app/module/wos/test_wos.py) (facets),
[`app/module/wos/test_wos_content.py`](app/module/wos/test_wos_content.py) (sheet guards).

### 2026 — WOS: the reading surfaces stop describing themselves

**Question.** WOS had grown a user manual addressed to its own author: the
Documentation and About pages explained the repository, the CouchDB documents
and the adapter classes; the dashboard and Sources panels padded their real
numbers with invented ones; and the sidebar presented three "groups" that were
really a list of nine entries with one label above each, so the reading order
was whatever the array happened to say. A page that explains its own plumbing
tells the reader nothing about the world, and a panel that shows a number it
cannot derive is worse than an empty one.

**Decision.**

1. **Documentation and About describe the instrument, not the repository.**
   Both were rewritten as prose with real `h2` sections and a sticky table of
   contents; no module paths, database names, acronyms or internal operation
   codes. The self-monitoring page keeps its codes: it is the operations view,
   and there the codes are the subject.
2. **Nothing invented ships.** Any figure the UI cannot compute from the
   store is not rendered, and any control that does nothing is removed —
   the Sources "Density" button, the per-row "Observations/Activity" columns
   (per-*type* totals repeated on all 182 spec rows, which read as per-source),
   the activity filter built on them, and the GDELT copy on the dashboard.
3. **Activity is a real histogram, in local time.** `/api/sources/status`
   returns hourly buckets for 24 h and daily buckets for 7 d / 30 d; the client
   formats the bucket timestamps in the reader's timezone instead of echoing
   server labels. The "Next poll" cell reads `interval_effective_s` and
   `next_due_ms` from the same response rather than guessing from `interval_s`.
4. **Two groups, drawn as rules.** Observation (Dashboard, Observations,
   Representation) and System (Sources, Settings, Self Monitoring,
   Documentation, About). Representation is a way of reading the stream, so it
   belongs with the stream, not in a group of one that repeated its own label.
   A group label is a labelled rule: 24 px above the group, a hairline filling
   the row, 8 px below. The change is scoped to `wos.css`; the shared
   `sidebar-label` is used by eleven tools and the collapse breakpoint stays
   untouched.
5. **One page, one identity.** `#search` lost its facet chips and its second
   control row: a single control bar (query, window, source, sort, threads,
   hide-read), ruled rows, one pager and a status line that states what is
   shown and what is filtered. A row toggles read state on click.
6. **A chart that animates looks empty.** The word cloud laid every word out
   only after ~4 s of staggered `layoutAnimation`; it now paints in one frame.
   Chart canvases are tracked by `ResizeObserver` where a panel can change size
   after init.

**Rationale.** The system is a personal instrument for watching the world; a
reader opening Documentation wants to know what the page does for them, not
which class fetches the feed. The same test applies to numbers: a KPI the store
can answer is a measurement, a KPI reconstructed from a neighbouring panel is
decoration. Grouping follows the reading order the operator actually uses;
rules make the two groups legible without adding a third kind of heading to the
shell.

**Trade-offs accepted.** (a) Docs no longer serve as a module map — that job
stays with `README.md` and this log, where it is versioned and searchable.
(b) The `#search` rewrite drops the facet chips, so narrowing by cluster or
tone now happens on the Representation pages instead of beside the results.
(c) The sources table no longer shows type-level totals per row; those live in
the Source Types donut and the status KPI strip. (d) The guard tests in
`test_wos_content.py` assert on copy, so rewording the docs means updating the
guard in the same commit.

**Implements.** [`app/module/wos/static/js/app.js`](app/module/wos/static/js/app.js)
(views, docs, about), [`app/module/wos/static/js/search.js`](app/module/wos/static/js/search.js),
[`app/module/wos/static/js/sources.js`](app/module/wos/static/js/sources.js),
[`app/module/wos/static/js/dashboard.js`](app/module/wos/static/js/dashboard.js),
[`app/module/wos/static/js/views.js`](app/module/wos/static/js/views.js)
(`sourceColor`, relative/absolute time), [`app/module/wos/server.py`](app/module/wos/server.py)
(`activity`, `next_due_ms`), [`app/module/wos/static/css/wos.css`](app/module/wos/static/css/wos.css),
[`app/support/ui/css/views.css`](app/support/ui/css/views.css) (shared `.doc-*`),
[`app/module/wos/test_wos_content.py`](app/module/wos/test_wos_content.py).

### 2026 — WOS: a writable settings layer, and per-view design audits

**Question.** WOS configured itself through `config/seed.json` and environment
variables only: adding a feed, pausing a noisy source, or pointing `nitter` at
the new private instance meant editing a shipped file or `.env` and restarting.
The Settings entry in the sidebar was a toast that said the build was
read-only. Meanwhile the UI audit could only measure server-rendered plates, so
hash views — including `#self-monitoring` — were never audited at all.

**Decision.**

1. **Two override documents, one precedence rule.** `SPEC-OVERRIDES` (per-spec
   patches, plus tombstones) and `SETTINGS` (adapter settings) live in the
   `wos` CouchDB. Reads resolve **seed file → environment → DB**, and the API
   reports which layer won (`origin`). The seed file is never written.
2. **Removal is a tombstone, not a rewrite.** Deleting a spec that ships in the
   seed stores `{"deleted": true}`; only specs added through the API are
   removed outright. A container rebuild therefore cannot resurrect a source
   someone removed, nor drop one they added.
3. **The instance list is applied, not re-read.** `NitterSource.set_instances()`
   carries the resolved list; `PATCH /api/settings` pushes it into the live
   adapter. The seed's `settings.nitter_instances` is no longer copied into
   `WOS_NITTER_INSTANCES` at import — that made a seed default report itself as
   an environment override.
4. **Settings is a view, not a chrome action.** `#settings` renders like every
   other view; the `action:` escape hatch in `VIEWS` keeps a defensive stub but
   has no entries. It edits instances, and lists/adds/edits/pauses/removes/polls
   specs.
5. **The audit harness understands hash views.** `ui_audit.py --views`
   navigates the fragment directly and waits for a render selector, then applies
   the same overflow/console/`wide` probes. The first run found real defects in
   `#self-monitoring` that the viewport probe cannot see: a table clipped inside
   its card (missing `.src-table-wrap`, six columns in 630px), detail labels
   collapsed to a 10px grid column, timestamps colliding in a 30px column, and
   an orphaned KPI cell on mobile.

**Rationale.** The seed file is a fixture and should stay reviewable in git;
runtime configuration belongs where a running system can be changed without a
rebuild. Keeping overrides in one document per concern makes precedence
auditable in one place instead of scattered across a file, the environment and
a database. Extending the audit to hash views was the prerequisite for any of
this: the Settings screen reuses the table, KPI and state patterns that
`#self-monitoring` had wrong.

**Trade-offs accepted.** (a) Two sources of truth for configuration — answered
by surfacing `origin` in the API and the UI badge rather than hiding it.
(b) Single-document overrides have last-write-wins semantics; with one operator
that is a feature, not a gap. (c) `_specs()` now performs one extra document
read per call, including per poll. (d) The audit harness still judges layout
mechanically (overflow, clipping by the viewport, console errors); deciding that
a clipped table *inside* a card is wrong still required reading the screenshot.

**Implements.** [`app/module/wos/server.py`](app/module/wos/server.py)
(`SPEC-OVERRIDES`/`SETTINGS`, `_specs`, `/api/settings`, `/api/sources` CRUD),
[`app/module/wos/sources/nitter.py`](app/module/wos/sources/nitter.py),
[`app/module/wos/static/js/settings.js`](app/module/wos/static/js/settings.js),
[`app/module/wos/static/js/self-monitoring.js`](app/module/wos/static/js/self-monitoring.js),
[`app/module/wos/static/css/wos.css`](app/module/wos/static/css/wos.css),
[`app/support/tools/ui_audit.py`](app/support/tools/ui_audit.py) (`--views`),
[`app/module/wos/test_wos.py`](app/module/wos/test_wos.py).

### 2026 — X acquisition moves to a private Nitter instance

**Question.** WOS reaches Twitter/X through public Nitter mirrors, and that
premise has collapsed: `zedeus/nitter` was archived on 2026-10-09 after a
cease-and-desist from X Corp., the surviving public instances serve
`/<handle>/rss` unreliably, and the official API has no realistic free tier. A
cookie-driven acquisition path also contradicts the source policy's *free and
no-auth* rule. How does the sense organ for X stay operational?

**Decision.**

1. **A private, single-user Nitter runs as its own container**
   (`ops/nitter/`): `zedeus/nitter` pinned by digest, Redis alongside, bound to
   `127.0.0.1:8095`. It is not a sub-system — no `SUBSYSTEMS` entry, no
   CouchDB, no URL prefix, and `make deploy-local` does not touch it.
2. **The x.com session is a file, not configuration.**
   `ops/nitter/secrets/sessions.jsonl` (mode 0600, git-ignored, mounted
   read-only) carries `auth_token` + `ct0`. Nothing in `.env` authenticates.
3. **`NitterSource` honours an explicit instance scheme.** `instance_url()`
   treats a bare host as https and an explicit `http://` as-is, so
   `WOS_NITTER_INSTANCES=http://127.0.0.1:8095` works with no other change; the
   dedup key `("nitter", <status_id>)` and the `native_url` rewrite are
   untouched, so the existing tweet corpus stays continuous.
4. **Public mirrors remain as fallback**, listed after the local instance.

**Rationale.** Keeping acquisition in a separate container leaves the
repository the source of truth for how it is built and run, while isolating the
one credential the system holds from the application image. The private
instance speaks exactly the `<handle>/rss` contract WOS already implements, so
neither the adapter's semantics nor the dedup namespace had to change.

**Trade-offs accepted.** (a) A documented exception to the no-auth source
policy: an account-driven session can be rate-limited or banned. (b) The image
is frozen at the archive date — when X changes an endpoint the feed goes silent
and the migration is swapping to the maintained fork `xiaoY233/nitter`, which
shares the RSS routes and the session format. (c) The session file is
irreproducible from the repository by design; it is a credential, not
configuration.

**Implements.** [`ops/nitter/compose.yml`](ops/nitter/compose.yml),
[`ops/nitter/nitter.conf.template`](ops/nitter/nitter.conf.template),
[`ops/nitter/README.md`](ops/nitter/README.md),
[`Makefile`](Makefile) (`nitter-config|up|down|logs|health`),
[`app/module/wos/sources/nitter.py`](app/module/wos/sources/nitter.py),
[`.env.example`](.env.example).

### 2026 — MAD: demo data removed, the archive begins at zero

**Question.** MAD shipped with 30 seed records that demonstrated every record
type and every chart. Every number on the dashboard was a demonstration rather
than a memory, and the tool is now going into real use. Should the demo stay?

**Decision.**

1. **The seed is emptied.** `data/records.json` becomes `[]`, and the live
   `mad` database is reset with `bin/reset_archive.py`; a fresh install starts
   empty. The optional-seed behaviour stays, but the file ships empty.
2. **A backup was taken first.** The 31 pre-reset records (30 seed + 1 test
   capture) were exported to `/tmp/opencode/mad-export-20261210.json`, outside
   the repository.
3. **The reset is recorded.** `REC-2026-00000` — “The archive begins” — an Event
   in Knowledge Management, High confidence, Long-term horizon, tagged
   `milestone`. The count is 1, and the zero record is the only thing the demo
   left behind.
4. **Empty states stopped lying.** The records table says “No records yet. The
   archive starts empty.” instead of “no records match these filters”; the
   summary says “The archive is empty” instead of offering a link to the empty
   month it already displays.
5. **Docs stop describing a 30-record initial dataset.** The seed file is
   documented as optional and empty.

**Rationale.** A memory aid whose archive is sample data cannot be trusted.
Starting at zero makes every subsequent number the user’s own, and keeping one
record of the reset makes the transition part of the memory instead of
invisible.

**Trade-offs accepted.** Every view starts nearly empty: Time Reference has one
datapoint, the heat map one cell, the evidence matrix one cell, the summary one
record, and the demo’s coverage of every record type is gone. A browser holding
the old cache still shows the old records until the next reload. The backup is
outside the repository and is not a restore path in the UI.

**Implements.** `app/module/mad/data/records.json`,
`app/module/mad/bin/reset_archive.py`, `app/module/mad/server.py`,
`app/module/mad/static/js/{record,summary}.js`, `spec/mad/README.md`, `log.md`.

### 2026 — MAD: captures are fixed, notes and relations append

**Question.** The detail still offered Edit (`PUT`), so a capture could be
rewritten, while notes existed only in the data and relations could only be
read — there was no way to add either. If a record is a capture, how does it
change?

**Decision.**

1. **Records are captures.** The Edit button and `PUT /api/records/<id>` are
   removed, along with `Store.update`. A correction is answered by a note, not
   by rewriting the capture.
2. **Notes are append-only annotations.** The detail lists them and adds a
   composer (text + kind: Note / Reflection / Review). It uses the existing
   `POST /annotations`; a failed write is not appended locally, so an offline
   note never exists only in the browser.
3. **Relations are append-only links.** The detail lists `type → target title`
   (not the raw ID) and adds a composer: a target select of every other record
   and a fixed type vocabulary (`relates-to` default, `based-on`, `part-of`,
   `contains`, `depends-on`, `supersedes`, `superseded-by`, `implements`,
   `advances`, `requires`, `constrains`, `motivates`, `aligned-with`).
   `POST /links` appends `{target, type, created_at}`, rejects self-links,
   unknown targets and duplicates. No unlink.
4. **“updated” becomes “last entry”.** It now moves only when a note or a
   relation is appended, so the label matches what changed.

**Rationale.** A memory aid records what happened; it does not rewrite it. The
capture keeps its identity, while everything that comes later — a reflection,
a review, a relation discovered afterwards — is a separate, dated entry. The
model already had the two lists; this pass gives them their verbs.

**Trade-offs accepted.** No typo repair and no note or relation retraction; a
wrong domain or a mistaken link is answered by a note (retraction would be a
separate append-only event). The target picker is a local autocomplete over the
loaded set, so the real ceiling is that `/api/records` returns every record;
past that, pagination and `/api/search` are the next step, and the control’s
markup survives the swap. Relation inverses are not created automatically.

**Implements.** `app/module/mad/server.py`,
`app/module/mad/static/js/{record,store}.js`,
`app/module/mad/static/css/views.css`, `spec/mad/README.md`,
`design.md` §5.

### 2026 — MAD: records do not carry deadlines

**Question.** The record model still carried `deadline` (9 of 30 documents),
and New Record asked for one. A deadline is a commitment with a clock: it asks
the archive to remember an obligation, while the surface had already stopped
showing overdue or “needs attention” states because a memory aid cannot
adjudicate them. If the system only records, should a record carry one?

**Decision.**

1. **The field leaves the model.** Removed from `schema.json`, from the
   temporal field set (`Created · Updated · Validity · Horizon · Recurrence`),
   from the record model line, and from the seed fixtures.
2. **The surface stops asking.** The editor drops the Deadline row, the detail’s
   All Metadata drops the line, and `server.py` drops it from the POST defaults
   and from `/api/dashboard/stats`.
3. **Stored documents are rewritten.** `bin/purge_operational_fields.py` now
   removes `status`, `priority`, `workflow_state` and `deadline`; it is
   idempotent and is run against the `mad` database.
4. **Real dates stay where they were written.** The CFP date lives in that
   record’s text; nothing is converted into another field.

**Rationale.** Recording, not management. A date worth keeping is part of the
memory; a deadline *field* is a task attribute and the last management artifact
in the model. Removing it also shortens New Record by a row.

**Trade-offs accepted.** There is no queryable date any more, and the nine
stored dates are discarded by the migration — recoverable only from the text
that mentioned them. If MAD later needs temporal ordering of events, an event
record with a timestamp is the representation, not a deadline field.

**Implements.** `spec/mad/schema.json`, `spec/mad/spec.md`,
`spec/mad/README.md`, `app/module/mad/server.py`,
`app/module/mad/static/js/record.js`, `app/module/mad/data/records.json`,
`app/module/mad/bin/purge_operational_fields.py`.

### 2026 — MAD: a 2×2 of previews, opened in a modal

**Question.** The representation page arrived as an accordion: four full-width
card headers with one chart open at a time. It read as a list of headings, the
other three views were invisible, and the four shapes could not be compared at
a glance. What should a set of views be?

**Decision.**

1. **A 2×2 grid of cards** (one column at ≤900px), equal heights. Each card is
   the expand target, with an `external-link` glyph in its corner.
2. **Each card carries a scaled preview** drawn for its own box: shape only, no
   axes, month labels, legends or table headers. The previews are their own
   render mode, not the full chart shrunk to 4px text.
3. **The complete view opens in a modal** (`#repModal`, 960px), with axes,
   labels, the legend, the full Confidence × Evidence table with totals, and
   the caption. Close via X, overlay or Esc — Esc joins the existing handler.
4. **The URL still addresses a view**: `#representation=time-line` opens that
   modal, closing rewrites to `#representation`; legacy `#study` / `#heatmap`
   open the matching modal and `#graph` lands on the grid.
5. **One renderer, two scales.** Each view takes a `compact` flag; the preview
   and the modal draw from the same data code.

**Rationale.** A set of views should show its shapes at once; the preview grid
does, while the modal provides the reading size. The accordion spent the page
on headings and still asked for a click to see anything. The previews keep
their own type sizes, so they read as thumbnails rather than as shrunken charts.

**Trade-offs accepted.** The previews hide the legends and axis values — the
modal carries them, so a preview is a shape, not a reading. Opening a view costs
a click and covers the page. The evidence preview is a bare 5×5 mosaic; the
row/column names exist only in the modal.

**Implements.** `app/module/mad/static/js/{representation,app}.js`,
`app/module/mad/static/index.html`, `app/module/mad/static/css/views.css`,
`spec/mad/README.md`, `design.md` §5.

### 2026 — MAD: one representation page, four cards

**Question.** Representation had become three destinations — Record Study (with
four tabs), Activity Heatmap and Relationship Graph — that each restated the
archive with a page header and a card. The heat map existed twice (a Study tab
and a standalone view), the graph was a static layout with no legend or
control, and the Recurrence tab mostly drew cadences nothing recorded. What
should representation be?

**Decision.**

1. **One destination.** The Representation section becomes the page: Main
   keeps Dashboard, All Records and Record Summary; Representation is a single
   item that opens the cards.
2. **Cards, not tabs.** Four expandable cards in one stack — Time Reference,
   Time Line, Activity Heat Map, and a new **Confidence × Evidence** matrix
   (declared confidence against the evidence level, with row/column totals).
   One card is open at a time; the open card is the URL
   (`#representation=time-line`), and legacy `#study` / `#heatmap` links open
   the matching card, `#graph` lands on the page.
3. **The tabbed Study shell is deleted.** Its three renderers become the
   cards; the tab row, `switch()`/`renderBody()` and the `.study-tab` CSS go.
4. **The duplicate heat map is deleted.** The standalone heatmap shell and
   Study's copy collapse into one renderer used by the Activity Heat Map card.
5. **Relationship Graph is deleted** — view, script, nav item, palette command, `MAD.Graph`
   hook and its CSS. Study dots get their own `.rep-dot` rule instead of
   borrowing `.graph-node`.
6. **Recurrence is deleted** as a representation: the tab, renderer, drawer and
   spoke CSS. The `recurrence` field stays in the record model.

**Rationale.** These are views of one archive, not separate places in it; a
single page lets them share a title, a rhythm and an expansion gesture, and
removes the duplication of the heat map. A card that expands keeps the page
quiet until a view is asked for, and the URL keeps a card linkable. The
evidence matrix adds the one read the page lacked: what the archive claims
against what backs it.

**Trade-offs accepted.** One card is open at a time, so two views cannot be
compared side by side; the page is a stack rather than a dashboard. The
evidence matrix omits no levels, so an empty row (Very Low) is drawn as data.
Deleting the graph removes the only visualisation of links; relationships
remain in each record's detail and in the table's Links count.

**Implements.** `app/module/mad/static/js/{representation,app,command-palette}.js`,
`app/module/mad/static/index.html`, `app/module/mad/static/css/views.css`,
`spec/mad/README.md`, `design.md` §5.

### 2026 — MAD: the year is cumulative

**Question.** The year plot drew monthly counts as a continuous line. After
June it fell to zero and lay on the baseline for six months: a cliff, a dead
tail, and a grey wedge under a falling line. Half the card said “collapse” when
the archive meant “dormant”. What shape should the year take?

**Decision.**

1. **Cumulative, step-after.** The running total runs Jan–Dec (4 → 8 → 12 → 15
   → 20 → 28 in the current data). A step, not a smooth curve: captures arrive
   in monthly batches, and a smooth line would invent accumulation between
   them.
2. **Solid while it grows, dashed while it sleeps.** The line and the fill stop
   at the last capture; a dashed muted tail carries the total to the current
   month. Nothing is drawn into the future, and future month labels are dimmed.
3. **One direct label.** The total sits at the end of the rise; dots mark only
   the months that changed it, and the last capture is the single gold point.
   Each tooltip carries the month's addition and the running total.
4. **The method is in the name.** The card reads “Captured per month ·
   cumulative”, with the note keeping `28 in 2026 · last capture Jun 2026`.
   `plot()` becomes `cumulative()`.

**Rationale.** A falling monthly line reads as failure and wastes half the
card; cumulative reads as accumulation, and dormancy becomes a plateau rather
than a cliff. The step keeps the archive honest about when memory actually
arrived.

**Trade-offs accepted.** The month-to-month rhythm is no longer visible in the
shape (the tooltips keep it); a dormant year is a long flat line; the card
relies on the direct total label because it has no y-axis.

**Implements.** `app/module/mad/static/js/{charts,dashboard}.js`,
`app/module/mad/static/css/views.css`, `spec/mad/README.md`, `design.md` §5.

### 2026 — MAD: the year plot, not the coverage band

**Question.** The rebuilt dashboard carried two small additions that each asked
a question nobody had asked at that altitude: a coverage band (tags,
annotations, relationships, deadlines as `n / 30`) and a monthly histogram
tucked inside Recent records. The band restated completeness the records table
already exposes per record; the histogram hid the year's shape inside another
card. What belongs on the dashboard's second band?

**Decision.**

1. **The coverage band is deleted.** Its fields stay in the data and in the
   summary's period statline, where they belong to a period; the dashboard no
   longer grades the archive. `Store.getStats` drops the counts only the band
   used (`withTags`, `withAnnotations`, `withDeadlines`, `annotations`).
2. **Captured per month is its own card.** The current calendar year — Jan to
   Dec, not a rolling window — with one point per month, drawn as a line over a
   filled area. Dormancy is a flat tail, not missing months; the last month with
   captures carries the single gold point and the card note carries the total
   and the last capture.
3. **The grid stacks instead of spanning.** Two columns of flex stacks: the
   main column holds Recent records over Captured per month, the side column
   holds the three compositions. The capture card stretches to end on the same
   baseline as By domain, so the page closes level.
4. **The histogram machinery follows.** `MAD.Charts.spark` and the
   in-card activity styles are removed; `plot()` replaces them and joins the
   redraw registry.

**Rationale.** A dashboard should describe the archive, not grade it: the band
was a rubric without a target, while the year plot answers a question the
archive can actually answer — when was memory captured, and when did it stop.
Giving the plot a card and the leftover height lets the year read at a glance
and removes the void the old left column left under Recent records.

**Trade-offs accepted.** The dashboard loses its one-line summary of annotation
and deadline coverage; both remain visible in the summary's period statline and
in each record. The year plot fills its card, so a dormant year is a mostly
empty area — honest, but less decorative than bars. At ≤1100px the capture card
returns to its natural height.

**Implements.** `app/module/mad/static/js/{dashboard,charts,store}.js`,
`app/module/mad/static/css/views.css`, `spec/mad/README.md`, `design.md` §5.

### 2026 — MAD: the summary is a period page, not a card

**Question.** Record Summary shipped as one card containing four centered
tiles, four pill clouds and a dot feed. Every period looked alike; the All-time
tile compared unlike quantities; the daily view — the common case — repeated
“No data in range.” five times; and the digest led nowhere. What should a
reading of one period be?

**Decision.**

1. **One instrument, not two strips.** `‹ June 2026 ›` steps by the active
   period; a Daily/Weekly/Monthly/Annual segmented control sets the period; a
   date input jumps to an arbitrary day. The label is the period, the kind sits
   under it, and “Digest” appears once — the body repeats neither the title nor
   the record count the statline already carries.
2. **A ruled statline, not tiles.** Records · Types · Domains · Links, each with
   the change against the previous period (`+3 vs May`). The All-time cell is
   gone: it is not a property of the period. The archive total stays in the
   header. No boxes, no centering.
3. **Composition in the chart grammar.** Top types, domains and tags as the
   dashboard's ranked bars (top 5; the note says `top 5 of n` when the list is
   longer). Four undifferentiated pill clouds become three measured panels;
   subjects are dropped rather than shown as a mostly-empty “Top” list.
4. **Highlights as a ledger.** Type · title · date, no internal ID (the records
   table dropped it too), newest first, click opens the record.
5. **The digest has exits.** `View all N records` hands the period to the
   records view as a composing date-range filter with its own chip. An empty
   period states one sentence and one button to the nearest populated month,
   instead of five muted apologies.
6. **Local dates.** The anchor is parsed at local midnight
   (`new Date('YYYY-MM-DD')` is UTC), so “June 20” is June 20 in the reader's
   day, and monthly steps start from day 1 so the 31st cannot skip a month.

**Rationale.** A digest is a reading of one period: its controls, statline and
composition should answer “this period against the last” and then let the
reader walk to the records. Tiles and pills were decoration that made every
period look the same; the range handoff turns the summary from a poster into a
doorway. One empty state is honest; five are noise.

**Trade-offs accepted.** The stepper can walk into the future, where every
digest is empty; disabling it would introduce a control state the rest of the
app does not use. The statline reports raw change, not percentages, because a
period with zero records has no meaningful percentage. Subject composition is
lost until the archive carries subjects consistently.

**Implements.** `app/module/mad/static/js/summary.js`,
`app/module/mad/static/js/record.js`,
`app/module/mad/static/css/views.css`, `spec/mad/README.md`, `design.md` §5.

### 2026 — MAD: purge the workflow fields, stop narrating the read

**Question.** The rebuild removed status, priority and workflow from the
surface but left them in three places the interface still answered to: the seed
fixtures and live CouchDB documents, the server's create defaults and stats
(`by_status`, `by_priority`), and the classification field tables in
`spec/mad/`. The dashboard also advertised its own plumbing — `CouchDB · read at
10:36`, `Offline copy · as of …` — and compressed the archive's metadata into
one sentence ("6 annotations across 5 records · …"). If records are memory, not
work, what should remain? And if CouchDB is the system of record, does the page
need to say so on every read?

**Decision.**

1. **The fields are gone, not hidden.** `status`, `priority` and
   `workflow_state` were removed from `data/records.json`, from the POST
   defaults, from the `status` query filter and from the dashboard stats payload,
   and from the field tables in `spec/mad/spec.md` / `spec/mad/README.md`.
   Because CouchDB merges on `PUT`, deleting a key requires rewriting the
   document: `app/module/mad/bin/purge_operational_fields.py` reads the `mad`
   database, pops the three keys, re-puts each document, and is idempotent.
   Owner and project stay: they name an attribution, not a lifecycle.
2. **The store stops narrating.** `load()` still reads `/api/records` first and
   keeps the cache as a read-only fallback, but the sync state, listeners,
   `loadedAt` and the freshness line are deleted. A failed write is reported
   where it matters — in the toast — and nothing else claims the database is
   healthy.
3. **“As recorded” is a compact band.** Directly under the ledger, four
   coverage bars — tags, annotations, relationships, deadlines — state `n / 30`
   of the archive and carry the exact count in their title. Counts the ledger
   already reports (relationships) are not repeated. Metadata is described by
   what it covers, not summarised in prose.
4. **Dead chart machinery follows.** The donut and its status-coloured legend —
   the last status ring in the codebase — are deleted, along with their CSS;
   `charts.js` keeps ranked bars and the 12-month sparkline.

5. **Main is memory; Representation is the instruments.** Main is Dashboard,
   All Records and Record Summary; Representation is Record Study, Activity
   Heatmap and Relationship Graph. The heatmap and the graph render the
   archive, they do not add to it, so they sit with the other representations
   rather than beside the records.

**Rationale.** A field the server still defaults and the database still stores
is not removed, only unsaid; the next read would resurrect it. Rewriting the
documents makes the system of record match the interface, and the seed change
keeps a fresh database identical to the migrated one. The freshness line was
the opposite failure: it reported the mechanism instead of the memory, on every
visit, to explain a behaviour the reader cannot act on. The coverage band
gives the metadata the same ruled, measured treatment as the ledger without
costing a card, so it reads as part of the dashboard rather than a footnote.

**Trade-offs accepted.** The migration is destructive by design: once purged,
the lifecycle values are not recoverable from CouchDB (the committed seed no
longer carries them either). The interface loses its at-a-glance claim that the
data is live; a stale view is only discoverable by reloading or by a failed
write. The coverage bars count records, not completeness of each record, and
they are descriptive — nothing is flagged for being low.

**Implements.** `app/module/mad/bin/purge_operational_fields.py`,
`app/module/mad/server.py`, `app/module/mad/data/records.json`,
`app/module/mad/static/js/{store,dashboard,charts,command-palette}.js`,
`app/module/mad/static/index.html`, `app/module/mad/static/css/views.css`,
`spec/mad/spec.md`, `spec/mad/README.md`, `design.md` §5.

### 2026 — MAD: describe the archive, don't invent its obligations

**Question.** The MAD surface had drifted into two fictions. First, it reported
work the system cannot know: “overdue”, “due soon”, “needs attention” turned
`deadline` and `verification_status` — metadata fields with no transition model —
into obligations. Second, it did not read its own system of record: `store.js`
preferred `localStorage` and called `/api/records` only when the cache was empty,
so the dashboard showed whatever this browser last saw rather than the CouchDB
record set. Around those, the IA had accumulated views that repeated the archive
(Working Memory, Timeline, Calendar, Suggestions, Export/Import, a By Type
sidebar) and copy that described the product as a mock. What should the surface
be?

**Decision.**

1. **CouchDB is the system of record.** `load()` reads `/mad/api/records` first;
   the browser cache is a read-only fallback consulted only when the API is
   unreachable. Writes are awaited (`add`/`update`/`remove`/`addAnnotation`)
   before the local copy is committed, `DELETE /api/records/<id>` was added
   server-side, and the legacy `pbs_records` cache adoption was dropped. The
   freshness line reports `CouchDB · read at HH:MM` or `Offline copy · as of HH:MM`
   from the store's real source.
2. **Memory, not workflow.** `status`, `priority` and `workflow_state` are
   carried fields, not states the interface arbitrates: they are gone from the
   table, the filters, the ledger, the editor, the detail bar and the summary,
   and remain only as stored data (server defaults apply on create). The
   dashboard reports the archive's own axes — a ruled ledger of
   `Records · Types · Domains · Linked`, an “As recorded” line (annotations,
   deadlines, relationships in one neutral voice), and composition charts by
   state class, type and domain. The Types and Domains KPIs order the table by
   that axis; Linked opens the linked facet. Nothing is red, nothing is ranked
   by urgency.
3. **The archive's own instruments.** Navigation is Dashboard, All Records,
   Activity Heatmap, Relationship Graph, with Representation (Record Study,
   Record Summary) below. Working Memory, Timeline, Calendar, Suggestions and
   Export/Import are deleted, with their CSS, palette commands and the review
   modal; type filtering moved into the records toolbar, so the By Type sidebar
   is gone. Export survives as a command-palette action over `/mad/api/export`.
4. **Records is an editorial table.** Rows of title and clipped detail,
   `Type · Record · Domain · Notes · Links · Recorded`; sortable headers;
   search plus type and domain selects that compose, with a facet chip and a
   clear action. Recorded — not “updated” — is the default sort: continuity runs
   from the moment of capture. Rows are anchors (`#record=<id>`) with a
   row-click fallback; the internal ID left the row and stays in the detail.
   Domain and the annotation/link counts are the first columns to go at 1280px;
   the date and the record itself never degrade.
5. **Only what the data supports.** Record Study drops Topic Landscape
   “evolution” and the Record Embedding Graph — a seeded `sin/cos` scatter is not
   an embedding, and a dashed “growth trajectory” is not recorded — and keeps
   Time Reference, Time Line, Activity Heat Map and Recurrence, with copy that
   describes the aggregation. Record Summary keeps its real client-side
   aggregates but loses the “Rollups · Mock” badge and disclaimer.
6. **No prototype vocabulary.** `data/mock_records.json` became
   `data/records.json`; “mock”, “mocked” and “rollup” are gone from the surface
   and from `server.py`'s docstring.
7. **Charts keep the §7 grammar** established in the previous pass: measured
   label gutter, no folded “Other” bar, `role="img"` labels, and colour bound
   through `data-*` CSS hooks. The study panels now use the same token ramp
   instead of per-category hex.

**Rationale.** A memory aid can report what was recorded; it cannot infer what
is owed. Status and priority were the last of the workflow vocabulary — fields
the archive stores, not states it adjudicates — so they left the surface
entirely, and the table's axes became kind, domain, time and connection. Making
the store server-first makes the number on the page the number in CouchDB, and
cutting the invented views removes surfaces that restated the archive with less
fidelity than the table. The two fabricated study panels could not be repaired
by relabelling — the geometry itself was invented — so they were deleted rather
than dressed as data.

**Trade-offs accepted.** The dashboard no longer tells you what to do next; that
was never information the system held, and “what is open” belongs to a task
system, not to a memory aid. The records table gives up the record card's
preview space for comparability and time-ordering. Removing Export/Import
views leaves the JSON download reachable only through Ctrl-K (the API route
remains). Record Summary opens on the last active month rather than today, so an
archive with dormant months lands on a populated digest; the anchor date is
visible and editable. The study panels use four neutral steps, so distinguishing
horizons relies on lightness rather than hue.

**Implements.** `app/module/mad/server.py`,
`app/module/mad/static/js/{store,dashboard,record,app,study,summary,search,command-palette,heatmap,graph}.js`,
`app/module/mad/static/index.html`, `app/module/mad/static/css/views.css`,
`app/module/mad/data/records.json`, `spec/mad/README.md`, `design.md` §5.

### 2026 — GSS: several scratchpads and a real editor

**Question.** GSS shipped as one singleton page behind a bare textarea. A
scratchpad should be zero-friction, but one page cannot hold two contexts, keep
an old draft, or share a page without sharing everything — and the editor had
no formatting, no split view, and no document list.

**Decision.**

1. **A small document list.** Scratchpads become documents (`PAD-*`) with a
   title and last-updated ordering; the sidebar lists them, New creates one,
   Delete removes it (the last page is recreated empty). The first page keeps
   `PAD-SCRATCHPAD`; the legacy singleton is migrated in place with its body
   and share tokens.
2. **Flat and short.** No folders, tags, or hierarchy — recency only. Titles
   derive from the first `#` heading until renamed. GSS stays a desk, not a
   knowledge base; the archive/library question is deferred until a real need
   appears.
3. **Per-page sharing.** Share links move under `/api/pads/<id>/share[s]`, so a
   link exposes one page; the public surface stays token-scoped at
   `/api/shared/<token>` and `/share/<token>`. Legacy `/api/scratch*` routes
   remain as aliases.
4. **A working editor.** Write / Split / Preview, a formatting toolbar,
   keyboard shortcuts (`⌘B`, `⌘I`, `⌘S`, `⌘⌥N`), autosave status, metrics
   (words, characters, lines, reading time), Markdown export, focus mode, and
   a details rail modelled on the reference mockup — restyled with the shared
   Autoregia tokens, fonts and shell (no CDN fonts, no localStorage; CouchDB
   stays the store).

**Rationale.** The failure of the first GSS was not the singleton per se: it
was that the only surface was a plain textarea and the only unit was "the
whole desk". A flat list plus a per-page share scope fixes the two real
defects (contexts and sharing) without introducing filing. The editor upgrade
removes the friction that made the surface feel like a debug text box.

**Trade-offs accepted.** A list reintroduces a small "which page?" decision;
titles can drift until renamed; no archive/history beyond deleting a page;
deleting is permanent.

**Implements.** [`app/module/ate/tool/gss/`](app/module/ate/tool/gss/),
[`spec/gss/README.md`](spec/gss/README.md),
[`app/module/ate/server.py`](app/module/ate/server.py).

### 2026 — Extract the scratchpad out of AOOS into the General Scratchpad System

**Question.** The AOOS prototype carried a scratchpad (Component [S]) — one
persistent markdown + LaTeX page with share links — inside the operations
system. AOOS is the action layer: a hierarchy, a calendar, and actuals. Should
a working page live there?

**Decision.**

1. **Extract, do not copy.** Component [S] leaves AOOS entirely — routes,
   view, nav, help, command palette, dashboard stat, store accessors, export,
   seed, CSS, `share.html`, and the `[S]` spec section. AOOS points at the new
   home once, then keeps only action.
2. **It is toolbox furniture.** The scratchpad becomes the **General
   Scratchpad System (GSS)** at `/ate/tool/gss/`, registered in ATE's `TOOLS`
   registry. It owns a `gss` DB and the singleton `GSS-SCRATCHPAD`, seeded from
   `data/scratch.json` (the old seed content, unchanged).
3. **Singleton by design.** One document, not a collection. Records live in
   MAD, knowledge in PKS, action in AOOS; GSS holds the page on the desk.
4. **Share the renderer, move the math.** Markdown comes from `/ui/js/md.js`;
   KaTeX moves from `aoos/static/katex/` to `/ui/vendor/katex/` so any surface
   can typeset math without a per-tool copy.
5. **Specs follow.** New `spec/gss/README.md`; `spec/aoos/spec.md` and
   `schema.json` drop the `[S]` model, with a one-line moved-notice.

**Rationale.** A scratch surface is a general tool, not operations logic. In
the VSM mapping AOOS is System 1 (Operations); leaving a free-form page inside
it blurred what AOOS owns and made the toolbox's simplest object reachable only
through the heaviest one. Extraction also unblocks multi-document scratchpads
later without touching AOOS.

**Trade-offs accepted.** One more mounted tool and one more test suite; an
orphan `SCR-SCRATCHPAD` doc remains in the old `aoos` DB (harmless, identical to
the committed seed); the scratchpad now costs a navigation step from AOOS.

**Implements.** [`app/module/ate/tool/gss/`](app/module/ate/tool/gss/),
[`spec/gss/README.md`](spec/gss/README.md),
[`app/module/ate/server.py`](app/module/ate/server.py),
[`app/module/aoos/`](app/module/aoos/),
[`spec/aoos/spec.md`](spec/aoos/spec.md).

### 2026 — UI standard v2, Phase 1: one shell, shared components, delta-only tool css

**Question.** Twelve tools each shipped their own `layout.css`, `components.css`
and `views.css`; most differed only by the icon element name, and four were
byte-identical. How do we make “one shell” true without a risky visual rewrite?

**Decision.**

1. **One app shell.** `/ui/css/layout.css` carries the header, brand,
   monogram, unified search/actions, sidebar, labels, colophon, main,
   content header, filter bar, footer, grid utilities and the icon-element
   rules for all twelve tools.
2. **One component library.** `/ui/css/components.css` carries buttons,
   cards, badges, seals, forms, modals, stat cards, empty states and toasts;
   its icon selectors are grouped across every tool's icon class.
3. **One generic view layer.** `/ui/css/views.css` carries the shared
   dashboard primitives; WOS, CTES, GCAL and SARL — previously four
   byte-identical copies — now link it and keep no shell css at all.
4. **Deltas only.** PKTS keeps its tab bar, GIS its search glyph, AIAS its
   dialect shell, AOOS its two-row header and help modal; the other tools
   keep only their own `views.css` + accent css. MAD, LOOP, ACSMS and SOPCS
   need no layout/file at all.
5. **Cleanup.** Removed 12 forked layout/component files and 4 duplicate
   view files; removed the dead per-tool `fonts.css`/`base.css` links from
   PKTS and GIS.
6. **Interaction glue stays per tool.** `shell.js` is not needed: routers,
   palettes and header bindings remain owned by each tool's `app.js`.

**Rationale.** The visual language was already shared; the implementation was
not. A canonical shell plus explicit deltas makes the standard enforceable and
leaves no byte-identical copies to drift.

**Trade-offs accepted.** Tools with a bespoke header (AOOS) or nav (PKTS) now
carry a small, named delta instead of a full fork. Shared search geometry
changes AIAS's pill field and MAD/PKTS/LOOP/GIS inputs slightly. Tests and the
headless audit confirm no overflow or JS regressions.

**Implements.** `app/support/ui/css/{layout,components,views}.css`,
`app/module/*/static/index.html` (link order), `app/module/{pkts,gis,aias,aoos}/static/css/*` deltas,
`app/module/pwts/static/css/pwts.css`, `design.md`, `spec/ui.spec`.

### 2026 — UI standard v2, Phase 2: the editorial pivot (KPI ledger, quiet nav, chart grammar)

**Question.** Phase 0 made the system correct and accessible, but dashboards still
read as generic card grids and the toolbox index as a wall of equal boxes. How do
we move the visual register toward the “editorial instrument” without another
full rewrite?

**Decision.**

1. **KPI ledger.** `.ov-kpis`, `.dashboard-stats` and `.stat-row` become one
   ruled row: transparent cells separated by hairlines, values at the display
   scale, no per-metric border, shadow or gold stripe. Applies to MAD, WOS,
   CTES, GCAL, SARL, SOPCS and the WOS views at once.
2. **Quiet navigation.** Sidebar active state drops the pink fill: surface
   background, 2px gold rule, oxford text; hover uses the warm inset surface.
3. **Empty-state voice.** Empty panels center a Spectral italic line and no
   longer reserve a chart's height (`:has(.empty-state)`), so “nothing yet”
   reads as a deliberate state instead of a broken panel.
4. **Chart grammar.** `AUTOREGIA.CHART.category()` becomes a muted
   ink/ochre/identity ramp — status hues are no longer categories. MAD bars
   drop to 12px with 12px gaps and the same muted palette.
5. **Toolbox index.** `/ate/` stops being a card grid: a ruled index with the
   id and VSM role on the left, name and summary in the middle, and the open
   affordance on the right; one column on mobile.
6. **Layer.** The refinements live in `/ui/css/shell.css`, loaded last on every
   application surface, so they win over the forked per-tool copies while
   Phase 1 folds those copies into the shared shell.

**Rationale.** The editorial register lives in rules, spacing and type — not
in more boxes. A single ruled KPI row and a quieter nav do more for the
perceived sophistication than any new component.

**Trade-offs accepted.** Dashboards lose the per-card “instrument tile”
look; stat cells are narrower at 900–1100px and fold to two columns below
900px. Chart categories are less immediately distinct — the price of not
borrowing semantic status colours.

**Implements.** `app/support/ui/css/shell.css`, `app/support/ui/js/ui.js`,
`app/module/mad/static/js/charts.js`, `app/module/ate/static/index.html`,
all app-shell index pages (shell.css link), `design.md`, `spec/ui.spec`.

### 2026 — UI standard v2, Phase 0: correctness, AA contrast, one footer, responsive shell

**Question.** The UI has a strong editorial identity but no enforceable system:
every tool re-implements the shell, micro-text sits below the WCAG floor, several
dashboards overflow or render broken defaults, and standalone plates use three
different footer patterns. What is the smallest pass that makes the interface
trustworthy and coherent without waiting for the full redesign?

**Decision.**

1. **Rewrite the standard, converge in phases.** `spec/ui.spec` §5.2 now names
   one shared shell (`/ui/css/shell.css` + `/ui/js/shell.js`) and a responsive
   contract; §4.2 sets a type floor; §7.11 defines the KPI ledger, empty-state
   kit, editorial table, plate footer and chart grammar; §10.1 records the
   audited contrast pairs. `design.md` §5 tracks the forked shells as debt.
2. **Phase 0 fixes defects, not aesthetics:** LOOP defaults to `gap` (was
   “Unknown view”), CES uses mount-relative API paths, MAD grid items get
   `min-width:0` and its chart a label gutter, GIS tables scroll instead of
   clipping, ATE cards wrap long role labels and its nav lists all tools.
3. **One responsive layer.** `/ui/css/responsive.css` loads last everywhere:
   below 980px the sidebar becomes a horizontal nav strip and the shell
   collapses to one column; below 700px plate navs wrap and the header search
   takes its own row.
4. **AA text and one footer.** `--color-text-faint` resolves to `--ink-4`,
   gold text uses `--gold-ink`, warning text `--color-warning-ink`; every
   document plate uses `.plate-footer` on the navbar rails.
5. **Guardrails.** `make audit-ui` drives headless Chromium over every surface
   at 1440/1280/1024/390, asserting no horizontal overflow, no console errors,
   and linting contrast, raw hex/px type, and duplicate shell files.

**Rationale.** The identity is already good; the sophistication gap is
structural. Fixing correctness, contrast and chrome first gives every later
redesign a stable, measurable base.

**Trade-offs accepted.** Visual weight of muted metadata increases slightly
(faint → ink-4). `spec/ui.spec` now describes a shell the tools do not yet
share — tracked as Phase 1 debt rather than silently left inconsistent.
**Implements.** `spec/ui.spec`, `design.md`, `app/support/ui/css/{tokens,standalone,responsive}.css`,
`app/module/loop/static/js/app.js`, `app/module/ate/tool/ces/static/js/exec.js`,
`app/module/mad/static/{css/views.css,js/charts.js}`, `app/module/gis/static/css/views.css`,
`app/module/ate/static/index.html`, `app/support/tools/ui_audit.py`, root and module plates.

### 2026 — Naturgnosis Index: a frozen space of spaces in PKS

**Question.** Naturgnosis already has a universal viewer over its five graph
spaces, but it is read-only and the project is about to freeze while its notes
move to Epistecnica. How should PKS carry the corpus forward as an editable
index without re-authoring 16,165 nodes or resurrecting stale data?

**Decision.**

1. **Promote PKS to a real sub-system** (`module/pks/server.py` in
   `SUBSYSTEMS`) instead of root plate routes; the landing plate, the Lebrija
   trainer, and the new viewer all live under one mount.
2. **Snapshot, don't proxy**: copy Naturgnosis's committed
   `universal-graph.json` + `universal-layout.json` into
   `app/module/pks/data/` with a provenance block (source commit, generated
   date, five spaces). The builder validates per-space counts, uid uniqueness,
   layout coverage, and edge targets, and refuses to write an incomplete
   snapshot. The live CouchDB is never used — it carries stale docs
   (import duplicates, the dropped Bottema monograph, legal/rights artifacts
   moved back to Social).
3. **One universal space, space-preserving nodes**: the viewer aggregates
   Social, Research, Technique, Epistemic, and Nature; every node keeps its
   `source` as badge, colour, filter, and `space:id` identity.
4. **Editable node overlay, frozen snapshot**: CouchDB `pks` docs store local
   nodes (`origin: local`), base-node overrides (`origin: override`), and
   deletion tombstones. The detail panel is a state machine — `VIEW` with
   Edit/Delete after the content, `EDIT` with Save/Cancel, `ADD` from the
   always-active `+ Node` canvas control. Local/edited nodes get gold rings and
   the overlay exports as JSON/Markdown for the Epistecnica hand-off.
5. **Design-system conformance**: the deck.gl renderer is vendored but its
   chrome is rewritten on the Autoregia token layer, labels/edges recoloured
   for paper, and no CDN fonts are used.

**Rationale.** The snapshot is evidence; the node overlay is judgement.
Freezing the base corpus and letting only additions, edits, and deletions
mutate keeps the index trustworthy while giving the migration a living layer.
Building 16k nodes once and never again is cheaper and safer than a runtime
dependency on a project that is being retired.

**Trade-offs accepted.** The viewer is a copy of Naturgnosis's renderer, not a
shared library; the snapshot must be regenerated manually until the freeze; only
the five graph spaces are indexed (nation, note, glossaria, and QA are linked,
not imported); node editing has no auth beyond the single-user deployment.

**Implements.** [PKS server](app/module/pks/server.py),
[Naturgnosis Index](app/module/pks/static/naturgnosis/index.html),
[snapshot builder](app/module/pks/bin/snapshot_naturgnosis.py),
[snapshot data](app/module/pks/data/naturgnosis-index.json),
[sub-system registry](app/app.py), [spec](spec/pks/README.md),
[tests](app/module/pks/test_pks.py).

### 2026 — Lebrija vendored into PKS and migrated onto the design system

**Question.** The standalone Lebrija app (Spanish norma-culta grammar: 22 temas,
240+ ejercicios) belongs in Autoregia as PKS's first learning surface, but it
ships its own theme (own tokens, auto dark mode, absolute `/api/corregir`,
no context chrome). How to host it under `/pks/` conformant without forking
its session engine?

**Decision.**

1. **Vendor, don't fork**: `app/module/pks/learn/lebrija/` holds upstream's
   `index.html`, `css/`, `js/` verbatim-structure; excluded `server.py`,
   `.env` (live secret — never copied), `.env.example`, `__pycache__`,
   `prueba-e2e.html`, and the unreferenced 1.7 MB `gramatica.png`.
2. **Plate-style serving**: `app/app.py` gains `/pks/learn/` +
   `/pks/learn/<path:name>` routes (dotfile-safe, `ags/policies` precedent) —
   no `SUBSYSTEMS` change, no `prefix_assets` change (all-relative URLs), and
   a future real PKS mount shadows them cleanly.
3. **Reskin with frozen class names**: `css/styles.css` rewritten onto the
   `/ui/` token layer (typing-camp precedent); every DOM class unchanged so
   the engine, router, and a future ACSMS practice embed keep working.
4. **Dark mode removed** (out of scope per `design.md` §1); §12 chrome added
   (own topnav + colophon footer); minimal §7.6 palette (`Ctrl/⌘+K` over
   22 temas + 5 views); route-focus + labelled inputs (§10); corrector
   retargeted to relative `api/corregir` with honest not-connected copy.
5. **Scratchpad recorded as §11.4 deviation** (meaningless for a grammar
   trainer); corrector LLM backend and the ACSMS practice duplication
   (`training-session-complete`, `SKILL-spanish-grammar`) are follow-ups —
   same-origin `localStorage` means progress carries over for free.

**Rationale.** PKS is the knowledge substrate: learn surfaces live there,
practice evidence is tracked in ACSMS. Single copy + cross-embed beats
duplication; token-layer migration (not markup rewrite) bounds the blast
radius to styling while the didactics stay byte-identical.

**Trade-offs accepted.** No dark mode (users with `prefers-color-scheme:
dark` get parchment); no corrector until the backend lands; palette is
search-only (no actions); `learn/` has no index page of its own.

**Implements.** [PKS plate](app/module/pks/static/index.html),
[app.py learn routes](app/app.py),
[Lebrija](app/module/pks/learn/lebrija/index.html),
[design.md conformance](design.md).

**Question.** The GCAL design (registry, lifecycle, gateway, dormant OAuth2)
was complete but unimplemented. How should wave 1 land so the manager's
generic machinery is proven before any OAuth complexity — and what proves
the dispatch design is at the right level?

**Decision.**

1. **Manager shell + handler dispatch, not abstraction**: `base.py` holds
   the handler contract (`setup/credentials schemas, connect, test,
   execute, disconnect, refresh, classify, reconnect_hint`), auth helpers,
   the bounded HTTP gateway, and shape-aware credential masking;
   `connectors/` holds six handlers (http, rss, github, couchdb, files,
   smtp) discovered by package scan. The server resolves `connector_id →
   handler` and owns lifecycle state, health, and the log.
2. **Use drives health**: executions stamp `last_used_at`; the *handler*
   classifies outcomes (Github's quota-exhausted 403 is retryable, a 401 is
   auth failure); consecutive failures trip `error`; non-`connected` runs
   answer 409 with the handler's reconnect hint.
3. **Hermetic tests**: injectable transports per handler (`transport=`,
   `smtp_factory=`, `tmp_path`) plus a fixture RSS/Atom corpus — 34 tests,
   zero network. The server suite patches one seam
   (`base.default_transport`) for full-stack gateway coverage.
4. **Disconnect is an operation**: revoke best-effort, void the vault, keep
   settings + history; delete stays the hard remove.

**Rationale.** Six live connectors with zero new secrets prove the
machinery (including per-system specifics: Notion-style pickers are schema
fields, SMTP's TLS coupling is setup validation, GitHub's keyless reads are
a scheme choice) before the OAuth broker arrives in wave 2.

**Trade-offs accepted.** `bad_params` from handlers answers 400 while
unknown actions do too — consistent, but the 400/409/501/502 spread is now
a small contract callers must read; the runner reads error bodies as JSON
to preserve reconnect hints. localStorage has no role (all state is
server-side, unlike MAD's offline cache).

**Implements.** `app/module/ate/tool/gcal/` (`base.py`, `connectors/`,
`server.py`, shell `static/`, `test_gcal.py` in `make test`);
[spec/gcal/spec.md](spec/gcal/spec.md) (lifecycle, handler contract, error
taxonomy, type catalog, 10-connector table).

### 2026 — SARL: the detail as a review pipeline

**Question.** The task detail presented the process as one scrolling card —
document, findings, and actions stacked in sequence. The reference practice
(a copy editor's pass) reads better as a pipeline: stages across the top,
the document at the center, resolutions on a rail. How far can that shape be
adopted without inventing new backend states?

**Decision.**

1. **The stage tracker is a projection, not a state machine**: Intake →
   Criteria → Review → Findings → Resolution → Verify → Complete, computed
   from the existing lifecycle (`created`/`reviewed`/`applied`) plus
   disposition counts. The contextual actions live in the tracker: Run
   review, Complete review (Apply), Discard.
2. **Three panes**: the task record + declared criteria on the left; the
   document in the center with a **Read | Annotated** toggle (Read = the
   rendered markdown; Annotated = the exact-span view with numbered,
   severity-colored highlights — the span engine annotates raw offsets, so
   marks live on the faithful view, never on the renderer's rewritten DOM);
   the **resolution rail** on the right with severity/dimension filters and
   **Apply / Ignore** per finding (the accepted/rejected dispositions,
   renamed at the UI). Card ⇄ highlight selection is two-way; a pager steps
   through the filtered findings.
3. **Anchors**: every finding carries `line` and `paragraph` (computed on
   the raw markdown at review time) so cards cite "L3 · ¶2" like a copy
   editor's margin.

**Rationale.** The pipeline shape separates *reading* (document), *judging*
(resolution rail), and *bookkeeping* (stages, criteria) — the three things a
reviewer does — without changing what the engine records.

**Trade-offs accepted.** Marks do not sit on the rendered text (offset
alignment across a markdown renderer is fragile); the tracker adds seven
labels over three real states; Comments/Notes and multi-user affordances
from the reference are out of scope (no backend).

**Implements.** `app/module/ate/tool/sarl/static/js/review.js` (pipeline),
`static/css/sarl.css`, `server.py` `_annotate_anchors`;
[spec/sarl/spec.md](spec/sarl/spec.md) plate section.

### 2026 — SARL: the task is the workflow, not the pass

**Question.** The first SARL build fused task definition and review into one
synchronous step — a "task" was born already reviewed — and sat task creation
in its own sidebar view. What, then, is a task, and where does defining one
belong?

**Decision.**

1. **A task is the workflow of a linguistic review of one document under a
   set of criteria** (dimensions + attached glossaries). The lifecycle is
   explicit: `created → reviewed → applied | discarded`. Defining a task
   journals it in `created` with no findings; **the review is an explicit
   workflow step** (`POST /api/tasks/<id>/review`) that runs the packs and
   raises the findings; dispositions and apply remain `reviewed`-only;
   `discard` may abandon a task before review.
2. **The document is markdown.** The engine protects the document's
   non-prose regions — fenced and indented code blocks, inline code spans,
   link/autolink URLs — so code and markup are never "corrected"; one
   post-filter in `run_review` covers every rule and the external engine
   alike.
3. **The task set is searchable**: free text matches title, content, and the
   rule ids fired in the review; state and language filters unchanged.
4. **No creation view in the aside**: defining a task lives inside the Tasks
   view (a New Task button opening the definition modal, in the standard
   editor pattern); tasks now carry an optional document `title`.

**Rationale.** A review is a process with stages, not an event: fixing the
document and the criteria first makes the review a step of a declared
workflow (whose evidence is then attributable to a criteria set), and keeps
the sidebar for the set of tasks rather than the act of creating one.
Markdown protection removes the false-positive tax on exactly the texts the
agent produces most.

**Trade-offs accepted.** Two calls instead of one to reach findings (the
price of an honest workflow); criteria are fixed at definition (changing
them means a new task); markdown region detection is heuristic — exotic
nesting could under-protect or over-protect.

**Implements.** `app/module/ate/tool/sarl/` (`packs/base.py`
`protected_spans`, `server.py` review endpoint + `created` state, `static/`
Tasks-view creation and workflow strip); [spec/sarl/spec.md](spec/sarl/spec.md)
updated to the workflow model.

### 2026 — SARL v1: the copy editor's pass, reviews as text edition tasks

**Question.** SARL was designed but unimplemented — a design plate reserving
`/ate/tool/sarl/`. How should the review pass be modeled and built so the
engine stays deterministic and the discipline stays explicit: what is the unit
of work, where do the stylistic word lists live, and how does a pass become
evidence rather than an overwrite?

**Decision.**

1. **Reviews become text edition tasks with an explicit lifecycle** —
   `submitted → reviewed → applied | discarded` — journaled like CTES runs.
   Submission and review are one synchronous step (the live path is
   deterministic and instant); dispositions are only open while `reviewed`;
   `apply` and `discard` are terminal. The API surface renames the spec's
   original `/api/reviews` to `/api/tasks` accordingly.
2. **The engine reads its authorities from the store, not from code.** The
   phrase catalog (editable `phrase_collection` docs) feeds the estilística
   muletilla rule; glossaries (preferred / forbidden / aliases) feed the
   terminológica dimension. Edits apply on the very next task.
3. **Deterministic first, external engine dormant.** All five live packs are
   pure Python — regex, token matchers, word lists. The LanguageTool adapter
   ships flow-complete but wakes only when `languagetool_url` is set in
   settings; its findings carry `engine: languagetool`, never blended
   silently. An external-engine failure is recorded as a finding, not hidden.
4. **Apply is composition, not mutation.** The submitted text is immutable;
   accepted suggestions compose the corrected text right-to-left over
   disjoint spans (overlapping accepts are refused 409 at disposition time),
   beside a change log (span, rule, before → after).
5. **The shell is the CTES copy of the house grammar** — header search,
   sidebar router, command palette, audit, settings, self monitoring — with
   views for the journal, the submission, the two authorities (glossaries,
   phrase catalog), and the dashboard projecting dispositions as the feedback
   surface.

**Rationale.** A review is only trustworthy if it is repeatable (determinism),
reversible (non-destructive Apply), and improvable from evidence (dispositions
as policy feedback). Modeling passes as tasks reuses the journal discipline
the toolbox already has; making the word lists first-class authorities turns
style from hidden code into editable policy — at personal scale the catalog is
small, so live consultation costs nothing.

**Trade-offs accepted.** The rename breaks the original spec's API paths
(kept in one place — the spec); deterministic matchers cannot catch subtle
grammar (the dormant adapter is the designed escape hatch, at the cost of a
network dependency when woken); muletilla findings suggest deletion, which is
advice rather than nuance; the capitalization rule suppresses any short
abbreviation-like word before a period, accepting rare false negatives.

**Implements.** `app/module/ate/tool/sarl/` (engine `packs/`, `server.py`,
shell `static/`, `data/seed.json`, `test_sarl.py` in `make test`);
[spec/sarl/spec.md](spec/sarl/spec.md) updated to the task model and live
status.

### 2026 — SOPCS topic graph: the catalog clustered by meaning, batch-computed

**Question.** The dashboard showed the catalog's *shape* (counts, activity,
staleness) but not its *structure* — which procedures talk about the same
things, and how the topics group. WOS already solves semantic grouping for
observations; what is the honest version of that for a small, slowly
changing catalog whose embeddings may not even exist yet?

**Decision.**

1. **Cluster the stored, not the source.** `sopcs/clustering.py` mirrors
   the WOS machinery (spherical k-means, deterministic PCA, lexical
   TF-IDF fallback) but takes its primary vectors from the *stored
   embedding side-docs* — no model call at cluster time; the map can
   never disagree with what reindex actually produced.
2. **Batch, never on read.** `POST /api/clusters` computes and stores one
   `CLUSTERS-current` document; `GET` returns it; `/api/reindex` refreshes
   it so the map never lags its vectors. k = `max(2, min(8, √(n/2)))`;
   labels are the top non-ubiquitous tokens of each cluster's documents;
   edges are per-node top-2 k-NN cosine links (≥ 0.2).
3. **The dashboard graph is a true map, not an animation**: ECharts
   `layout: 'none'` on PCA coordinates (vendored `echarts.min.js`, the
   sanctioned data-rich-surface library), nodes sized by words, colored
   by cluster, opened in the reader on click. Degrades by cause — not
   computed (with a Compute button), too few SOPs, or no numpy/fastembed
   (with an install hint) — never silently empty.

**Rationale.** Recomputing per dashboard load would make the overview's
latency depend on numpy and matrix math for a catalog that changes a few
times a day; one stored map refreshed alongside reindex keeps reads free
and the semantics consistent. Reusing WOS's algorithms rather than its
module keeps the tools decoupled while the behaviour stays familiar.

**Trade-offs accepted.** The map is stale between computes (bounded: every
reindex and every explicit compute refreshes it); PCA on tiny corpora is
unstable run-to-run by design (deterministic seed, not meaningful
axes); the lexical fallback clusters shallower than embeddings.

**Implements.** [`spec/sopcs/spec.md`](spec/sopcs/spec.md) (§3.8),
[`app/module/ate/tool/sopcs/clustering.py`](app/module/ate/tool/sopcs/clustering.py),
dashboard `drawClusters`, tests in `make test`.

### 2026 — SOPCS history and overview: snapshot versions, forward-only restore, a landing dashboard

**Question.** SOPCS's audit trail recorded that mutations *happened* but
not *what changed* — CouchDB keeps no readable history of superseded
documents, so a botched edit was unrecoverable and a procedure's evolution
was invisible. What is the honest version-history mechanism for a
CouchDB document store, and what does an overview of the catalog owe the
operator at a glance?

**Decision.**

1. **Full-snapshot revision documents, never patches.** Every content
   change (body, title, summary, tags, or status; a no-change save
   snapshots nothing) writes the whole document as `type: "revision"`
   (`rev-<sop_id>-<seq>`, per-SOP monotonic seq, optional note) via a
   design-doc `[sop_id, seq]` view; the SOP doc carries its latest seq.
   Full snapshots over stored diffs: bodies are KB-scale, patch chains
   are fragile, and snapshots make diff/restore/deletion trivial.
   Retention: forever.
2. **Diffs are computed on read** (stdlib `difflib.unified_diff`), always
   older → newer so additions render `+`; a revision's default diff is
   predecessor → itself, rev 1 diffs against empty, `?against=latest`
   compares to the current doc. Diff inputs get a guaranteed trailing
   newline so a final unterminated line cannot fuse a `-` line with the
   following `+`.
3. **Restore is forward-only** — an old snapshot's content becomes a
   *new* revision (audit `sop.restore` with the source seq). History is
   never rewritten; undo is restoring forward.
4. **The reader gains a History panel** (per-tool modal, shared dialog
   contract): revision list left, red/green-tinted unified diff right,
   restore behind a confirm. `PUT` accepts an optional `comment` — the
   API records notes, the editor stays lean.
5. **A dashboard becomes the landing view**, fed by one `GET
   /api/overview` payload: status shape, totals, top tags, recently
   updated, **stale actives (90+ days) as the review queue**, latest
   revisions, a 30-day edit-activity histogram, figures, and retrieval
   health (embeddings indexed vs sops — the visible `/api/reindex` lag).
   Rendered with token-colored CSS bars — no vendor chart library for
   what is, in the end, lists and proportions.

**Rationale.** Notion-style history on CouchDB requires explicit
snapshots — the database's `_rev` bookkeeping is not a history API.
Choosing full snapshots over patches trades storage (trivial at personal
scale, retention forever by the same argument) for immutability of every
operation that matters. Diffs-on-read keep the write path one put. The
forward-only restore rule is what makes offering restore safe at all:
nothing is destroyed, so the confirm dialog is a courtesy, not a
guardrail. The dashboard's stale-active list is deliberately dumb — a
date comparison, not a review workflow — because the first honest version
of "what needs my attention" is a date comparison.

**Trade-offs accepted.** Snapshot-on-save doubles write volume (bodies
are small; CouchDB does far more work per view update than per put).
No word-level highlighting inside changed lines (v2). The stale list has
no snooze/ownership workflow yet. Dashboard bars are static proportions —
no interactive charts, deliberately.

**Implements.** [`spec/sopcs/spec.md`](spec/sopcs/spec.md) (§3.5–3.6),
[`app/module/ate/tool/sopcs/`](app/module/ate/tool/sopcs/) (server
revisions/overview + `history.js`/`dashboard.js`), tests in `make test`.

### 2026 — SOPCS: the procedure catalog, with search that degrades honestly

**Question.** An agent's repeatable work lives in habit and chat history —
unauditable and unretrievable. The toolbox needed a place where the *how*
of recurring work becomes a first-class document: stored, browsable,
full-text and semantically retrievable, lifecycle-tracked, and illustrated.
Where should such a catalog live, how should retrieval work without
shipping a search engine, and where do uploaded figures persist when the
container is recreated on every deploy?

**Decision.**

1. **A new ATE tool, `sopcs`**, in the WOS-style app shell (the CTES copy
   of the house grammar — relative URLs, sidebar router, command palette).
   One CouchDB DB (`sopcs`): `type: "sop"` documents (slug, title,
   summary, tags, `draft → active → deprecated` lifecycle, markdown body)
   plus `embedding`, `image`, and `audit` side docs.
2. **Retrieval in two honest tiers.** Lexical: the WOS token-view pattern
   — a design-doc inverted index queried inside CouchDB by per-token
   prefix ranges, AND-composed by intersecting per-token doc-id sets
   (occurrence counts as score, recency as tiebreak). Semantic: fastembed
   BGE-small embeddings written on save in a background thread plus
   `POST /api/reindex`, cosine over stored vectors — never a requirements
   entry (the WOS clustering convention); absent → `mode=semantic`
   answers 501 with the reason, `mode=auto` falls back to lexical, the
   UI disables the toggle.
3. **Derived reading aids are computed on save** — reading time (200 wpm)
   and the heading outline — so the catalog view is a metadata projection
   and never fetches bodies. The TOC anchor contract is global: one
   counter over ALL ATX headings produces `h-<n>`; the shared renderer
   stamps exactly those ids, so server outline and client anchors cannot
   diverge.
4. **Figures persist in CouchDB, not on disk.** The shared `Store` gained
   a public attachment API (`put_attachment`/`get_attachment`); editor
   uploads (picker, clipboard paste, drag-and-drop) become `type: image`
   docs with the bytes attached, served with immutable cache headers and
   inserted as *relative* markdown (`![alt](api/images/<id>)`) valid
   under any mount. Disk uploads would vanish on every `make deploy-local`
   recreate; CouchDB rides the `couchdb-data` volume.
5. **The markdown renderer joined the shared layer.** AOOS's XSS-safe
   escape-then-render renderer became `AUTOREGIA.Markdown` at
   `/ui/js/md.js` (extended with images, heading anchors, pipe tables,
   an `outline()` helper; URL whitelist for href/src), with AOOS as a
   thin aliasing consumer — two renderers under one contract beat two
   forks.
6. **Seeds normalize themselves**: a public `Store.seed()` seeds
   unconditionally by id (the old emptiness guard counted design docs
   and silently refused to reseed a wiped-but-indexed DB), and the server
   backfills derived fields onto raw fixtures at boot.

**Rationale.** The toolbox slot was the natural home — procedures are
tools for doing, and ATE already owns mounting, registry, and the shell
grammar. Two-tier retrieval keeps v1 honest: lexical search runs inside
CouchDB with zero extra machinery, and semantic search arrives exactly
when fastembed does, never pretending (a 501 with the reason, not silent
wrongness). Attachments over the filesystem was forced by the deployment
shape: the container is recreated on every deploy and only CouchDB has a
volume. Promoting the renderer paid for itself immediately — the TOC
anchor contract needed renderer-side ids anyway.

**Trade-offs accepted.** Semantic search needs an out-of-band
`pip install fastembed` plus a reindex before it works. Catalog listing
filters/sorts in Python over a projected metadata window (personal
scale) — the CouchDB-resident rule is kept where it matters (search).
Deleting a SOP deletes its embedding but keeps its images (they may be
shared, and orphans are visible in self-monitoring). No version history
yet — CouchDB revisions exist but are not surfaced; stale-SOP surfacing
ships in the dashboard on a 90-day window (`STALE_DAYS`).

**Implements.** [`spec/sopcs/spec.md`](spec/sopcs/spec.md),
[`app/module/ate/tool/sopcs/`](app/module/ate/tool/sopcs/) (server, shell,
tests in `make test`), [`app/support/storage/`](app/support/storage/)
(attachment API, public `seed`), [`app/support/ui/js/md.js`](app/support/ui/js/md.js)
(shared renderer; AOOS alias at `app/module/aoos/static/js/md.js`).

### 2026 — The ACSMS training camp: an independent trainer behind a seamless shell

**Question.** The Typing skill needs a real deliberate-practice surface
(a typing trainer with sessions, feedback and key-level assessment), not a
form. Should the trainer be built into the ACSMS shell, and how does a
completed test become a *practice record* the tracking layer can assess?

**Decision.**

1. **The trainer is an independent file** (`training/typing/index.html`),
   embedded by the skill practice view in a borderless iframe — a
   "training shell". The trainer carries the session engine and its own
   local ledger; the shell owns all chrome: the Practice/Feedback tabs
   (driving the frame via `postMessage`) and the back link.
2. **Two views only — Practice and Feedback.** A run leaves a brief
   feedback strip under the passage (until the next test starts); the
   complete assessment (per-second chart, key heatmap, trouble list) and
   the training log — each row opening a session-detail modal — live in
   Feedback. Session controls (kind, length, punctuation, key sounds)
   belong to the practice surface itself and persist in the browser;
   the only shell-side setting is **Auto Log Practice**.
3. **Recording is structured, not just narrated**: `POST /api/practices`
   accepts an optional `data` object (capped at 16 KB) stored verbatim on
   the practice doc. The trainer announces every completed test as
   `{session, data}` — shared structure (ts, duration, mode) plus the
   skill kind's payload (typing: wpm/raw/acc/cons, series, key report) —
   and the shell files it on the skill's log when Auto Log Practice is on.
   Each skill's view owns its payload shape; record-cards in the skill log
   open a session modal rendering that payload.

**Rationale.** An independent file keeps the trainer offline-first,
self-contained and testable outside the app, while the iframe shell keeps
the user inside the app's identity (project tokens only, no trainer
chrome, no CDN fonts). Structured recording is what turns a "very complete
log" into an assessable one: the assessment surface renders from the
record, not from a re-run or from prose notes.

**Trade-offs accepted.** The ledger is per-browser (the structured record
on the skill log is the durable copy); the trainer stays dormant config on
other clients until re-mounted; one old-format code path (fallback modal)
remains for records without `data`; modal renderers are per-skill-kind,
so a new skill kind means a new renderer.

**Implements.** [app/module/acsms/static/training/typing/index.html](app/module/acsms/static/training/typing/index.html),
[app/module/acsms/static/js/skills.js](app/module/acsms/static/js/skills.js),
[app/module/acsms/static/js/practice.js](app/module/acsms/static/js/practice.js),
[app/module/acsms/server.py](app/module/acsms/server.py)

### 2026 — ACSMS catalogs: domains, mastery levels, change logs, and skill paths

**Question.** The first ACSMS build tracked practice against a flat skill
list. How should the catalog grow into a *perfect skill tracking system* —
grouping skills, expressing progress, recording provenance — without
inventing state the practice stream cannot support?

**Decision.**

1. **Domains are a first-class field, tags stay tags.** A single free-form
   `domain` (fallback `General`) groups skills for the catalog's filter
   chips and the rail's per-domain rollup; multi-dimensional `tags` remain
   orthogonal labels.
2. **Progress is a self-assessed `level` 0–5**, edited in the define/edit
   modal and shown as the catalog bar. It is *mastery* ("how capable am
   I"), deliberately separate from the computed `practice_state` ("what
   does recent practice say") — a skill can be level 4 and neglected.
3. **Every skill carries an embedded changelog**: one entry per update with
   field-level from → to diffs; a status change names the entry after the
   lifecycle event (`paused`/`activated`/`retired`). Capped at 100 entries.
   This is provenance for the Review/Cull stages, not an audit fixture.
4. **Skill paths are ordered curricula over existing skills**: a `path`
   stores an ordered `skill_ids` list (validated, deduped, ≤ 20). All path
   progress is derived, never stored: completion = share of members with
   practice; the *current step* is the first member that is never-practiced
   or neglected. Deleting a path never touches skills; deleting a skill
   just removes it from the rendered stepper.

**Rationale.** Derived-only path progress keeps a single source of truth
(the practice stream) — a path cannot claim progress its members' history
does not show, mirroring the evidence-over-exposure rule. Level is the one
field the stream *cannot* derive (practice frequency ≠ mastery), so it is
explicit, bounded (0–5), and self-assessed. The changelog rides on the
skill doc (no second store) because its lifetime is exactly the skill's.

**Trade-offs accepted.** Domains are single-valued (a skill lives in one
domain; tags cover the rest); level drifts without practice (the state
pill exposes exactly that tension); path steps silently skip deleted
skills (displayed sequence stays truthful); changelog diffs rewrite the
whole skill doc on each edit (small documents, acceptable write volume).

**Implements.** `app/module/acsms/` (catalog + right rail + `#skills/<id>`
detail with statistics, practice history, and change log; `#paths` stepper
view), [`spec/acsms/README.md`](spec/acsms/README.md)
(Deliberate/Review stages).

### 2026 — ACSMS practice tracking: validated self-reports and computed practice states

**Question.** The ACSMS mount was a static prototype plate. Building the
skill-tracking system raised a modeling question: practice is *self-reported*
(human-entered), so what keeps the tracking honest — and what does the system
do about the skills that never receive any practice at all?

**Decision.**

1. **Practices are bound to existing skills.** A practice document carries a
   `skill_id`; the server validates it against the catalog and rejects
   unknown skills (400) and retired skills (400). You cannot self-report
   practice on a skill that does not exist — the form offers only defined
   skills, and the API enforces what the UI suggests.
2. **The inverse gap is tracked automatically.** Every skill carries a
   computed `practice_state` derived from its practice history and its
   `target_per_week` cadence: `never-practiced`, `on-track`, `neglected`
   (last practice older than 2× the target interval), plus the lifecycle
   states `paused`/`retired`. Flagged active skills surface in the
   dashboard's attention queue — the Review/Cull stages of the improvement
   lifecycle, materialized.
3. **Practiced skills leave through the lifecycle, not through DELETE.**
   Hard delete is allowed only while a skill has zero practice history;
   otherwise the API answers 409 and the path is retirement
   (`PUT {status: "retired"}`), so the cull decision is recorded and the
   practice history is preserved.
4. **Two doc kinds, one store** (`acsms` db via the shared `Store`):
   `skill` (catalog) and `practice` (self-report stream). Practice docs
   denormalize `skill_name`, kept in sync on rename. Seed catalog in
   `data/skills.json`, applied only when the DB is empty.

**Rationale.** Self-report data is only as trustworthy as its constraints:
requiring an existing skill anchors every report to a definition, and
computing state server-side from history (rather than asking the user
"are you keeping up?") makes the feedback automated and unfakeable. The
neglected detector uses 2× the target interval — a tolerant, explicit
form of "the cadence slipped" that needs no per-skill tuning.

**Trade-offs accepted.** Self-reported quality/confidence remain subjective
(evidence URLs are optional, not verified); renames rewrite historical
practice docs (small writes, truthful snapshots); deleting a practiced
skill is impossible by design — retiring it is the recorded decision.

**Implements.** [`spec/acsms/README.md`](spec/acsms/README.md)
(Practice/Evidence/Review/Cull stages),
`app/module/acsms/` (server API, shell UI, seed, tests).
### 2026 — CTES phase 2 app shell: manager, specs, audit, self-monitoring

**Question.** Phase 1 proved the execution path but shipped a bare plate —
no way to manage the register, no story for how emitters' intents relate to
registered code, no record of who changed what, and no view of CTES's own
health. Which existing surface should the shell imitate, how do task specs
bind to handlers, where does the audit live, and how much should Settings
actually control?

**Decision.**

1. **Copy the WOS app shell** (header search, sidebar router, command
   palette, per-view JS modules; the generic `layout/components/views/
   command-palette.css` copied verbatim plus a CTES layer; echarts
   vendored). CTES keeps WOS's grammar — views registry, click→filter bus
   into the Runs journal, window presets, `Ctrl K` — so the two surfaces
   feel like one system. No `wos/` file is touched.
2. **Task specs reference handlers directly** — `{objective, handler_id,
   payload template, expected_output, priority, constraints, dependencies,
   temporal_mode}`. Emitting resolves the handler and dispatches
   synchronously; the run records `task_spec_id`, the spec snapshot, and a
   sha256 of the exact code that ran. (Operation-code indirection was
   considered and rejected: one less resolution step, emitters name the
   code they mean.)
3. **Audit lives in the same DB as typed docs** (`type: audit`, never
   pruned): register, spec, settings, and clear-history mutations append
   actor/action/summary/details. Runs are their own journal, not audit.
4. **Handle lifecycle**: update (rewrites the on-disk manifest) ·
   activate/inactivate (soft path; inactive handles refuse runs with 409) ·
   manual delete through the UI with confirm — purges doc + `packages/<id>/`,
   run history kept with the handle marked deleted · read-only path-
   contained code viewer.
5. **Settings are a persisted editable subset** (default timeout, default
   backend, log limit, run retention, allow-network default) consulted by
   the run path; env-derived values (image, mem/cpus, CouchDB URL) display
   read-only. Retention is enforced after every run.
6. **Self monitoring** (`/api/self` + view): store doc counts, register
   coherence (active/inactive/code-missing), run outcomes and 24h success
   rate, backend availability, packages disk footprint, last failure,
   uptime.

**Rationale.** The shell question answers itself — WOS is the house
application grammar, and reusing it turns CTES from a plate into a
citizen. Direct spec→handler binding keeps phase 2 honest while the run
snapshot (code sha) preserves the provenance an indirection layer would
have obscured; when multiple handlers must serve one intent, the
resolution can be added above specs without breaking them. Same-DB typed
audit avoids a second store until volume says otherwise, and the never-
pruned trail is what makes manual deletion safe to offer.

**Trade-offs accepted.** Specs break loudly (400/409) when their handler
is missing or inactive — no fuzzy resolution; audit docs share the
register's DB (one clear-runs path touches only `type: run`); the code
viewer is read-only (edit on disk, then Scan) — a UI editor is a later,
dangerous convenience; settings control defaults only, never override a
handle or run that states its own.

**Implements.** [`spec/ctes/spec.md`](spec/ctes/spec.md) (Design, task
representation, lifecycle), [`app/module/ate/tool/ctes/`](app/module/ate/tool/ctes/)
(shell + server), WOS shell grammar (`app/module/wos/static/`, copied, not
modified).

### 2026 — CTES phase 1 shell: the register of handles

**Question.** CTES was a designed-but-unimplemented tool (`spec/ctes/spec.md`)
reserving its place with a design plate. Where should its implementation
start, and what is the smallest thing that is already *the* task-execution
discipline rather than a demo? Concretely: what is a CTES "task" in phase 1,
where do the register and the run records live, and how is registered code
executed so a handle cannot take the server down with it?

**Decision.**

1. **The unit of phase 1 is the *handle*** — a self-contained Python package
   under `packages/<id>/` (`manifest.json` + code, entry point
   `module:function` taking a JSON payload, returning a JSON value). Queues,
   schedulers, leases, and retries stay future phases; the shell is the
   spec's "single-machine configuration" minus the worker process.
2. **CouchDB is the register and the run journal** (db `ctes`, via the shared
   `Store`; seeds only when empty, per house rule). Code itself stays on
   disk — CouchDB holds the register docs and the run docs (input, result,
   log, exit code, timing, backend), never executable bytes.
3. **Every handle runs in a self-contained execution environment** through
   one uniform shim (`runner.py`: JSON payload on stdin, one JSON envelope on
   stdout). Two interchangeable backends behind `CTES_EXEC_BACKEND`:
   `docker` (default when the CLI is present — `docker run --rm -i --network
   none`, package and shim mounted read-only, disposable container per run)
   and `subprocess` (venv python, same shim — the test/dev fallback).
4. **Runs are synchronous** (`POST /api/runs` blocks until a terminal state:
   completed / failed / timed_out) with per-handle timeouts (request
   override, capped at 600s) and best-effort `docker rm -f` cleanup.
5. **The design plate becomes the working app**: register cards + run form +
   run history, on the shared UI layer, relative `api/…` URLs (no
   `prefix_assets` involvement). Registration via API creates the package
   skeleton; `POST /api/handles/scan` picks up hand-written manifests.

**Rationale.** A task-execution system is only honest once registered code
can actually execute and nothing is silently lost — the run journal in
CouchDB gives phase 1 its durability invariant, and process/container
isolation means a handle crash cannot corrupt the server. The shim
contract (envelope on stdout, handler prints diverted to the run log)
keeps the machine channel clean for both backends, so the docker upgrade
changes nothing about how handles are written.

**Trade-offs accepted.** Synchronous dispatch only — no long-running or
queued work yet; the docker backend is inert inside the deployed container
(no docker socket — subprocess fallback there); no per-handle dependency
install (base image only, `CTES_DOCKER_IMAGE` override); one shared DB for
handles and runs, distinguished by a `type` field, until volume says
otherwise.

**Implements.** [`spec/ctes/spec.md`](spec/ctes/spec.md) (Formulation,
single-machine scale), [`app/module/ate/tool/ctes/`](app/module/ate/tool/ctes/)
(server, runner, backends, packages/, seed, tests), `Makefile` test target.

### 2026 — UI remediation against industrial practice (WCAG 2.2 AA / APG / Nielsen)

**Question.** `design.md` §5 claimed "none outstanding" for tracked
non-conformances, but an independent audit of all ~19 surfaces against
industry practice (WCAG 2.2 AA, ARIA APG, Nielsen heuristics, design-token
discipline) found systemic violations: modal dialogs without the APG focus
contract, ~53 mislabeled form controls generated by three JS helpers,
contrast failures baked into the shared token mapping (`--color-text-muted`
mapped to a 3.5:1 step; gold used as body-size text), stores that silently
fell back to localStorage while toasting success (pbs mutations never
reached the server at all despite POST/PUT endpoints existing), single-char
shortcuts hijacking Ctrl+N, an AOOS Space handler that prevented keyboard
activation of buttons, native `alert()` validation, unhandled fetch
failures in awes/wos/pwts, and off-token chart palettes. Fix the symptoms
per surface, or change the shared layer so every surface inherits the fix?

**Decision.**

1. **Shared layer first.** `AUTOREGIA.dialog` (APG: `role="dialog"`,
   `aria-modal`, focus trap, restore-to-invoker, Esc stack) landed in
   `/ui/js/ui.js`; every tool's modal/palette/scratchpad now wires through
   it. Same for `AUTOREGIA.api` (res.ok + typed errors) and
   `AUTOREGIA.CHART` (token-derived canvas palettes with hex fallbacks).
2. **Contrast fixed at the token mapping, not per call site.**
   `--color-text-muted` → `--ink-4` (`#6B665B`, 5.7:1) and
   `--color-text-faint` → `--ink-5`, matching the §10.1 sanctioned pairs;
   new `--gold-ink` `#8A6A2F` (4.8:1) for gold as text (`.eyebrow`,
   badges, chart labels). The §3.1 ramp values themselves are untouched.
3. **Honest offline status, not silent fallback.** pbs/aias/gis/pkts
   stores write through to the API and return `{_persisted}`; callers
   toast "saved locally — sync pending" on failure. deletes are
   server-backed by `/mad/api/records/<id>` (DELETE).
4. **Behavior fixes** (WCAG 2.1.1/2.1.4): AOOS Space no longer hijacks
   interactive-element activation; `n`/`/`/`?` are inert with modifiers
   held everywhere; `alert()` replaced with inline `role="alert"` errors;
   destructive calendar-block/clear-history actions confirm first.
5. **Convergence**: chart hues mapped onto §3 token values (pbs private
   palette, `#6B5B95`→`--class-identity`, pink ramp→oxford family,
   heatmap green→gold ramp); shadows ink-tinted; app-shell spacing snapped
   to the 4/8 grid (≤2px drift, 1–2px optical exempt); dead per-tool
   `css/{fonts,base}.css` links removed; palettes ported to pwts and awes;
   `<main>` added to 17 standalone plates; pras joined the shared layer
   (`base.css` import).
6. Cache-busters uniformly bumped to `?v=20260917` (mandatory after
   editing the shared layer).

**Rationale.** Per-surface fixes would re-create the drift §11.2/§11.5
exist to prevent; the audit showed violations clustered exactly where the
shared layer was missing a primitive (dialog, api wrapper) or where a
token mapping contradicted the a11y section of the spec (§3.4 vs §10.1).
Fixing the layer turns ~15 surface-local refactors into one-file changes
and makes the next audit mechanical.

**Trade-offs accepted.** Muted text renders slightly darker repo-wide
(visual hierarchy shift, contrast now passes); app-shell spacing drifted
up to 2px at ~40 call sites; ECharts canvas keeps numeric `fontSize`
(canvas cannot consume CSS vars — sanctioned); `AUTOREGIA.*` globals grow
(one namespace, still no framework); offline-capable shells now admit
their offline state in the UI instead of pretending to have saved.

**Implements.** [`design.md` §5](design.md) (re-audit entry),
[`spec/ui.spec`](spec/ui.spec) §2/§7.5/§8/§10 (norms applied),
`app/support/ui/` (dialog/api/chart helpers, token mapping fix).

### 2025 — Application-interaction capture (PWTS) + PKTS app-context enrichment

**Question.** PKTS captured keystrokes globally but (a) did not attribute them
to the focused application, and (b) there was no mouse/focus telemetry at all.
Should mouse capture be a new sub-system, folded into PKTS, or attached to an
existing one? How do we get a complete picture of "where the user spends time"?

**Decision.**

1. **Keep PKTS focused on keystrokes** — its spec, schema, and seven analytics
   tabs are keyboard-defined; folding mouse in would break its contract.
2. **Enrich PKTS keystrokes with application context** — but *not* by adding
   window-tracking logic inside PKTS. Factor out a shared
   `shared/focus_watcher.py` (X11 + Wayland backend chain) as the single source
   of truth for "what was focused at time T". PKTS stamps each keystroke; the
   watcher's full timeline lives elsewhere.
3. **Build a new sibling sub-system, PWTS** (Personal Application Interaction
   System) — mirrors the PBS/PKTS/PTOCS one-technical-object-per-sub-system
   convention. PWTS owns mouse capture (clicks + scroll + ~5 Hz sampled
   movement), the focus timeline, and the **join** of its own data with the
   PKTS keystream (read-only) to produce application-interaction analytics
   (time-per-app, click-rate, keys/click, app-switch frequency,
   focus-fragmentation index, idle gaps).

**Rationale.** One object per sub-system keeps each schema clean and lets the
join happen at query time rather than forcing one giant event schema. A shared
focus watcher avoids two collectors disagreeing about the active window. Mouse
movement is coalesced (never raw kernel-rate) to keep CouchDB volume sane.

**Trade-offs accepted.**

- Focus attribution is compositor-level, not kernel-level — there is no
  evdev-equivalent for "which window has focus". The watcher therefore uses
  the lowest-level source each desktop exposes: Xlib EWMH (X11), the
  compositor's own CLI where one exists (Hyprland/Sway/KDE), and AT-SPI as a
  bonus on GTK3 desktops.
- On modern GNOME (Wayland or X11) every low-level path is blocked:
  `org.gnome.Shell.Introspect` is denied, `Shell.Eval` needs session-only
  unsafe-mode, and on GTK4 AT-SPI no longer publishes app windows (verified on
  GNOME 46 — only `gjs`/Desktop appears on the a11y bus; `gnome-calculator`
  loads zero atk-bridge). The only reliable source is a small Shell extension
  (`pwts@autoregia`) that owns `org.autoregia.Focus`. It is **not a daemon** —
  it loads into the already-running gnome-shell like any other extension.
- evdev yields only relative pointer deltas; absolute coordinates are
  integrated from a screen-center origin and clamped to screen bounds
  (drifting approximation; sufficient for heatmaps). True absolute coords are
  available on the X11/pynput backend.
- Window titles may carry sensitive content; a `PWTS_TITLE_REDACT_REGEX`
  redaction knob masks matching substrings before they leave the watcher.

**Implements.** [`shared/focus_watcher.py`](../shared/focus_watcher.py),
[`pwts/`](../pwts/), [`spec/pwts/`](../spec/pwts/); PKTS enrichment in
[`pkts/collector.py`](../pkts/collector.py) + [`pkts/jobs.py`](../pkts/jobs.py)
+ [`spec/pkts/schema.json`](../spec/pkts/schema.json) (additive: `window_title`,
`focused_window_id` in `Context`).

### 2026 — The Minimap: a right-edge rail of mini apps

**Question.** The plates are read-only doors: the agent lands on one, reads
its index, and must navigate away to learn whether anything needs attention
(ACSMS incidents), what was committed (AOOS), what the composed situation says,
or simply to capture a thought before it is lost. Every glance costs a page
load and a context switch. How do the plates carry a *small* window onto the
running systems without becoming dashboards, and without a subsystem
re-implementing the same panel?

**Decision.**

1. **One shared right rail, four mini apps.** A 52px strip pinned to the
   viewport's right edge (`--aside-strip`) holds one icon per mini app; a click
   opens a 320px panel (`--aside-panel`) beside it. Wave one is **Situation**
   (`/api/situation`), **Actions** (AOOS), **Status** (ACMS open incidents,
   badged) and **Capture** (`POST /mad/api/records`). No task board, no tools
   launcher — the rail is an instrument, not a second navigation.
2. **The rail is shared chrome.** `/ui/css/aside.css` + `/ui/js/aside.js` are
   the only implementation; a page opts in with an empty
   `<aside class="minimap" data-minimap>`. Every API path lives in the JS,
   because plate assets under `prefix_assets.py` have `"/api/…"` rewritten.
3. **The panel overlays, never reflows.** Opening it must not move the reading
   measure. At ≥1100px `body.has-minimap` reserves the rail width, so nav,
   content and footer stop at it and the page keeps one right edge; below
   1100px the rail becomes a floating button and the panel a drawer over a
   scrim, with the four apps as a tab row.
4. **A mini app is a window, not a second surface.** It renders lazily on
   first open, keeps its own DOM (a capture draft survives switching apps), and
   links out to the full surface for anything past the first screen.

**Rationale.** The plates already answer "what is this system"; the minimap
answers "what is happening" without a second page load. Putting it in the
shared layer means every future plate gets it from one mount and one CSS/JS
pair, and the four fetch paths stay out of `prefix_assets.py`'s reach.
Capture writes to MAD because a captured thought *is* a MAD record — the
memory substrate — not a PKS note (which requires a Naturgnosis node).

**Trade-offs accepted.**

- A persistent rail costs 52px of content width on every plate at ≥1100px, and
  the open panel covers the right of the reading measure (closing restores it).
- The panel remembers its last app in `sessionStorage`, so navigating between
  plates reopens it — Gmail-like and closable, but not silent.
- Four fetches on first open only; the badge polls ACMS every 120s. A failing
  subsystem renders an explicit empty state (`ACMS is not reporting`), never a
  blank panel.
- The rail is icon-only; names live in a hairline tooltip, `aria-label` and
  `aria-expanded`, so the rail is not discoverable by icon alone.

**Implements.** [`spec/ui.spec`](spec/ui.spec) §5.4/§7.13,
[`app/support/ui/css/aside.css`](../app/support/ui/css/aside.css),
[`app/support/ui/js/aside.js`](../app/support/ui/js/aside.js),
[`app/support/ui/css/tokens.css`](../app/support/ui/css/tokens.css)
(`--aside-strip`, `--aside-panel`); mounted in
[`app/index.html`](../app/index.html),
[`app/module/pks/static/index.html`](../app/module/pks/static/index.html),
[`app/module/gwob/index.html`](../app/module/gwob/index.html),
[`app/module/ate/tool/gss/static/index.html`](../app/module/ate/tool/gss/static/index.html),
[`app/module/mad/static/index.html`](../app/module/mad/static/index.html) and
every remaining app shell (lint-enforced).

### 2026 — Design system closes its machine, accessibility and debt backlog

**Question.** The design system had a normative spec and a green lint, but
still carried work-log material in `design.md`, per-tool forks of shared
chrome, eagerly loaded third-party libraries, a deprecated text alias and
incomplete navigation semantics. Should those stay as tracked debt, or be
closed and enforced?

**Decision.**
1. `design.md` is a **specification front page**, not a work log: philosophy,
   document map, archetypes, conformance contract, standards coverage and
   links only. Decisions and trade-offs live here in `log.md`.
2. **Shared chrome.** Command-palette styles live only at
   `/ui/css/command-palette.css` (the MAD scratchpad field styles were merged
   into it). Tool-local `command-palette.css` files are removed and the lint
   fails if one reappears. Tool `layout.css` files remain as shell deltas on
   top of `/ui/css/layout.css`.
3. **Third-party weight.** AGS chapters no longer load KaTeX (they contain no
   math). WOS keeps ECharts out of the shell and lazy-loads it through
   `WOS.ensureCharts()` only on chart views (Dashboard, Sources,
   Representation); the accessibility bridge loads immediately after ECharts.
4. **One name per value.** `--color-text-faint` and the plate alias `--faint`
   are removed; every reference uses `--color-text-muted` / `--ink-4`.
5. **Plates use tokens.** Raw hex values in `index.html`, `about.html` and
   `aoos/docs.html` are replaced with system tokens.
6. **Navigation semantics.** Active navigation links carry
   `aria-current="page"` in static markup and dynamic routers; WOS section
   rails keep `aria-current="location"`. The lint checks active anchors.
7. The policy register gains P-19…P-24 (asset hashing, chart accessibility,
   density, shared palette, lazy third-party loads, `aria-current`).

**Rationale.** A front page that also logs status and debt drifts from the
specification and duplicates the log. Removing the forks and eager loads makes
the shared layer the only place a rule can change, and keeps the policy
register honest.

**Trade-offs accepted.** Tool-local ACMS and CSS keep compact local palettes
with the same Ctrl/Cmd+K contract; the other app shells use the shared
`/ui/css/command-palette.css` grammar. WOS chart views load ECharts on first
intent (or first chart view open) instead of at shell parse, so the first chart
paint still waits for the download but never blocks the shell.

**Implements.** [`spec/ui.spec`](spec/ui.spec) §3.4, §7.6, §8.1, §9, §10.11,
§11.2, §11.7, §14; [`spec/ui.policy.json`](spec/ui.policy.json);
[`design.md`](design.md);
[`app/support/ui/css/command-palette.css`](../app/support/ui/css/command-palette.css);
[`app/support/ui/css/tokens.css`](../app/support/ui/css/tokens.css);
[`app/module/wos/static/js/app.js`](../app/module/wos/static/js/app.js)
(`ensureCharts`); [`app/module/ags/chapter.html`](../app/module/ags/chapter.html);
[`app/support/tools/ui_audit.py`](../app/support/tools/ui_audit.py).

### 2026 — Pending work swept: chrome coverage, GSS palette, WOS prefetch, MAD paging

**Question.** `log.md` still carried pending-work notes — some already stale,
some genuinely open. Should they stay as open-ended prose, or be closed or
recorded as explicit non-goals?

**Decision.**
1. **Minimap everywhere.** Every `.app-shell` now mounts the shared minimap
   (`data-minimap`, `aside.css`, `aside.js`); ACMS and CSS custom shells carry
   it too. Mobile toasts clear the FAB via one rule in `aside.css`. The lint
   fails if an app shell loses the minimap or its shared assets.
2. **Command palettes.** GSS gains a shared-grammar `Ctrl/Cmd+K` palette over
   its pages and editor modes; ACMS and CSS keep their compact local palettes
   (same keyboard/dialog contract). The lint requires every app shell to carry
   a palette.
3. **WOS chart prefetch.** Hovering or focusing a chart view in the WOS sidebar
   calls `WOS.ensureCharts()`, so the lazy ECharts download starts on intent
   while the shell stays lean.
4. **MAD pagination.** `GET /api/records` accepts optional `limit`/`offset`
   and reports `X-Total-Count`; the Records table paginates at 25 rows with a
   pager, resetting on filter/sort changes.
5. **Log hygiene.** The top-level `TODO:` block moved to `todo.md`. Stale
   pending claims (WOS manual poll, SOPCS stale review, pbs delete, Phase-1
   shell debt) were removed or corrected; the minimap entry now lists GSS and
   MAD and no longer points at the retired `design.md` sections.
6. **Explicit non-goals.** PKS Lebrija corrector backend (needs a backend
   decision), CTES retries/dead-letter and UI editor, GSS archive/library, and
   ACMS socket-proxy stay documented as unbuilt on purpose, not as pending
   debt.

**Rationale.** A decision log should record decisions, not an ambient backlog.
Coverage that matters is now machine-checked; the remaining unbuilt features
are named choices rather than drift.

**Trade-offs accepted.** Tool-local ACMS/CSS palettes do not share the GSS
markup, only the keyboard contract. WOS still downloads ECharts on the first
chart view when the user opens it directly without hovering. The moved research
TODO lives in `todo.md`, not in the system docs.

**Implements.** [`spec/ui.spec`](spec/ui.spec) §5.4, §7.6, §8.1;
[`app/support/tools/ui_audit.py`](../app/support/tools/ui_audit.py);
[`app/support/ui/css/aside.css`](../app/support/ui/css/aside.css);
[`app/module/ate/tool/gss/static/js/command-palette.js`](../app/module/ate/tool/gss/static/js/command-palette.js);
[`app/module/wos/static/js/app.js`](../app/module/wos/static/js/app.js);
[`app/module/mad/server.py`](../app/module/mad/server.py);
[`app/module/mad/static/js/record.js`](../app/module/mad/static/js/record.js).

## Terminology

| **Word** | **Definition** |
| --- | --- |
| Being | That which exists or has existence, in any form or mode. |
| Entity | A thing that exists as a distinct and identifiable unit. |
| Substance | That which exists independently and underlies properties or changes. |
| Property | A quality or attribute that something possesses. |
| Relation | The way in which two or more entities are connected. |
| Phenomenon | An observable event or occurrence. |
| Concept | A mental representation or general idea of something. |
| Proposition | A statement that expresses a judgment or opinion that can be true or false. |
| Truth | The correspondence of a proposition with reality or fact. |
| Knowledge | Justified true belief or reliably produced true belief. |
| Belief | Mental acceptance that something is true, regardless of proof. |
| Fact | An objective state of affairs in the world. |
| Model | A structured representation of a system, object, or concept for understanding or prediction. |
| Theory | A systematic framework of propositions explaining phenomena, supported by evidence. |
| Hypothesis | A proposed explanation made on the basis of limited evidence, subject to testing. |
| Evidence | Information that supports or refutes a claim. |
| Method | A structured process to acquire knowledge or solve problems. |
| Explanation | An account that makes something understandable by clarifying cause, mechanism, or relation. |
| Epistemic Tool | … |

## Formulation

> How to frame the description of reality? Which are the elements in such framing?
> 

> Epistemology : (Realty ; Ontology) → Description  & Validation.
> 

> **The Ontic (Reality):** The continuous, entangled, analog flux of properties (e.g., a falling
apple's position, a person's anxiety, a market's volatility).
> 

> **The Epistemic (Our Access):** The decision to *conceptualize* a specific aspect (e.g., "height above ground," "self-reported mood," "closing price") as a **variable**—a defined, bounded dimension of variation.
> 

> **The Description (The Bridge):**   How are epistemic techniques operationalized to construct formal descriptions of reality?
> 

### Reality

> See more in [Nature](https://app.notion.com/p/Nature-554701ca10264f4091f1e9e8fd7aec04?pvs=21) and [Reality](https://app.notion.com/p/Reality-343c0f5171ec807bbfaecb4947dbc8ea?pvs=21).
> 

> **Reality** is the total set of phenomena, entities, and processes that exist or occur, **independently of an observer’s perception or conceptualization**, and which can, in principle, interact, change, or produce effects.
> 

#### Introduction

> Understanding reality is a foundational step for any attempt to represent or model it. To study, reason about, or intervene in complex domains, we must first clarify the properties of what we seek to model. Reality is not merely what we observe—it exists independently, exhibits structure, evolves over time, and can be analyzed through careful observation and inference.
> 

The following principles summarize these features:

1. **Observer-independent** – Reality exists whether anyone perceives or models it.
2. **Composed of entities and processes** – These can be physical, biological, social, or abstract structures that have causal effects.
3. **Dynamic and interconnected** – Events, processes, and interactions continually change and produce emergent patterns.
4. **Accessible through observation and inference** – While humans perceive and conceptualize reality imperfectly, it is constrained by what actually exists and what causal relations are possible.

#### Segmentation

> How to segment—or observed—reality in order to represent it?
> 

| **Term** | **Description** | **Modeling Implications** |
| --- | --- | --- |
| **System** | A bounded set of interacting components with defined relations. | Requires defining boundaries, inputs/outputs, feedback loops; suitable for causal and dynamic modeling. |
| **Ecosystem** | A system of interacting entities within an environment, emphasizing interdependence. | Focus on flows, interactions, resilience, and emergent behaviors; boundaries are semi-permeable. |
| **Realm** | A domain or territory of influence; emphasizes scope over structure. | Useful for high-level mapping, context delimitation, and defining the scope of study. |
| **Sphere** | A conceptual domain of activity or influence, often overlapping with others. | Flexible boundaries; useful for studying cross-domain interactions and influence. |
| **Network** | A set of nodes and edges representing relationships or interactions. | Emphasizes topology, connectivity, centrality, and diffusion; can abstract from physical or material structure. |
| **Facet** | A particular aspect or dimension of a larger entity. | Allows selective modeling of attributes or perspectives; useful for multi-layered, modular, or multidimensional analysis. |
| **Population** | A defined set of individual entities sharing specified characteristics within a given boundary. | Requires explicit inclusion criteria, scale definition, and statistical representation; suitable for probabilistic modeling, distribution analysis, and inference over aggregate behavior. |
| **Piece of Reality** | … | … |

#### Level of Organization

> In highly technical terms, the **"Level of Organization"** of a system refers to the hierarchical stratification of its structural and functional components, ranging from fundamental microscopic interactions to emergent macroscopic behaviors. This concept is crucial in physics, biology, complexity science, and engineering when modeling systems with multiscale dynamics, memory, or adaptive laws.
> 

> See more in [Level of Organization](https://app.notion.com/p/Level-of-Organization-1ebc0f5171ec80dd9100ec305664c2d3?pvs=21).
> 
- **Micro-level:** Individual elements and their local interactions.
- **Meso-level:** Subsystems, modules, clusters of interactions.
- **Macro-level:** Emergent patterns, global behavior, systemic properties.
- Systems thinking is **hierarchical**: different questions require different levels of analysis.

### Ontology

> What is reality like? Which are the elements that makes up reality? How do we identify such elements?  How to think deeply about changed? How to think about changed as an element of reality itself?
> 

> See more in [Ontology](https://app.notion.com/p/Ontology-138eea37a34f43ed87c16d1818629723?pvs=21).
> 

### Level of Reality

> aka. Level of Organization.
> 

> How do we think about larger structures - made of more simpler things?
> 

> How new ontic entities arises  - from lower elements? How to they give rise to new pieces of reality?
> 

> See more in [Level of Organization](https://app.notion.com/p/Level-of-Organization-1ebc0f5171ec80dd9100ec305664c2d3?pvs=21).
> 

### Template of Realty

> The templates of reality are not ontic concepts; rather, they are epistemic constructs that allow us to parse and structure reality.
> 

> See more in [Ontology Template](https://app.notion.com/p/Ontology-Template-2f7c0f5171ec80eea496cb2437779712?pvs=21) and [Segment](https://app.notion.com/p/Segment-343c0f5171ec80868962e7bebb90cd36?pvs=21).
> 

| **Category** | **Notion** | **Description** |
| --- | --- | --- |
| Primitive Cut (Epistemic Operator) | **Segment of Reality** | An epistemically constructed cut over the event stream that defines a bounded or structured domain of analysis. It specifies what is included/excluded and determines the space in which invariants can be defined. |
| Segment Manifestation | **Event Stream** | The unsegmented flux of occurrences (ontic raw data) prior to any epistemic structuring or cut. |
| Emergent Structure | **Entity** | A relatively stable invariant cluster of properties or relations within a segment, treated as a “thing” for modeling and inference. |
| Emergent Structure | **Process** | A temporally extended invariant pattern of event transitions within a segment, exhibiting causal continuity or regularity. |
| Emergent Structure | **Phenomenon** | A coherent bundle of events and/or processes within a segment that is treated as a unified explanatory object. |
| Emergent Structure | **State** | A snapshot representation of a segment at a given resolution, capturing its configuration under a chosen observational scale (well-defined only in sufficiently structured segments). |
| Emergent Structure | **Trajectory** | A temporally ordered sequence of states or configurations within a segment, representing evolution through time. |
| Epistemic Access Layer | **Observable** | Any event, signal, or measurement that can be registered within a segment under a specified instrumentation or observational regime. |

## Epistemology

> aka.  The Theory and Practice of Inquiry — A schema to parse epistemic realty.
> 

> **How do observers represent and parse reality?** How are aspects of reality encoded into epistemic representations?
> 

> **What makes a representation epistemically valid or reliable?**  What criteria determine the validity, reliability, and scope of those representations?
> 

> **What is the relationship between epistemic representations and ontological structure?**
> 

> **What constitutes an epistemic tool, and how does it mediate access to reality?**
> 

> See more in [Epistemology](https://app.notion.com/p/Epistemology-0e47f3d857c544c6b08bc991c24c8891?pvs=21), [Ontology](https://app.notion.com/p/Ontology-138eea37a34f43ed87c16d1818629723?pvs=21)  and [Observer](https://app.notion.com/p/Observer-24bc0f5171ec8060b8f3d55b4b766042?pvs=21).
> 

> Note:  For reality section -  and a abstract template to encoded - see Ontology.
> 

> 
> 
> 
> **Ontology and epistemology are the right hand and left hand of knowledge construction: they are mutually constraining duals of the same epistemic act.**
> 
> - **Ontology** = what *is* (constraint space of reality)
> - **Epistemology** = how it is *accessed/represented* (constraint space of knowing)
> - They are not separate domains, but **co-dependent operators on the same reality-model interface**

> **The goal of epistemology is (1) to construct and maintain the scaffolding mechanisms of inquiry, and (2) to construct, validate, and organize the Domain Concrete Epistemic Artifact Set (DCESA) that represents reality.**
> 

> Domain Concrete Epistemic Artifact Set (DCESA): The intelligibility layer of a reality domain, consisting of the complete set of concrete epistemic artifacts through which that domain becomes describable, explainable, predictable, navigable, and actionable. Similar ideas **Cognitive Map - Sistema de Anclaje, Sistema de Organizacion,**
> 

Scaffold Status: Indicates whether the element functions as an epistemic scaffold for the construction, guidance, validation, organization, or operation of epistemic artifacts and processes.  

- **Scaffold: :** Directly or indirectly supports, structures, constrains, guides, enables, coordinates, validates, or organizes epistemic activity. Its primary role is to assist the production, management, evaluation, communication, or use of knowledge.
- **Non-Scaffold:** Does not perform a scaffolding function; instead serves as an object, target, output, agent, or product of epistemic activity.

| **Category** | **Description** | **Instance(s)** | **Scaffold Status** |
| --- | --- | --- | --- |
| **Epistemic Purpose** | The telos or intended epistemic objective that motivates the activity. Defines *why* knowledge is being produced. | Explanation, prediction, control, diagnosis, discovery, description, forecasting, intervention, understanding | Scaffold |
| **Reality** | The ontological substrate comprising the actual states, structures, processes, entities, and causal dynamics that exist independently (or partially independently) of any observer’s representation. Reality constitutes the ultimate source domain from which observations are extracted, against which epistemic artifacts are validated, and whose structure constrains possible knowledge. It includes both observable and unobservable phenomena, latent mechanisms, causal architectures, and state trajectories across time. | Physical systems, biological organisms, chemical reactions, social institutions, computational systems, economic systems, ecological networks, latent variables, hidden causal mechanisms, dynamical state spaces, material processes, environmental structures. | Non-Scaffold |
| Realty Section (Epistemic Object Set) | … | … | Non-Scaffold |
| **Observation Interface** | The sensorimotor boundary + inscription process that transduces a Domain Snapshot into a persistent encoded artifact. Includes transduction, sampling, quantization, encoding, and storage. | CMOS sensor + ADC + JPEG + SD card; thermocouple + data logger + CSV file; human retina + V1 cortex + working memory. | Scaffold |
| **Observation Encoding** |  |  | Scaffold |
| **Epistemic Representation Form (Epistemic Blueprint)** | Encoding format or substrate in which artifacts are expressed; constrains manipulation and interpretation. | Directed Acyclic Graph (DAG), Structural Equation (functional notation), Polynomial Equation, … | Scaffold |
| **Concrete Epistemic Artifact** | Structured object and **specific object** that encodes claims, constraints, or distributions over reality; the primary carrier of semantic content. | ***Zero free parameters**** – every coefficient, distribution, variable, and functional form is concretely specified. | Yes – can be evaluated as correct/incorrect against reality. | `y = 2.3x + 1.7` (fitted linear model); specific CSV file `[2.1, 3.4, 5.6]`; a particular DAG with all edges and functional forms fixed. - Propositions, numbers, datasets, differential equations, probabilistic models, Hypergraphs, property encoding, | Non-Scaffold |
| **Domain Concrete Epistemic  Artifact Set  (DCESA)** | The complete collection of instantiated epistemic objects produced and used to describe, explain, predict, and manipulate a specific domain of reality. | … | Non-Scaffold |
| **Epistemic Gap** | Portion of reality for which no adequate artifact, model, observation, or explanatory structure currently exists. | … | Scaffold |
| **Epistemic Agent** | Entity that performs epistemic operations by applying tools to artifacts. | Scientist, analyst, research institution, machine learning system, automated pipeline | Non-Scaffold |
| **Epistemic Goal** | … | … | .. |
| **Epistemic Goal Set** | The collection of specific desired epistemic outcomes that guide inquiry, observation, modeling, validation, and reasoning within a given epistemic process. Goals define the target knowledge state that an agent seeks to reach regarding a reality section. | Identify causal mechanisms; estimate parameter values; discover latent variables; classify entities; predict future states; explain observed phenomena; reduce uncertainty; detect anomalies; estimate risk; construct taxonomies; infer hidden states; evaluate interventions; improve forecast accuracy; characterize system structure; determine boundary conditions; identify governing laws; measure quantities; validate hypotheses; generate new hypotheses; optimize model performance. |  |
| **Epistemic Process (Activity)** | Ordered sequence of tool applications over time; defines the dynamics of knowledge construction. | Scientific method, Bayesian updating loop, training pipeline, experimental cycle |  |
| **Epistemic Standard** | Normative criteria used to evaluate validity, correctness, or acceptability of artifacts and processes. | Logical consistency, statistical significance, reproducibility, robustness, falsifiability |  |
| **Encoding Substrate** | An encoding substrate is the medium in which information is physically instantiated. | Paper,  Ink,  Electromagnetic Signal, … |  |
| **Epistemic Domain (Target Domain)**  | Segment of reality that the epistemic practice targets or models. | Physical systems, biological systems, social systems, computational systems |  |
| **Epistemic Constraint** | Limitation that bounds what can be known or inferred within the system. | Noise, limited data, computational complexity, identifiability issues, measurement error, ignorance, intractability, stochasticity, higher-order stochasticity, chaos, nonlinearity, uncertainty propagation, and observational limitations. |  |
| **Epistemic Infrastructure** | Supporting environment that enables storage, computation, measurement, and communication of artifacts. | Sensors, laboratories, software systems, databases, notebooks, scientific publications |  |
| **Epistemic Feedback** | Signal from reality (or from another artifact) that resists or confirms prior predictions or actions; primary driver of learning and error correction. | Prediction error (residual), unexpected observation, failed intervention, successful replication, sensor saturation, model divergence, comparison between two Domain Snapshots taken at different times. |  |
| **Epistemic Act** | Primitive, non‑decomposable operation performed by an agent: attending, discriminating, remembering, anticipating, intervening, comparing, observing (which invokes Observation Encoding). | Attending to a sensor reading, detecting a difference, recalling an observation, emitting a prediction, pressing a measurement probe, judging similarity, encoding a raw signal into a digital value. |  |
| **Epistemic Principle** | Foundational normative, structural, or strategic rule that governs how epistemic agents should construct, validate, organize, or revise knowledge. Principles shape the selection of standards, tools, and processes by defining the underlying logic of inquiry. | Empiricism, falsifiability, parsimony (Occam’s Razor), Bayesian coherence, causal reasoning, reproducibility, predictive adequacy, reductionism, systems thinking, explanatory power, measurement invariance |  |
| **Epistemic Prior (Inductive Bias)** | Pre-existing assumptions, expectations, structural preferences, or probability distributions that constrain hypothesis generation and inference before new evidence is incorporated. Priors determine what explanations are considered plausible and influence search trajectories through hypothesis space. | Gaussian prior,  Simplicity preference, Smoothness assumption, Locality assumption |  |
| **Epistemic Strategy** | Adaptive, context-dependent planning logic that governs how epistemic agents allocate resources, sequence inquiry, navigate uncertainty, and select investigative pathways to achieve epistemic objectives under real-world constraints. Strategies operationalize principles into executable inquiry architectures by determining search order, decomposition methods, validation sequencing, exploration/exploitation balance, and intervention priorities. | Exploratory data analysis before formal modeling; hypothesis-first experimentation; reductionist decomposition; systems-level integrative analysis; sequential Bayesian updating; active learning; robustness-first validation; coarse-to-fine modeling; simulation-before-deployment; high-throughput screening; falsification-driven testing; divide-and-conquer investigation; iterative refinement; uncertainty minimization; adversarial stress testing; hierarchical model building. |  |
| **Epistemic Framework** | Abstract conceptual, inferential, and formal systems that structure how epistemic agents interpret observations, organize knowledge, generate explanations, and reason about reality. Frameworks define the overarching cognitive architecture within which principles, operators, and artifacts are selected and deployed. | Logic, causal inference, Bayesian reasoning, statistical reasoning, systems theory, cybernetics, information theory, mechanistic modeling, optimization theory, game theory, control theory, reductionist frameworks, complexity science, decision theory |  |
| **Epistemic Operator** | Formal or procedural mechanism used to construct, transform, representation form ( abstract artifact)or validate epistemic artifacts. | Algebraic manipulation, statistical inference, optimization algorithms, simulation methods, measurement procedures,  generic or abstract class of artifact or let’s called it by representational form. |  |

### Epistemic Activity

> Which are the types of activities through which the **epistemic program** is carried out?
> 

> An epistemic activity is any operation performed by an observer to construct, transform, evaluate, or apply knowledge about reality.
> 

> The term “epistemic activity” was formulated independently; while it is not widely used, it does have prior usage.
> 

> See [Activity](https://app.notion.com/p/Activity-33cc0f5171ec802fb062d2599e76b856?pvs=21),  [Modelling](https://app.notion.com/p/Modelling-334c0f5171ec803e8cfbe7f0bc02c575?pvs=21), etc.
> 

### Epistemic Tool

> What is the toolbox employed in the **program of inquiry**? Which tools do we use to describe reality?
> 

> An **epistemic tool** is any technique, method, or formal mechanism used by an observer to construct, represent, and validate descriptions of reality.
> 

> **Note:** An epistemic tool is any element that participates in an epistemic activity, either as a guiding structure (e.g., concepts, assumptions, constraints) or as a resulting artifact.
> 

> This can include  (notions like [State](https://app.notion.com/p/State-33bc0f5171ec8046ac56e32f25359e3f?pvs=21)),   procedures like ([Modelling](https://app.notion.com/p/Modelling-334c0f5171ec803e8cfbe7f0bc02c575?pvs=21) → [Model](https://app.notion.com/p/Model-1b1c0f5171ec807192cad4c8bdbc9b88?pvs=21)),  [Modelado](https://app.notion.com/p/Modelado-a6727ea210124fb9a00ff6bb5bcf7cd5?pvs=21), [Modelado](https://app.notion.com/p/Modelado-a6727ea210124fb9a00ff6bb5bcf7cd5?pvs=21),  [Formal System](https://app.notion.com/p/Formal-System-41d02881d0544314b0e7ad3e6ada608a?pvs=21),  etc.
> 

> See more in [Epistemic Tool](https://app.notion.com/p/Epistemic-Tool-33cc0f5171ec80a6880deda9ac8af8f4?pvs=21).
> 

### Epistemic Artifact

> A **deliberately constructed structured object**  product of  **epistemic activity**  that  **encodes a set of affirmations about a segment of reality.**
> 

> It serves as the **material or formal carrier** through which a description is represented, stored, and manipulated.
> 

> An epistemic artifact - a very special kind of epistemic tool -  is an externalized construct that **embodies a description of reality**.
> 

> See more of them in  [Epistemic Artifact](https://app.notion.com/p/Epistemic-Artifact-30ec0f5171ec80909e69c302fff36f78?pvs=21).
> 

### Epistemic Prior

> An epistemic prior (aka inductive bias) is a **modeling practical assumption (not affirmation)** about the underlying segment of reality that **can informs** the selection, solution, and validation of the resulting epistemic artifact, as well as the epistemic tools (representational forms, etc.) used to derive it.
> 

> **Note:** This is term is a new re-used - not related with Bayesian Epistemology, but a useful bridge between practical epistemology and reality.
> 

> See more in [Epistemic Prior](https://app.notion.com/p/Epistemic-Prior-346c0f5171ec805f8d3cd9ffde949455?pvs=21).
> 

### Epistemic Pathology

> The study of failure modes in epistemic activities.
> 

> See more in [**Epistemic Processing Error**](https://app.notion.com/p/Epistemic-Processing-Error-331c0f5171ec801199b3efae4023d698?pvs=21).
> 

### Affirmation Space

> An **Affirmation Space** is a powerful idea that attempts to capture the full set of possible affirmations that can be made about something.
> 

> See more in [Affirmation Space](https://app.notion.com/p/Affirmation-Space-336c0f5171ec80928f75ddbde09d7121?pvs=21).
> 

### Description

> 
> 

> See more in [Epistemic Artifact](https://app.notion.com/p/Epistemic-Artifact-30ec0f5171ec80909e69c302fff36f78?pvs=21).
> 

### Explanation

> An explanation is a very special form of description - maybe the ultimate form - this is why we need a special space for it.
> 

> See more in [Explanation](https://app.notion.com/p/Explanation-11dc0f5171ec80b8b8bcf08793bc64a8?pvs=21).
> 

### Evaluation

> How to evaluate descriptions of reality?
> 

> Why do we need - the idea of evaluation - and just not used the idea of ‘Validation’?
> 

> An evaluation is a comprehensive assessment of a description, encompassing its validity and other relevant criteria.
> 

> See more in [Evaluation](https://app.notion.com/p/Evaluation-24cc0f5171ec805dbe23f243fb47201c?pvs=21).
> 

### Validation

> How to validate our descriptions of reality?
> 

> See more in [Validation](https://app.notion.com/p/Validation-33cc0f5171ec80c4b84dc4d9edec64e5?pvs=21).
> 

### Limitation

> Which are the **fundamental properties** of reality that make prediction and other forms of description inherently limited?
> 

| **Factor** | **Description** | **Tag(s)** |
| --- | --- | --- |
| **Complexity** | Systems with many interacting components whose collective behavior is difficult to reduce to component-level descriptions. | ontic, structural |
| **Nonlinearity** | Systems where outputs are not proportional to inputs, often leading to amplification effects and instability. | dynamical |
| **Uncertainty** | Incomplete knowledge of system state, parameters, or exogenous influences affecting prediction accuracy. | epistemic |
| **Chaos** | Deterministic systems with extreme sensitivity to initial conditions, leading to long-term unpredictability. | dynamical, sensitivity |
| **Emergence** | Macroscopic properties arising from interactions that are not directly reducible to micro-level rules. | ontic, structural |
| **Scale** | Modeling challenges due to extreme spatial, temporal, or agent-number scales, often involving regime changes. | multiscale |
| **Data Availability** | Limitations caused by insufficient, biased, noisy, or inaccessible data for calibration or validation. | epistemic, data |
| **Computational Complexity** | Resource constraints that limit exact simulation or inference within feasible time or memory bounds. | computational |
| **Irreducibility** | Systems whose behavior cannot be compressed into simpler models without losing predictive fidelity. | algorithmic, complexity_theoretic |
| **Partial Observability** | Only a subset of the true system state is accessible, requiring inference over hidden variables. | epistemic, observational |
| **Non-Repeatability** | Inability to reproduce identical experimental conditions or trajectories, limiting statistical estimation. | experimental, epistemic |
| **Measurement Disturbance** | Observation processes that actively alter the system being measured. | measurement, epistemic |
| **Highly Interactive Many-Body Systems** | Systems with large numbers of mutually interacting components producing strongly coupled global dynamics. | structural, many_body |

## QA

### Why is this note relevant?

> I need to reflect and create a guide that involves ontology and epistemology, with the goal of clarifying the target of study.
> 

### Do  I Need a Theory of Modelling? Or That Theory Should Emerge as a Theory of Ontology and Epistemology?

> For now I Think - That the node of modelling should only be a kind of placeholder - for a theory of epistemology and ontology.
> 

### What is the relationship between Ontology and Epistemology?

> …
> 

### Why should we use formal artifacts to describe reality? Why use models instead of relying solely on our mental representations?

> Why? To Discipline Our Thinking.
> 

| **Purpose** | **Description** |
| --- | --- |
| **Prediction** | Models are used to forecast the behavior or outcomes of a system or process under different conditions. |
| **Explanation** | Models help to explain the underlying mechanisms or processes that lead to observed phenomena. |
| **Design** | Models are used to design or optimize systems or processes for specific purposes. |
| **Evaluation** | Models evaluate the performance of systems or processes to assess their effectiveness. |
| **Exploration** | Models are used to explore the behavior of complex systems or processes that are difficult to study directly. |
| **Communication** | Models communicate complex ideas or concepts to a broader audience in an understandable way. |

### How do we go about figuring out how nature works in practice?

> We cannot simply look randomly at isolated aspects of nature, nor rely uncritically on derived artifacts such as mathematical formalisms that only represent a system indirectly.
> 

> Instead, we must ground inquiry in experiments, paying close attention to deviations from current theory.
> 

> Another effective approach is to focus on interesting processes, phenomena, or event streams that are not explained by existing theories, using these discrepancies to identify gaps in our understanding.
> 

## References

- https://en.wikipedia.org/wiki/Reality
- ‣
- ‣
- ‣
- ‣
- ‣
- https://www.youtube.com/watch?v=X4PdPnQuwjY&t=19s
- [A Guide to Reading](https://app.notion.com/p/A-Guide-to-Reading-d4b6dde6584840389a3b88685c1bf1ed?pvs=21)
- [System](https://app.notion.com/p/System-1dac0f5171ec80c38c08f74d095235a9?pvs=21)
- [Energy](https://app.notion.com/p/Energy-39f21c7cc02545e289e03578281bd13f?pvs=21)
- [Epistemic Artifact](https://app.notion.com/p/Epistemic-Artifact-30ec0f5171ec80909e69c302fff36f78?pvs=21)
- [Philosophy](https://app.notion.com/p/Philosophy-ccc223e791024b4181a87d0d2b5d1cec?pvs=21)
- [Modelling](https://app.notion.com/p/Modelling-334c0f5171ec803e8cfbe7f0bc02c575?pvs=21)
- https://en.wikipedia.org/wiki/Reality
- ‣
- ‣
- ‣
