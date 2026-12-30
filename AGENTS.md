# AGENTS.md

Guidance for coding agents working in this repository.

## What this is

Autoregia — a **Personal Viable System Model (PVSM)**: one Flask server that
mounts ~11 self-management sub-systems under URL prefixes on a single port.
See `README.md` for the system map and `log.md` for the decision log.

## Layout

```
app/                 the application
├── app.py           unified server (SUBSYSTEMS registry, WSGI prefix
│                    dispatcher, plate-only routes)
├── index.html       landing plate     (about.html and docs.html beside it)
├── module/          the sub-systems — 11 mounted in SUBSYSTEMS:
│                    mad, pkts, pwts, wos, gis, ags, aoos, ate,
│                    acsms, loop, pks
│   └── <sys>/       server.py (Flask app) + static/ + data/ + tests
│       ags/         Agency Grounding System — AGS index + read-only
│                    chapter reader (`notes/` corpus) — spec/ags/
│       gwob/        plate-only (index.html): served by a root route in
│                    app.py, NOT SUBSYSTEMS
│       aias/ awes/ pbs/ pras/ pwos/ …  husks — __pycache__/cache only, deleted modules
│       pks/         Personal Knowledge System: landing plate + Lebrija
│                    trainer + Naturgnosis Index (universal snapshot +
│                    CouchDB `pks` node overlay) — spec/pks/
│       ate/         Agent Toolbox Ecosystem: hosts tools under tool/<id>/
│         └── ctes/  a tool — WOS-style app shell: handle register + task specs + runs + audit (spec/ctes/)
│         └── gcal/  a tool — wave 1 live: 6 connectors (http, rss, github, couchdb, files, smtp), connection lifecycle, execution gateway (spec/gcal/)
│         └── sarl/  a tool — design plate only, unimplemented (spec/sarl/)
│         └── css/  Computation Scheduling System — jobs, runs, audit, WOS sweep target
│         └── sopcs/ Standard Operating Procedure Catalog System — markdown SOP catalog + search
│         └── gss/  General Scratchpad System — markdown + LaTeX scratchpads, per-page share links
│         └── acms/ Cluster monitor — declared nodes (autoregia, couchdb,
│                    redis, nitter + its redis, redlib): Docker state +
│                    service checks, root-cause incidents (spec/acms/)
└── support/         shared code: storage/ (CouchDB Store), shared/
                     (focus_watcher), tools/ (prefix_assets.py), bin/,
                     ui/ (the shared design-system layer served at /ui/)
spec/                conceptual specs (spec/ui.spec = normative design spec;
                     spec/dependability.md = dependability guarantees — fault
                     tolerance & continuity; spec/todo/ = personal notes, not
                     system docs)
projects/            external projects as git submodules; ATE serves each
                     <id>/public/ read-only at /ate/tool/<id>/
                     fin-research/     Market Research site, converted to /ui/
app/module/wos/config/seed.json   WOS poll specs (the watched sources;
                     spec/wos/policy.md); read directly from file by the
                     server, not stored in CouchDB
design.md            design-system front page / map (rules in spec/ui.spec)
log.md               decision & design log (entries under `## Index`)
todo.md              project TODO
env/                 git-ignored Python 3.12 venv — the only place the deps
                     live (see Commands)
ops/cluster/         cluster Compose stack (app, CouchDB, optional nodes)
img/  requirements.txt  Dockerfile  Dockerfile.ctes-runtime  Makefile
.env (git-ignored)
```

Root plates (`index/about/docs.html`) are served from `app/`; `/img/…` is
served from the repository root.

## Commands

```sh
# dependencies live ONLY in the git-ignored venv at env/ (Python 3.12);
# system python3 has none of them:
source env/bin/activate       # or prefix with env/bin/ (env/bin/python -m pytest)

# run locally, no docker (8080 is often taken; the deployed container uses 8081)
make run               # also: make run DEV_PORT=8091

# deploy — cluster scope and part scope (ops/cluster/compose.yml):
make deploy-cluster    # whole declared cluster (local image; owns CouchDB lifecycle)
make deploy-autoregia  # app only; external CouchDB must already exist and is checked
make deploy-couchdb    # only CouchDB
make deploy-nitter     # only Nitter + Nitter Redis
make deploy-redlib     # only Redlib
make deploy-redis      # only Redis
make deploy-worker     # only the CTES queue worker
make deploy-server     # whole cluster with the GHCR image — production
# stop: make deploy-autoregia-down | make deploy-cluster-down
# state/logs: make deploy-ps | make deploy-logs | make deploy-cluster-logs

