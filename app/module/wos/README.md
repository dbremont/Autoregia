# WOS — World Observation System

> WOS is the **World Observation System** — the Autoregia
> **perception** sub-system that collects what *other agents* say about the world
> from free, no-auth public feeds and persists each item in **CouchDB** (db
> `wos`) as an `observational` event — the [AGS](/about.html#elements) `observational` event-type
> defined as *"a reading the agent actively takes."*

> It is the **external-world sense organ** of the agent. Where the
> [MAD](../mad/) records *internal* events (what the agent itself does, thinks,
> decides), WOS records *external* events (what other agents publish about the
> world). Together they feed the Situation Model.

```
MAD  ←  internal events    (the agent's own states)
WOS ←  external events    (what HN, Reddit, Mastodon, GDELT, Lobsters say)
```

## Relation to Autoregia

- **Parent:** [Autoregia](../README.md) — a Personal Viable System Model (PVSM).
- **Role:** **external-world perception** — the input surface that scans the
  environment so the rest of the system can synthesize, anticipate, and adapt.
- **Loop stage:** **Perception** (restricted to the *external* half of the
  `World = (External, Internal)` boundary).
- **VSM level:** **System 4 – Intelligence** (environment scanning).
- **Complement:** [MAD](../mad/) — the *internal*-events recording system.
- **Specification:** see [`spec/wos/spec.md`](../spec/wos/spec.md) for the
  conceptual foundations, data model, evaluation, and decisions.

## Sources (all free, no paid keys)

| Source | Feed | Auth | `query` meaning |
|---|---|---|---|
| **Hacker News** | Algolia `/search_by_date` | none | search string (comments) |
| **Lobsters** | `/newest.json`, `/t/<tag>.json` | none | keyword, or `t:<tag>` for a tag feed |
| **Reddit** | `/r/<sub>/.rss` | none | subreddit (`worldnews` or `r/worldnews`) |
| **Redlib** | local `/r/<sub>.rss?sort=new` | none | subreddit (`selfhosted` or `r/selfhosted`) |
| **Mastodon** | `/api/v1/timelines/tag/<tag>` | none (token optional) | hashtag (`AI` or `#AI`) |
| **GDELT** | DOC 2.0 `artlist` | none | news query (e.g. `artificial intelligence`) |
| **Nitter** | `/<handle>/rss` (multi-instance) | none | Twitter/X handle (`teortexasTex` or `@teortexasTex`) |
| **arXiv** | Atom API `export.arxiv.org/api/query` | none (1 req / 3 s enforced) | arXiv search syntax (`cat:cs.LG`, `all:scaling laws`) |
| **OpenAlex** | Graph API `/works` | none (`mailto` polite pool via `WOS_CONTACT_EMAIL`) | free-text search (`large language models`) |
| **Crossref** | REST `/works` | none (`mailto` polite pool) | free-text search (`economics machine learning`) |
| **bioRxiv** | `api.biorxiv.org/details/…` date cursor | none | `all`, or a title/category substring filter |
| **RSS (generic)** | any RSS/Atom feed URL | none | full feed URL (Nature, NBER, any journal) |

> **Twitter/X via Nitter mirrors.** The official X API has no realistic free
> read tier, so WOS goes through community-run Nitter instances (env
> `WOS_NITTER_INSTANCES`; normalized primary set: `nitter.net`,
> `nitter.click`, `xcancel.com`). The source tries each configured instance
> and skips failures, so a healthy mirror keeps the sense organ operational.
> Click-through `native_url`s are rewritten to `twitter.com`. The watched
> sources live in the seed file
> [`config/seed.json`](config/seed.json) (181 poll specs; policy spec:
> [`spec/wos/policy.md`](../../../spec/wos/policy.md)). Topic assignment does
> **not** happen at collection time — observations are stored unclassified;
> that is the downstream processing pipeline's job.
>
> Each poll spec also carries a `notify` flag (default `true`), edited from
> Settings → Poll specs. Setting it off excludes that source's observations
> from the World Observation mini-app inbox and unread badge without pausing
> collection.

## Information Value Score (IVS)

Every observation can carry an **Information Value Score** — a 0–100 reading
of how much new, specific, supported and analytically useful information it
contains.  The nine dimensions and their weights live in
[`ivs.py`](ivs.py).

| Band | Score | Meaning |
|---|---:|---|
| Empty | 0–10 | Reaction, noise, or no substantive information |
| Minimal | 11–25 | Very little new or useful content |
| Low | 26–40 | Some signal, mostly generic |
| Moderate | 41–60 | Useful, but not exceptional |
| High | 61–75 | Strong evidence, explanation, or novelty |
| Very high | 76–90 | Dense, original, or highly explanatory |
| Exceptional | 91–100 | Outstanding information value |

The observation stream filters by these discrete bands and can sort by score.

IVS is a **projection**, not an ingest field:

- `POST /api/ingest` stores the raw observation and sends the **exact fresh
  IDs** to a `wos-ivs` task in CTES (no scoring in the WOS process, no archive
  scan).
- `wos-ivs` reads only those IDs, scores them, and merges their entries into
  `IVS-current`.
- `/api/observations` and `/api/search` join the projection into the reader
  payload. `/api/search?sort=ivs` orders by score, `min_ivs=60` filters, and
  `/api/ivs` reports coverage. `/api/ivs/recompute` queues a rebuild.
- The Observation surface (`#observation`, with `#search` as a legacy alias)
  shows the score in each row and offers an IVS order toggle; the modal keeps
  the decomposition out and shows only the enriched reading body.
- The CSS `WosIvs` feeder enqueues bounded chunks of missing IDs and waits for
  the active projection to finish. It never recomputes the whole archive.
  A full rebuild is explicit (`POST /api/ivs/recompute`).

The scorer optionally reuses the same static embedding model as the semantic
atlas (`potion-base-8M`) through a direct loader in the task subprocess; when
the model is unavailable it falls back to lexical features.  The benchmark
lives in [`data/ivs-benchmark.json`](data/ivs-benchmark.json) and is evaluated
with `make ivs-eval`.

## Observation enrichment

Raw observations are immutable. A CSS schedule sends bounded observation ID
batches to the CTES `wos-enrich` task. The task trims whitespace, collapses
repeated blank lines and extracts links into per-observation
`ENRICH-<OBS-id>` sidecars, tracked by a small `ENRICH-index` document (IDs
and source hashes only). WOS attaches `clean_body` and `links` to reader
responses. The modal never cleans or parses text itself.

## Architecture

```
wos/
├── server.py          Flask API + CouchDB persistence (owns the `wos` db)
├── poll_gen.py        poll-task generator (CSS schedule WosPollGen)
├── poll_task.py       canonical wos-poll CTES submission body (emitter wos)
├── analytics.py       pure sense-making aggregations over the corpus
├── links.py           read-time reader click-through policy (Nitter, not X)
├── ctes_client.py    submit/read heavy WOS jobs through the CTES queue
├── ivs.py             Information Value Score scorer (CTES subprocess only)
├── ivs_projection.py  read/join the IVS-current sidecar + enqueue the task
├── ivs_embed.py       optional direct potion loader (no model2vec wrapper)
├── ivs_cli.py         benchmark eval and host-side rebuild CLI
├── enrich.py          presentation-only whitespace/link enrichment
├── enrich_projection.py read/join the asynchronous enrichment sidecar
├── clustering.py      batch semantic clustering (embeddings / lexical)
├── sources/
│   ├── base.py        Observation dataclass, Source protocol
│   ├── http_util.py   get_json / get_feed / time + html helpers, UA
│   ├── hackernews.py  lobsters.py  reddit_rss.py  redlib.py  mastodon.py  gdelt.py  nitter.py
├── config/seed.json   the poll specs (the watched sources — data, not code)
├── data/vader.json  stopwords-en.json   lexicons for tone analysis
└── static/index.html       minimal viewer
```

Two primary document kinds share the `wos` CouchDB database, discriminated by
`doc_type`:

- `observation` — one collected item (`event_type: "observational"`)
- `state` — per-source poll cursor (`last_fetched_ms`, `last_observed_ms`, …)

Derived projections live in the same database: `IVS-current`, `CLUSTERS-current`,
`SEMANTIC-current`, `ROLL-*`, and the enrichment sidecars — `ENRICH-<OBS-id>`
per observation plus the metadata-only `ENRICH-index`.

The watched sources are **not** documents: the server reads them from
`config/seed.json` (re-read on every `/api/sources` call).

Only the server process touches CouchDB. The CSS scheduler runs the
`wos-poll-gen` job (`WosPollGen`); it emits one `wos-poll` task per due source
to CTES. CTES fetches, writes observations back via `/api/ingest`, and posts
the cursor/result via `/api/poll/result`. Manual Poll buttons build the same
task through `poll_task.py` (emitter `wos`, label `trigger=manual`).

## Run

```bash
python3 app.py                 # unified server (mounts /wos/)
# open http://localhost:8080/wos/
# polling is scheduled by CSS (/ate/tool/css/); no host daemon needed
```

CouchDB must be reachable (`COUCHDB_URL` / `COUCHDB_USER` / `COUCHDB_PASSWORD`,
defaults `http://localhost:5984` / `admin` / `admin`).

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/wos/api/health` | store status |
| GET | `/wos/api/sources` | the configured poll specs (`?enabled=true` to filter) |
| GET | `/wos/api/source-types` | registered source kinds + default intervals |
| GET | `/wos/api/observations?source=&since_ms=&q=&limit=` | read stream (legacy full-scan) |
| GET | `/wos/api/search?q=&source=&cluster=&since_ms=&sort=&limit=` | search — executes inside CouchDB (ddoc views + Mango) |
| GET | `/wos/api/semantic?hours=` | whole-corpus semantic atlas clipped to a range (points, regions, evolution, insights) |
| POST | `/wos/api/semantic/recompute` | rebuild the atlas (static embeddings → k-means → PCA; host deps) |
| GET | `/wos/api/highlights?limit=` | observations the reader flagged as highlighted, newest first |
| POST | `/wos/api/observations/<id>/highlight` | set `{"highlighted": true\|false}` on one observation |
| GET | `/wos/api/notifications?limit=&offset=` | newest unread observations, derived from `NOTIFY-STATE`; per-source `notify` mutes excluded; paged (`has_more`, `next_offset`) |
| POST | `/wos/api/notifications/seen` | mark `{"ids": [...]}` or `{"all": true}` as seen |
| POST | `/wos/api/ingest` | write observations (CTES poll task → store) |
| GET / POST | `/wos/api/state` | poll cursors |
| POST | `/wos/api/poll` | `{"id": "...", "force": false}` enqueue a CTES `wos-poll` task |
| POST | `/wos/api/sources/<id>/poll` | enqueue a CTES `wos-poll` task for one spec |
| POST | `/wos/api/poll/result` | CTES callback: update the source cursor/history |
| GET | `/wos/api/dashboard/stats` | counts by source |
| GET | `/wos/api/enrich` | enrichment coverage (observations, enriched, pending) |

> **Search & collection.** Polling is executed by CTES `wos-poll` tasks; WOS only schedules and stores. `/api/search` runs entirely in CouchDB: a design
> doc (`wos-search` — views `by_time` / `by_source` / `by_type` /
> `highlighted` / `token`)
> and Mango indexes are created idempotently at startup, so queries never
> scan in Python. Collection is **manual** today (poll buttons / `POST
> /api/poll`) and bound by the rules in
> [`spec/wos/collection.md`](../../../spec/wos/collection.md); the target
> automation design lives in
> [`spec/wos/automation.md`](../../../spec/wos/automation.md).

## Configuration

| Env | Default | |
|---|---|---|
| `COUCHDB_URL` / `COUCHDB_USER` / `COUCHDB_PASSWORD` | `localhost:5984` / `admin` / `admin` | shared store |
| `COUCHDB_DB_PREFIX` | `""` | prepend to every db name (e.g. `dev_`) |
| `WOS_BASE_URL` | `http://localhost:8080/wos` | poll generator → server |
| `WOS_MASTODON_INSTANCES` | `mastodon.social,fosstodon.org,hachyderm.io` | comma list |
| `WOS_MASTODON_ACCESS_TOKEN` | _(empty)_ | optional, for instances that require auth |
| `WOS_NITTER_INSTANCES` | `nitter.net,nitter.click,xcancel.com` | comma list; `config/seed.json` `settings.nitter_instances` seeds it, env wins |
| `WOS_REDLIB_URL` | `http://127.0.0.1:8096` | local Redlib RSS base (`ops/redlib`) |
| `WOS_REDLIB_INSTANCES` | local + `https://redlib.hbubli.cc` | comma list; local first, public fallback |
| `WOS_CTES_URL` | `http://127.0.0.1:8088/ate/tool/ctes` | CTES target for poll tasks |
| `WOS_SELF_URL` | `http://127.0.0.1:8088/wos` | callback base for poll results |
| `CTES_CALLBACK_SECRET` | _(empty)_ | optional shared HMAC secret for CTES callbacks |
| `WOS_SOURCES_FILE` | `app/module/wos/config/seed.json` | seed file override (poll specs); see `spec/wos/policy.md` |
| `WOS_USER_AGENT` | _(browser-like)_ | override the HTTP User-Agent |

## Tests

```bash
python3 -m pytest wos/test_wos.py -v
```

Uses an isolated `wos_test_` CouchDB prefix; source modules are tested offline
by mocking the HTTP helpers.

## References

- [WOS — specification](../spec/wos/spec.md) — conceptual foundations, data model, evaluation, decisions.
- [Autoregia](../README.md) — workspace overview & VSM mapping.
- [MAD — spec](../spec/mad/spec.md) — the *internal*-events complement.
- [AGS](/about.html#elements) — origin of the `observational` event type.
- [Autoregia UI Specification](../spec/ui.spec) — canonical UI standard.
- [Personal Viable System Model (PVSM)](https://app.notion.com/p/Personal-Viable-System-Model-PVSM-2bcc0f5171ec80878d83d041ea5723f6?source=copy_link)
