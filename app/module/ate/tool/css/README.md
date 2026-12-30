# CSS — Computation Scheduling System

The Computation Scheduling System: recurring or manual schedules, run history,
audit, and visibility into what ran and when.

Mounted at `/ate/tool/css/`.

## Model

A **schedule** is an allowlisted target plus an interval schedule:

```json
{
  "id": "wos-poll-gen",
  "target": "WosPollGen",
  "schedule": {"kind": "interval", "every_s": 60},
  "enabled": true
}
```

A **run** is one execution, recorded in `css`:

```text
JRUN-...  schedule_id  target  status  started/ended  duration  result/error
```

Every mutation and every run has an **audit** entry.

## Targets

Targets are registered Python callables in `targets.py`, never arbitrary shell
commands.

Current seeded schedule:

| Schedule | Target | Interval |
|---|---|---|
| `WosPollGen` | `WosPollGen` | 60s |
| `WosIvs` | `WosIvs` | 30s |
| `WosEnrich` | `WosEnrich` | 60s |

`WosPollGen` generates a `wos-poll` CTES task for every due WOS source. WOS does the
ingest and cursor update via CTES callbacks. IVS is event-driven: ingest sends
the exact new observation IDs to the `wos-ivs` task. `WosIvs` is a chunk feeder
for backlog/repair: it asks WOS for a bounded set of missing IDs and submits one
task, and skips while a projection is already active. It does not recompute the
whole archive. A full rebuild remains explicit in WOS.

`WosEnrich` is the same bounded-feeder shape: it asks WOS for a chunk of
observations missing presentation enrichment and submits one `wos-enrich` task.
The task writes per-observation `ENRICH-<OBS-id>` sidecars plus a metadata-only
`ENRICH-index`; the raw observations are untouched.

## Scheduler

- one in-process thread;
- due schedules are leased before execution;
- failures back off exponentially up to one hour;
- schedule runs are retained (latest 200);
- audit entries are retained for `CSS_RETENTION_DAYS` (default 3 days, 1–365),
  purged hourly by a `css-retention` leader in `_purge` batches.

The scheduler starts in the Flask reloader child (or when
`CSS_SCHEDULER_ALWAYS=1`). Set `CSS_SCHEDULER=0` to disable it.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/schedules` | schedules and next-run state |
| GET | `/api/schedules/<id>` | schedule + runs + audit |
| PATCH | `/api/schedules/<id>` | enable/pause, interval, run-now |
| POST | `/api/schedules/<id>/run` | manual run |
| GET | `/api/runs` | run history |
| GET | `/api/audit` | all schedule audit |
| GET | `/api/self` | scheduler/schedule summary |

## UI

`/ate/tool/css/` shows the schedule ledger; each schedule opens Overview and Run history; every run opens its own audit view with the run facts, schedule link, CTES task link and audit trail.