# tests (WOS + GIS + ACSMS + PKS tests need CouchDB running on 127.0.0.1:5984)
make test              # = python3 -m pytest app/module/ate/tool/ctes/test_ctes.py \
                       #    app/module/wos/test_wos.py app/module/gis/test_gis.py \
                       #    app/module/acsms/test_acsms.py app/module/pks/test_pks.py

# after changing any URL prefix in app/app.py SUBSYSTEMS — MANDATORY:
make prefix-assets

# after editing anything under app/support/ui/ — MANDATORY:
env/bin/python app/support/tools/version_assets.py   # content-hash ?v= stamps
env/bin/python app/support/tools/export_tokens.py    # after tokens.css changes

# policy lint + docs reconciliation + browser/axe audit (server running):
env/bin/python app/support/tools/ui_audit.py --lint --docs
env/bin/python app/support/tools/ui_audit.py --check --axe --widths 320,390,768,1024,1280,1440
```

**Agents may deploy locally with `make deploy-cluster`, `make deploy-autoregia`
or the per-part targets.** `make deploy-autoregia` must never start, stop or
remove CouchDB; it only checks the external store. `make deploy-server` pulls
the production image and is reserved for the human operator.

No linter is configured.

## Runtime & processes

`app/app.py` is the only process that the Makefile or Dockerfile start;
everything else runs out-of-band:

- **Shared leader leases** — `app/support/lease.py` (`LeaderLease`) elects
  one owner per CouchDB `SYSLOCK-<name>` document with optimistic `_rev`
  writes and a lazy daemon heartbeat while held. Used by the ACMS monitor
  (`acms-monitor`), CTES hourly log retention (`ctes-retention`), each CTES
  queue lane (`ctes-lane-heavy`, `ctes-lane-poll`, `ctes-lane-ivs`), the
  CSS scheduler (`css-scheduler`) and CSS audit retention (`css-retention`).
  The app, a dev server and the dedicated
  worker can share a CouchDB without duplicate loops; a failed renewal pauses
  the loop.
- **ACMS monitoring** — a tool-local background trio of threads (sampler +
  checker + cluster) in `app/module/ate/tool/acms/engine.py`, started at
  import inside the server process and run only by the process holding the
  `acms-monitor` lease. The sampler reads `/proc`/psutil every
  `sample_interval_s`; the checker probes declared checks on their own
  intervals; the cluster loop evaluates each declared node every
  `node_interval_s`. Disable with `ACMS_MONITOR=0`; always off under pytest.
  Checks resolve relative probe URLs against `ACMS_BASE_URL`, else
  `http://127.0.0.1:$AUTOREGIA_PORT` (the container is `--network host`, so
  the mounts answer on that port). Storage is bounded: probes are embedded in
  each entity's bounded `recent` array, samples live in an in-memory hour,
  availability counters flush in a batch every ~5 min, hourly rollups merge
  existing hour docs, and an hourly retention leader sweep purges audit,
  metric rollups, resolved incidents, legacy probes and stale `recent` entries
  older than `log_retention_days` (default 3, 1–365, editable at
  `/settings.html`). Open incidents/entities, settings and lease/meta docs are
  never purged — it must never be the reason the disk fills.
- **ACMS Docker plane** — `docker_view.py` reads container state and stats
  through `ACMS_DOCKER_SOCKET` (default `/var/run/docker.sock`, mounted
  **read-only** by `run_container` in the Makefile). Two invariants: only
  whitelisted fields are read (`Config.Env` must never be — it carries the
  CouchDB password and the Google OAuth secret), and there are no mutating
  calls (no start/stop/restart/exec). Without the socket the cluster falls
  back to service checks and reports `container view unavailable`.
- **ACMS cluster model** — every node declares a `container`, `required`,
  and `depends_on`; every check carries a `node`. Node incidents follow the
  node's *own* health (container + dependencies), and child incidents are
  collapsed under them with `caused_by`/`suppressed`. A down dependency
  degrades its dependents, never fails them. Unrelated containers on the host
  are ignored by design.
- **ACMS disk threshold** — seeded at warn 85% / alert 92%; the alert is a
  `down` status by design, so a nearly-full disk is visible as an incident.
