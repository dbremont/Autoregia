# WOS Seed — the poll-specs file

This is the policy specification for **`app/module/wos/config/seed.json`**:
the file that defines what WOS polls. It lives inside the module (next to the
code it configures) and is **committed** — curating what the agent observes is
a data edit, not a code edit.

Status: **adopted** (2026-09, revised 2026-09-16). Companion to
[`spec.md`](spec.md), [`collection.md`](collection.md) (collection etiquette)
and [`../../app/module/wos/README.md`](../../app/module/wos/README.md).

## Purpose

- One human-editable registry of the sources WOS watches (today: mostly
  Nitter handles plus paper/RSS feeds; anything in `SOURCE_REGISTRY`).
- The file is the **shipped default** for the poll set. The server reads it
  directly and then applies the runtime override layer (see *Runtime
  overrides* below); a spec is never written back into this file.
- **No topic semantics.** A spec is a plain poll instruction; classifying
  observations into topics belongs to the downstream processing pipeline.

## Location & resolution

WOS resolves the file in this order (first hit wins):

1. `WOS_SOURCES_FILE` env var — a path (used by the test suite).
2. `app/module/wos/config/seed.json` — the canonical file, **committed**.

The server re-reads the file on every `/api/sources` (and once at import for
`settings`); edits take effect without restarting, no sync step needed.

## Runtime overrides

The file is a *fixture*: a running WOS lets you add, pause, re-cadence or
remove a source without editing it. Those changes live in the `wos` CouchDB:

| Document | Holds | Written by |
| --- | --- | --- |
| `SPEC-OVERRIDES` | `{spec_id: {source?, query?, interval_s?, enabled?}}`, or `{"deleted": true}` for a tombstone | `POST/PATCH/DELETE /api/sources` |
| `SETTINGS` | adapter settings — currently `nitter_instances` | `PATCH /api/settings` |

**Precedence: seed file → environment → database.** `GET /api/sources`
reports the winning layer per spec as `origin` (`seed` | `db`), and
`GET /api/settings` does the same per key (`seed` | `env` | `db`).

Consequences worth knowing:

- Removing a spec that ships here writes a **tombstone**, so a container
  rebuild cannot resurrect it. Only specs added through the API (never in this
  file) are deleted outright.
- The environment still wins over the file for the instance list
  (`WOS_NITTER_INSTANCES`), because an operator's `.env` is an explicit
  deployment decision; the database wins over both so the UI can override a
  deployment without a restart.
- To reset the runtime layer, delete the two documents (or drop the DB): the
  next read falls back to this file.

## Schema

```jsonc
{
  "version": 1,
  "updated_at": "2026-09-16T00:00:00Z",
  "description": "…",
  "settings": {
    // ordered by reliability; first entry is the primary mirror.
    // Precedence: WOS_NITTER_INSTANCES env > this list > code default.
    "nitter_instances": ["nitter.net", "nitter.click", "xcancel.com"]
  },
  "sources": [
    {
      "id": "nitter-karpathy",       // stable key: <source>-<query>; drives STATE-<id>
      "source": "nitter",
      "query": "karpathy",           // handle without @ (semantics per source kind)
      "interval_s": 0,               // 0 → source default (1800 s for nitter)
      "enabled": true
    }
  ]
}
```

Query semantics per source kind: free-text search (hackernews, lobsters,
gdelt, crossref, openalex), subreddit (reddit/redlib), hashtag (mastodon), X handle
(nitter), full feed URL (rss), arXiv API syntax (arxiv), `all` or substring
filter (biorxiv).

## Semantics

- The file is **actual configuration**, not desired state to reconcile: the
  poll generator scans `GET /api/sources?enabled=true` and polls by `id`.
- `enabled: false` specs stay listed but are not swept (paused, not forgotten).
- The nitter instance list under `settings` feeds `WOS_NITTER_INSTANCES`
  (env wins) so mirror ordering is data, not code.
- Observations carry **no** topic tags; poll cursors (`STATE-<id>`) key on the
  spec `id`.

## Editing rules

- Adding a source: append a spec following the schema; keep
  `id` = `<source>-<query>` and make it unique.
- Retiring a source: remove it from the file (the server picks it up on the
  next `/api/sources` read; its `STATE-` cursor may linger harmlessly).
- Reordering `settings.nitter_instances` is allowed; keep the most reliable
  mirror first.
- Update `updated_at`; keep JSON valid (`python3 -m json.tool`).

## Operations notes

- Sources must remain **free and no-auth** (spec.md, Decision 3). Nitter
  mirrors come and go; the canonical list of live instances is maintained by
  the community at the *shitter* wiki (codeberg.org/mv12star/shitter/wiki/
  Instances), with uptime at status.d420.de — check them when polls start
  failing. The shipped list is the 2026-09-16 normalized set:
  `nitter.net`, `nitter.click`, `xcancel.com`.
- Polls execute inside CTES worker subprocesses, which run on the compose
  network with their own environment. They ingest to
  `WOS_BASE_URL`/`WOS_SELF_URL` (`http://autoregia:8080/wos` in the cluster)
  and need `WOS_NITTER_INSTANCES` (plus `WOS_REDLIB_INSTANCES`/`WOS_REDLIB_URL`)
  on the worker; host-loopback values like `127.0.0.1:8095` only work for
  host processes, while `http://nitter:8080` is the service address. Nitter is
  a failover pool: a failed mirror or a `bozo` non-feed body with no entries is
  skipped if another mirror returns a valid feed. If **all** instances fail,
  the poll raises (cursor `error_count`/`last_error`, health `failing`) rather
  than reporting a false `healthy` poll with `fetched: 0`. A valid empty feed
  remains a successful zero-item poll.
- Politeness: the nitter source defaults to a 1800 s interval; keep
  `interval_s: 0` unless a source asks otherwise.
- Tweet `native_url`s are rewritten to `twitter.com/…/status/…`, so stored
  observations stay mirror-independent.
