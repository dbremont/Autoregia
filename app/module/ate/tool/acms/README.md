# ACMS — Cluster Monitoring System

Cluster observability for the toolbox. ACMS watches a **declared** set of
nodes — Autoregia, CouchDB, Redis, Nitter (+ its Redis) and Redlib — and turns
their state into one verdict per node, root-cause incidents, availability
counters and an audit trail.

Mounted at `/ate/tool/acms/`. Read-only with respect to everything it
watches. Full design: [spec/acms/spec.md](../../../../spec/acms/spec.md).

## The cluster

| Layer | File | What it does |
| --- | --- | --- |
| Docker | `docker_view.py` | Read-only container state + stats through `ACMS_DOCKER_SOCKET`. Whitelisted fields; `Config.Env` is never read; no mutations. |
| Services | `probes.py` | `http`, `system`, `tcp`, `couchdb`, `redis`, `filesystem`, `gauge` — `{ok, degraded, skip, latency_ms, detail, error}`. |
| Arithmetic | `nodes.py` | Container verdicts, service-worst, dependency degradation, cluster posture. Pure functions. |
| Engine | `engine.py` | Three loops (sampler, checker, cluster), status machine, incidents, suppression, availability, hourly rollups. |
| API + seed | `server.py` | Flask routes, node/check CRUD, cluster payload, seed bootstrap. |

Node status is `reported = worst(own, checks)` where
`own = worst(container, dependencies)`. Incidents follow `own`: a failing
container opens **one** node incident and collapses its child check incidents
(`caused_by`); a down dependency degrades its dependents.

## Storage (`acms` DB)

| `type` | Holds | Retention |
| --- | --- | --- |
| `node` | declaration + container state + stats + own/reported status | durable |
| `target` | one check (kind, spec, thresholds, `node`, last verdict) | durable |
| `probe` | one node or check reading (`PRB-<id>-<ms>`) | last N per entity (120) |
| `incident` | open/resolved, severity, hits, ack, `caused_by` | durable |
| `availability` | per-entity per-day counters | `rollup_days` |
| `metric_rollup` | per metric per hour, minute → `[avg, min, max]` | `rollup_days` |
| `audit` | node/check/incident/settings mutations | durable |

Fine-grained series live in memory for one hour; history beyond that is the
hourly rollups. A monitor must not be the reason the disk fills.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `sample_interval_s` | 10 | Resource sampling cadence |
| `node_interval_s` | 20 | Node evaluation cadence |
| `probe_history` | 120 | Probes kept per entity |
| `rollup_days` | 7 | Rollup / availability retention |
| `disk_paths` | root + repo | Mounts charted as `disk.<alias>.*` |

Environment: `ACMS_DOCKER_SOCKET` (read-only socket; absent → service-only
mode), `ACMS_BASE_URL` (defaults to `http://127.0.0.1:$AUTOREGIA_PORT`),
`ACMS_MONITOR=0` disables all three loops (always off under pytest).

## Run

```sh
python3 app/module/ate/tool/acms/server.py   # standalone, port 5030
env/bin/python -m pytest app/module/ate/tool/acms/test_acms.py
```

The engine, node arithmetic, probes and suppression are tested offline with an
injected in-memory store and a fake Docker view; the API tests skip when
CouchDB is unreachable.