- **WOS polling** — the CSS scheduler (`app/module/ate/tool/css/`) runs
  the seeded `wos-poll-gen` job (`WosPollGen`) every 60s under the shared
  `css-scheduler` lease. It generates one `wos-poll` task in CTES per due WOS
  source. There is no host collector in the normal path;
  `wos/poll_gen.py` is the scheduler target/generator logic and can still be run
  once standalone for debugging. Every poll task carries emitter `wos`
  (`wos/poll_task.py` builds it for both generation and manual triggers).
  Intervals come from `config/seed.json`:
  `interval_s: 0` falls through to the per-source-type default in
  `wos/sources/*.py`. Worker subprocesses run inside the compose network, so
  `wos-poll` ingests via `WOS_BASE_URL`/`WOS_SELF_URL`
  (`http://autoregia:8080/wos`) and `ctes-worker` carries the WOS source
  mirrors (`http://nitter:8080`, `http://redlib:8080`); host-loopback values
  like `127.0.0.1:8095` only work for host processes. Nitter treats
  all-mirrors-failed (or a `bozo` non-feed page) as a task error — never a
  silent `fetched: 0` success — so cursor health reports `failing`.
- **CSS scheduler & retention** — the scheduler (`css-scheduler` lease) ticks
  every second but reloads the schedule list at most every 10 s (API writes
  invalidate the cache), keeping Mango `_find` out of the idle loop. A
  separate `css-retention` leader purges schedule audit entries older than
  `CSS_RETENTION_DAYS` (default 3, 1–365) hourly in 500-doc `_purge` batches;
  schedule documents are never purged and run history stays capped at the
  latest 200.
- **WOS enrichment** — the seeded `wos-enrich` schedule asks WOS for a bounded
  chunk of observations missing presentation data (`WOS_ENRICH_CHUNK`, default
  200) and submits one CTES batch. The task writes per-observation
  `ENRICH-<OBS-id>` sidecars plus a metadata-only `ENRICH-index`; WOS joins
  `clean_body`/`links` for the current page. Raw observations are immutable.
- **CTES queue & retention** — lane worker threads (`heavy`, `poll`, `ivs`;
  `CTES_QUEUE_WORKER=1` inside `autoregia`, or `ctes-worker` with
  `CTES_WORKER_LANES`) claim pending tasks through `_design/ctes-queue` views
  with revision-checked writes, back off 2s → 5s → 10s while idle, and
  periodically reap expired running leases. A single retention leader
  (`SYSLOCK-ctes-retention`) runs the one-time startup backfills
  (gated by the `META-backfill` version marker) and hourly purges audit,
  terminal tasks and runs older than `retention_days` (default 3, 1–365,
  editable at `/settings.html`) in 500-doc `_purge` batches; pending/running
  tasks, handles, task specs, settings and lease/meta docs are never purged.
  `/api/self` uses the `ctes-metrics/counts` reduce view with bounded
  projections, `/api/audit` and task audit use the audit indexes, and the
  original `_design/ctes/by_type` view is preserved.
- **PKTS/PWTS collectors** — desktop-host only (evdev/pynput/Xlib; the
  Dockerfile deliberately excludes those deps from the image). They POST
  batches to `/pkts/api/ingest` and `/pwts/api/ingest`. Gotcha:
  `pkts/collector.py` still defaults `PKTS_INGEST_URL` to the standalone-port
  era `http://localhost:5001/...` — set the env var explicitly.
- **PKTS/PWTS RQ workers** — `python3 app/module/<sys>/worker.py` drain Redis
  queues (`REDIS_URL`, default `redis://localhost:6379/0`; queues `pkts`,
  `pwts`). **Redis is optional**: ingest persists the raw batch to CouchDB
  first, enqueue failures are caught, and a worker drains all unprocessed
  batches on its next run.
- **AOOS Google Calendar sync** — optional; needs an OAuth client secret at
  `app/module/aoos/config/client_secret.json` (or `AOOS_GC_CLIENT_SECRET`),
  writes `config/token.json` on connect; status machine
  mock → authorized_pending → connected.
- **External projects** — `projects/<id>/` are git submodules. ATE's
  `_load_static_project` serves `<id>/public/` read-only at
  `/ate/tool/<id>/`; directories redirect to a trailing slash so relative
  assets resolve. A project with its own `server.py` under
  `app/module/ate/tool/<id>/` keeps the Flask mount path instead.
- **Plate-only routes** — `/gwob/` is a static plate served by a root route
  in `app/app.py`, not a `SUBSYSTEMS` mount. A real mount with the same
  prefix shadows the plate route. (AGS used to be here; it is now a mounted
  subsystem.)
- **AGS index** — `/ags/` is a server-rendered, four-up note-card index
  generated from the read-only markdown corpus under `app/module/ags/notes/`
  (front matter `tags`, `order`, `group`, `summary`, `keywords`; title from the
  first `#`). Four cards across; the browser measures the viewport and shows
  as many rows as fit (minimum one), paginating the rest client-side. Each
  card is the note icon, title, and summary. Search sits under the masthead
  (title, summary, tags, body; `@tag` filters; gold term marks). The navbar
  carries the Autoregia mark and the AGS context; the footer is Autoregia with
  `About` and `Docs`.
  Policy is the document type implemented today; the system is broader than
  the corpus. `/ags/policy/<slug>` is a
  standalone chapter (the `group` front matter supplies its eyebrow);
  `/ags/policy/<slug>/source` serves `.md` only; `/ags/assets/<path>` serves
  images only. The index is rebuilt in-process when a file's mtime/size
  changes — no build step, no generated index, no writes. The old
  `/ags/policies/<name>.html` URLs and `/ags/notes/…` query addresses 301 to
  the canonical chapters. See `spec/ags/policy.md`.
- **The Situation** — `GET /api/situation` composes a read-only brief about
  the agent from the mounted sub-systems (`app/support/situation.py`;
  `?format=text` for a plain-text brief). It reads MAD intents, AOOS
  work, GWOB's observation rows (WOS · PKTS · PWTS), ACSMS, GIS and PKS, and
  qualifies them against `app/module/ags/data/thresholds.json` — the AGS
  corpus's declared numbers. Never add a claim the sources did not answer:
  a missing subsystem renders `no reading`, and tensions are built only from
  facts that were read.
- **Naturgnosis snapshot** — `/pks/naturgnosis/` reads the committed
  `app/module/pks/data/naturgnosis-index.json` + `naturgnosis-layout.json`
  (16,165 nodes from Naturgnosis's five graph spaces). The snapshot is built
  from the *committed* Naturgnosis mirrors, never from its live CouchDB
  (which carries stale docs: import duplicates, the dropped Bottema
  monograph, artifacts moved back to Social). Refresh with
  `python3 app/module/pks/bin/snapshot_naturgnosis.py`; it refuses to write an
  incomplete snapshot. Node additions/edits/deletions are an overlay in the
  `pks` DB (`origin: local|override`, tombstones) and export to Epistecnica.

## Data & storage

- `support/storage` `Store` is the CouchDB wrapper. Its config
  (`COUCHDB_URL`, `COUCHDB_USER`, `COUCHDB_PASSWORD`, `COUCHDB_DB_PREFIX`)
  is read at **import time** — that is why `app.py` loads `.env` before
  importing any sub-system, and why tests must set env vars *before*
  importing a server module. `COUCHDB_DB_PREFIX` is prepended to every DB
  name (test suites use `wos_test_`, `gis_test_`).
- Seeds (`data/*.json`) apply **only when the DB is empty**; `put` upserts by
  the doc's application-level `id` field.
- `Store` writes stay batched where volume matters: `get_many` reads up to
  500 ids per `_all_docs?keys` request, `bulk_put` writes via `_bulk_docs`
  with per-doc fallback, `purge_many` removes docs via CouchDB `_purge`,
  `find_ids` returns id-only projections, and `ids_range`/`docs_range` accept
  `limit`/`descending`. Mango `sort` is single-direction (`[{"ts": "desc"}]`).
  `ensure_indexes`/`ensure_view` pin design documents to `autoupdate: false`
  so writes do not trigger background rebuilds of every index; each index
  catches up when a query uses it.
- DB map (names all subject to `COUCHDB_DB_PREFIX`):

  | module | DBs |
  |---|---|
  | mad | `mad` (migrated from `pbs` — old DB kept as backup) |
  | gis | `ptocs` + `ptocs_activity` |
  | ags | none — policy chapters are read-only files in `app/module/ags/notes/`; `data/thresholds.json` is read directly |
  | aoos | `aoos` (falls back to `data/*.json` files when CouchDB is down) |
  | wos | `wos` |
  | pkts | `pkts_raw` + `pkts` |
  | pwts | `pwts_raw` + `pwts` |
  | acsms | `acsms` |
  | pks | `pks` (node overlay + legacy notes; the snapshot is a committed JSON file) |
  | css | `css` (schedules, runs, audit, settings, lease/meta) |
  | ctes | `ctes` (handles, task specs, queued/synchronous tasks, runs, audit, settings, lease/meta; views in `_design/ctes`, `_design/ctes-metrics`, `_design/ctes-queue`) |
  | acms | `acms` (nodes/checks with embedded `recent` probes, incidents, availability, hourly metric rollups, audit, settings, lease) |

- Local-file only (no CouchDB): `loop` (read-only `data/mock_loop.json`),
  `ces` (in-memory sessions + read-only mock environments), and `ags` (the
  read-only markdown notes corpus). PKS is hybrid: the Naturgnosis snapshot
  is local JSON, the editable node overlay lives in `pks` CouchDB.

## Invariants (do not break silently)

- **URL prefixes are baked into static assets.** Renaming a prefix in
  `app/app.py` (`SUBSYSTEMS`) requires re-running `app/support/tools/prefix_assets.py`,
  or the sub-system's assets will request the old paths.
- **prefix_assets mechanics:** idempotent; it rewrites `"/<seg>/…"` (seg ∈
  `css, js, fonts, api, data, static, policies`) and `href="/"` → the tool's
  prefix in `.html/.js/.css` under its `TOOLS` dirs. The `href="/"` rewrite
  is why `/index.html` exists as a root alias — link the landing page as
  `/index.html`, never bare `/`, inside tool assets. Tools that use relative
  URLs (`wos`, `ces`) don't need a `TOOLS` entry; AGS owns only
  `module/ags/static` (the markdown corpus is never rewritten).
- **URL prefixes are independent of repo layout.** Moving files must not
  change any `/<prefix>/` URL.
- **Sub-system servers** expose a Flask `app` and are loaded by `app/app.py`
  via `importlib` (registered in `sys.modules` so Flask resolves each tool's
  `static_folder`). New sub-systems: add `app/module/<sys>/` + one line in
  `SUBSYSTEMS`. ATE-hosted tools (under `app/module/ate/tool/<id>/`) instead
  get one entry in `TOOLS` in `app/module/ate/server.py`, which mounts them
  at `/ate/tool/<id>/`. External projects under `projects/<id>/public/` use
  the same `TOOLS` registry entry and the generic static adapter.
- **External projects follow the same UI standard.** A converted project
  links `/ui/css/{tokens,fonts,standalone,responsive}.css`, keeps no own
  token/font/theme files, and carries the shared topnav, placenav, skip link
  and plate footer. `version_assets.py` stamps `/ui/` refs in
  `projects/*/public/**/*.html`; `ui_audit.py` lints those pages and the
  `market-research*` surfaces. Never add `projects/**` to
  `prefix_assets.py` `TOOLS`: the submodule's `/ui/` links are absolute.
  Conversion contract and checklist: [`spec/external-projects.md`](spec/external-projects.md).
- **`sys.path` inserts are `__file__`-relative.** Module code inserts the app
  root (for `from support.storage import Store`) and sometimes `module/` (for
  intra-module imports) by walking up a fixed number of `dirname`s. If you
  move files, those depths move in lockstep — count them, don't guess.
- **`support/shared/focus_watcher.py`** is the single source of truth for the
  focused window, shared by PWTS and PKTS collectors. Never fork it.
- **Tests are listed explicitly in `make test`** — there is no pytest config
  and no auto-discovery, so a new suite does not run until added to the
  Makefile. WOS/GIS/ACSMS/PKS suites module-level-skip when CouchDB is
  unreachable. PKS additionally tests the
  committed snapshot offline (completeness, layout, dangling edges).
- **Design standard:** `design.md` governs every plate and sub-system UI,
  including the semantic surface tones in `spec/ui.spec` §2.1 (oxford-tint = focal/now,
  gold-tint = editorial/curated, white = data instrument). Canonical tokens:
  paper `#FAFAF6`, oxford `#7A1A2A`, gold
  `#A8854A`, Spectral/Inter/DM Mono. Fonts are **self-hosted** once in
  (`/ui/fonts/`) — never add CDN links or per-module font copies. Normative spec: `spec/ui.spec`;
  reference implementation: `app/module/mad/static/`.
- **Design changes update the spec.** When an approved design change
  contradicts `spec/ui.spec` (or `spec/ui.policy.json` / `tokens.css`), the
  specification is updated in the same diff — never left behind as drift.
  Update the spec (values, layout, components, wording, archetype
  assignments), `design.md`'s reconciliation stamp, any policy/export values
  it touches, and `log.md` where it alters a principle or token tier; then run
  `version_assets.py` / `export_tokens.py` / `ui_audit.py --lint --docs` as
  applicable. A contradiction is resolved in favour of the approved design by
  editing the spec, not by leaving the implementation as an undocumented
  exception.
- **WOS dashboard colour hierarchy.** The overview is an instrument, not a
  card grid. The hero is `.ov-c-hero` (not `.ov-hero`) and uses
  `--oxford-tint` + a 3px oxford left rule; the Highlighted observations
  card and the Key Insights lead use `--gold-tint` + a gold left rule;
  every other dashboard card stays white. Gold is editorial, not a chart
  background. Dashboard stat classes are `.ov-stats`/`.ov-stat*`;
  `shell.css` owns `.ov-kpis`/`.ov-kpi*` — do not rename them back.
  Bump the `?v=` cache-busters in `app/module/wos/static/index.html`
  when editing `wos.css`, `dashboard.js` or `views.js`.
- **Shared design-system layer:** tokens, fonts, base, components, views,
  the shared command palette and `/ui/styleguide.html` live ONLY in
  `app/support/ui/`, served by the `/ui/` route in `app/app.py` (matching
  content-hash `?v=` is immutable, otherwise no-cache). `spec/ui.spec` is
  normative, `spec/ui.policy.json` is the machine policy read by
  `ui_audit.py --lint --docs`; `design.md` is a front page that restates no
  rule. Editing `/ui/` files requires `version_assets.py` (and
  `export_tokens.py` for `tokens.css`). Never re-declare tokens/fonts per surface — link
  `/ui/css/{tokens,fonts,base,standalone}.css` (with `?v=<content-hash>`
  cache-busters from `version_assets.py`; re-run it when editing the layer). Shared JS behaviors too:
  `confirmDialog`/`toast` in `/ui/js/ui.js`, the icon registry in
  `/ui/js/icons.js` (tools keep thin aliases). `ui` must never be
  added to `prefix_assets.py` SEGMENTS — `/ui/` is global, not per-tool.
  Per-tool css keeps only `views.css`, optional `layout.css` shell deltas and
  additive delta files; the command palette lives only in the shared layer
  (`/ui/css/command-palette.css`). Font families come from the layer too (`--font-*`,
  aliased as `--serif/--sans/--mono` on plates) — as do font sizes:
  always a `--text-*` step (incl. `--text-2sm` 12px); raw px only inside
  fluid `clamp()` (`spec/ui.spec` §4.2). Shell css spacing uses `--space-*`
  only (`spec/ui.spec` §5.1).
- **The minimap is shared chrome, not a plate widget.** `/ui/css/aside.css` +
  `/ui/js/aside.js` own the right rail (52px) and its panel (360px); a plate
  opts in with an empty `<aside class="minimap" data-minimap>` plus
  `/ui/js/icons.js` before `/ui/js/aside.js` (after `</footer>`/`</main>`) —
  never a second copy. The four mini apps and every API path live in the JS:
  plates under `prefix_assets.py` `TOOLS` (`pks/static` among them) would have
  `"/api/…"` rewritten. Widths come from `--aside-strip` / `--aside-panel` in
  `tokens.css`; `body.has-minimap` reserves the rail at ≥1100px, and below
  that the rail becomes a floating button and a drawer (`spec/ui.spec` §5.4,
  §7.13).
- **Epistecnica links in Market Research notebooks.** Epistecnica is the
  knowledge corpus at the browser-configured **Epistemic Base URL**
  (`/settings.html`; `localStorage['epistemic.baseUrl']`, default
  `http://localhost:8000/`). Add verified Epistecnica note files as normal
  entries in `main/references.json` under the notebook's tag
  (`type: "epistecnica-note"`), so they render inside the same References list
  as the APA citations — never as a separate Epistecnica section or box, and
  never as `@tag` search entries. Use
  `projects/fin-research/public/main/src/epistecnica.js`: `epistecnicaNoteUrl`
  builds `${base}view.html?p=<encoded path>`; `initEpistecnica()` hydrates the
  rendered `[data-epistemic-note]` links from the setting. Never hard-code the
  base except as a fallback href. Check Epistecnica's
  `data/library-index.json` so every linked note actually exists.
  Demonstration:
  `projects/fin-research/public/tool/smoothing-toolbox/src/sma.html`.
## Infrastructure

- Container `autoregia` (`ghcr.io/dbremont/autoregia:latest`, `--network
  host`, port from `AUTOREGIA_PORT` in `.env` — currently 8088 on this host).
- Container `couchdb` (couchdb:3) on `127.0.0.1:5984`, volume `couchdb-data`.
  Credentials in `.env` (git-ignored; see `.env.example`).
- **CouchDB seeding:** each sub-system's `Store` seeds its DB from local
  `data/*.json` fixtures **only when the DB is empty** — regenerating a
  seed file does not refresh a running DB. To pick up a regenerated seed,
  drop the DB and restart the server:
  `curl -X DELETE http://admin:<password>@127.0.0.1:5984/<db>` (check the
  DB for non-seed entries first).
- **Secrets on disk:** `.gitignore` does **not** cover
  `app/module/aoos/config/` — Google OAuth `client_secret.json` /
  `token.json` live there and must never be staged or committed.
- Push to `main` → GitHub Actions builds and pushes the image to GHCR
  (`<sha>` + `latest`). **CI runs no tests** — testing is local only
  (`make test`). The workflows deliberately **do not check out submodules**:
  the private `fin-research` submodule is excluded from CI/deploy and from
  the Docker image (`.dockerignore`); the ATE registry hides that project
  and `ui_audit.py` skips its surfaces when it is absent. The submodule
  commit must still be pushed to its remote before the parent gitlink can
  be built — see
  [Pushing — push and handle submodules](#pushing--push-and-handle-submodules).
- Deploy the whole cluster with `make deploy-cluster` (local app + heavy
  images) or `make deploy-server` (GHCR app image — production). The cluster
  includes CouchDB, the dedicated CTES worker and the warm heavy runtime.
  Deploy only the app with `make deploy-autoregia`, which checks the external
  CouchDB and never starts, stops or removes it. Per-part targets
  (`deploy-couchdb`, `deploy-nitter`, `deploy-redlib`, `deploy-redis`,
  `deploy-worker`) own only their component. The heavy runtime has no
  standalone deploy target; it is part of the cluster.
  Coding agents may run the local targets — never `make deploy-server`.
- The Dockerfile concatenates every `requirements.txt` in the repo, minus
  `evdev`/`pynput`/`python-xlib` (desktop-collector-only) — a new module's
  `requirements.txt` is picked up automatically.

## Decision log

Significant architectural decisions are recorded in `log.md`: append a
`### <year> — <title>` entry under `## Index` with bold-labeled fields —
**Question.** / **Decision.** (numbered) / **Rationale.** /
**Trade-offs accepted.** / **Implements.** (relative links). Keep the
existing entry untouched; don't restructure the file.

## Git conventions

Git hooks are global (`core.hooksPath = ~/configs/global/git/hooks`), not
in-repo. Commits are SSH-signed via 1Password (`op-ssh-sign`).

### Hook anatomy

- `pre-commit` runs the scripts in `pre-commit.d/` in lexical order:
  `00-authorization-policy.sh` → `01-annotation-policy.sh` →
  `02-encoding-policy.sh`. Any failure rejects the commit.
- Configuration lives beside the hooks: `annotations.conf` classifies the
  annotation tokens and lists the inspected file patterns (`FILES`).
- `prepare-commit-msg` rewrites the message to
  `type(<branch-or-Jira>): message` — `git commit -m` is NOT exempt, and
  neither is `--amend -m` (with `-m` the hook sees `COMMIT_SOURCE=message`
  and overwrites). To set a real message: commit, then bypass the hook for
  the amend:
  `git -c core.hooksPath=/dev/null commit --amend -m "<type>(<scope>): <desc>"`.
  (History shows `type(main): message` commits from `-m`-only flows.)
- `post-commit` clears `user.checkin` marks from committed files.

### Pre-commit policies

1. *Authorization* — every staged **added/copied/modified** file needs xattr
   `user.checkin=1`; mark first: `mark-for-commit <file> …`, then
   `git commit`. Deletions and rename source paths need **no** marks —
   `mark-for-commit` prints `✗ Not found` for them and that is harmless.
   The one-liner for a staged set:
   `git diff --cached --name-only | xargs mark-for-commit`.
2. *Annotations* — staged sources containing `@WORKING @FIXME @QUESTION
   @VERIFY` reject the commit (`@TODO @HACK @WORKAROUND` warn;
   `@TECH-DEBT @REFACTOR @OPTIMIZE @RATIONALE @NOTE` are informational).
   Applies only to the source patterns in `annotations.conf` (`.py`, `.js`,
   `.html`, `.css`, `.yaml`, …) — **`.md` files are not inspected**, so docs
   may mention the tokens verbatim. Fix or reword blockers before staging.
3. *Encoding* — default policy: staged text files must be UTF-8, no BOM, LF
   line endings (`dos2unix <file>` fixes CRLF). A machine-local override,
   `~/configs/global/git/hooks/.local` (`ENCODING=<value>`, git-ignored,
   never commit it), replaces the default **for every repo on that machine**.
   Gotcha: if valid UTF-8 files are rejected with *"Invalid encoding
   (expected ISO-8859-1 …)"*, the `.local` override on this machine is not
   UTF-8 — set `ENCODING=UTF-8` in that file (manually) before committing.

### Commit workflow (step by step)

1. *Inspect* — `git status`, `git diff`, `git log --oneline -5`; stage only
   intended files (`git add <paths>`), never blanket `git add .`.
2. *Authorize* — `git diff --cached --name-only | xargs mark-for-commit`
   (unmarked added/modified files reject the commit; deletions are exempt).
3. *Pre-flight* — annotation blockers and encoding: fix or reword before
   staging; UTF-8, no BOM, LF.
4. *Commit* — `git commit -m "wip"` is acceptable at this step because the
   hook rewrites the message anyway.
5. *Set the real message* — `git -c core.hooksPath=/dev/null commit
   --amend -m "<type>(<scope>): <desc>"` (bypass the hook: a plain
   `--amend -m` is rewritten too). Verify with `git log --oneline -1`
   that the message survived; never leave a hook-rewritten
   `type(main): wip` behind.
6. *Cleanup* — post-commit clears the xattr marks automatically; re-verify
   the diff after any structural moves.

- **Commit message:** `<type>(<optional scope>): <description>`; type is one of
  `feat | fix | docs | style | refactor | test | chore` (see `guideline.md`).
- Keep commits scoped; re-verify after structural moves (see checklist).

### Pushing — push and handle submodules

Pushing Autoregia means pushing its submodules too. Before pushing `main`:

1. Inspect every submodule — `git submodule status`. A `+` prefix means the
   working tree is ahead of the parent gitlink; a `-` means it is not
   initialised.
2. For each submodule with local commits ahead of its remote, check out its
   branch, finish any in-progress operation (e.g. an unfinished rebase) and
   push it to its remote first. The parent build checks out submodules
   recursively, so a gitlink pointing at an unpushed commit will fail CI.
3. Commit the updated gitlink in the parent. The authorization hook rejects
   `mark-for-commit` on a submodule path (`✗ Not found`), so bypass the hooks
   for this commit:
   `git add projects/<id> && git -c core.hooksPath=/dev/null commit -m "<type>(submodules): <desc>"`.
4. Verify `git submodule status` lists the exact recorded commits with no `+`
   or `-` prefix, then push the parent.

## Post-change checklist

1. `make run` → all mounts return 200,
   `/api/` lists the expected sub-systems, `0` tracebacks in the log.
2. `make test` (with the `env/` venv active) → currently **601 passed**
   (the two host/date-dependent ACMS tests and the ATE static-mount tests are
   skipped only in environments without Docker, the expected host state or
   the fin-research submodule).
3. `make deploy-autoregia` → curl the mount matrix on the container port
   (`AUTOREGIA_PORT` in `.env`); check `docker logs autoregia` for tracebacks.
   Use `make deploy-cluster` when the test needs the full declared cluster.
4. For dashboard changes, run the WOS dashboard audit against the dev server
   (`AUTOREGIA_AUDIT_URL=http://127.0.0.1:8090 python3 app/support/tools/ui_audit.py --check --views --only wos#dashboard`),
   then load `/wos/#dashboard` at 1440px with a fresh cache-buster: six stat
   cards, the oxford-tint hero, the gold Highlighted card and Key Insights
   lead, neutral charts, and the Needs attention queue.
5. For external-project changes, run the market-research browser/axe audit
   (`AUTOREGIA_AUDIT_URL=http://127.0.0.1:8090 python3 app/support/tools/ui_audit.py --check --axe --widths 320,390,768,1024,1280,1440 --only market-research,market-research-toolbox,market-research-research,market-research-systems,market-research-wprs,market-research-observability,market-research-datasets,market-research-security-space,market-research-ftb,market-research-economics,market-research-ta-toolbox,market-research-firm,market-research-firm-method,market-research-firm-analysis,market-research-ontographia,market-research-references,market-research-docs,market-research-literature,market-research-spectral,market-research-smoothing,market-research-filing,market-research-pattern-hs,market-research-pattern-harmonic,market-research-pattern-gap,market-research-simulation,market-research-terminology,market-research-qa`);
   the submodule must be committed and the parent gitlink updated.
6. Update `README.md` tree/links if the layout changed.
