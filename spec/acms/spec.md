# Cluster Monitoring System

> This document establishes the conceptual foundations and the implemented
> design of the **Cluster Monitoring System (ACMS)** — the
> observability surface of the **cluster** the Personal
> Viable System Model runs on.

> Within the PVSM, ACMS is a tool of the **Agent Toolbox Ecosystem (ATE)**,
> mounted at `/ate/tool/acms/`. It is the substrate counterpart of
> [The Loop](../../app/module/loop/): the Loop composes the meaning of the
> whole control loop; ACMS reports whether the machines and services
> underneath it are doing their job.

Status: **implemented — cluster model live.** The declared cluster
(Autoregia, CouchDB, optional Redis, optional Nitter + Nitter's Redis, optional
Redlib, and the no-container Market Research mount) is read through a
read-only Docker socket and probed through each service's own API. Node
verdicts aggregate container state, child checks and dependencies; one root
cause opens one incident.

## Formulation

### The unit of observation is the node

A personal system that runs on one machine does not fail as a machine. It
fails as a **cluster of cooperating nodes**: the application container, the
document store, the cache, the mirrors that feed the world pipeline. Each
node is three things at once:

1. a **container** — running, healthy, restarted how many times;
2. a **service** — the checks that belong to it (mounts, databases, queue);
3. a **dependency** — the nodes it needs in order to work.

Observing any one of those alone produces a familiar lie: "all services up"
while a container crash-loops, or "container healthy" while its database is
unreachable. ACMS observes all three and reports one verdict per node.

### Cluster membership is declared

The cluster is not "every container on the host". It is the explicit set in
`data/seed.json`: `node-autoregia`, `node-couchdb`, `node-redis`,
`node-nitter`, `node-nitter-redis`, `node-redlib`, `node-market-research`.
Redis, Nitter, Nitter's Redis and Redlib are optional members: they are
observed when present and excluded from the required posture. Market Research
has no container — it is static content served by Autoregia — so its verdict
is its mount check plus the `node-autoregia` dependency. Other containers are
visible to the Docker engine and deliberately ignored; the dashboard names
them as *unmanaged* so the omission is a decision, not an oversight.
`epistecnica` is outside this cluster.

### One root cause, one incident

A container restart must not open twelve incidents for the twelve checks it
takes down. When a node's **own** health fails (its container or a
dependency), ACMS opens a single node incident and **collapses** the
symptoms under it: child incidents carry `caused_by` and stop appearing in
the register. A down dependency **degrades** its dependents — nitter without
its Redis is degraded, never failed.

Child checks still decide the node's reported status (a failing check makes
the node read degraded or down), but they never keep a node incident open:
the node's own health is what explains a symptom. When the container
recovers, the symptom re-surfaces instead of staying hidden.

## Model

All state lives in one CouchDB database (`acms`), discriminated by `type`.

| Type | Holds | Lifetime |
| --- | --- | --- |
| `node` | declaration (role, container, required, depends_on), last container state, stats, own and reported status | durable |
| `target` | one check: kind, interval, spec, thresholds, `node`, last verdict | until deleted |
| `probe` | one reading of a node or check: status, detail, error, trigger | last N per entity |
| `incident` | node or check incident; `caused_by` when collapsed; ack; duration | durable |
| `availability` | per-entity, per-day counters and latency sums | `rollup_days` |
| `metric_rollup` | per metric per hour: each completed minute as `[avg, min, max]` | `rollup_days` |
| `audit` | node, check, incident and settings mutations | durable |

### Node verdicts

```
own      = worst(container, dependencies)      # the node's integrity
reported = worst(own, child checks)            # what the node reports
```

Container states map to: `running+healthy → up`, `running+healthycheck
starting → degraded`, `running+unhealthy → down`, `restarting/exited/dead →
down`, `created/paused → unknown`, absent with a live engine → `down`, absent
without a socket → `unknown`.

Incidents follow `own`. Damping: down opens immediately, recovery needs two
consecutive good readings. A down dependency degrades, never fails.

### Probe kinds (the service half)

| Kind | Answers |
| --- | --- |
| `http` | URL answers with an expected status; optional JSON pointer assertion. |
| `system` | An HTTP body satisfies declared expectations (a sibling's `/api/self`). |
| `tcp` | `host:port` accepts a connection. |
| `couchdb` | CouchDB is up; the listed databases exist; doc count and on-disk size. |
| `redis` | Redis answers; memory, clients, queue depths. |
| `filesystem` | Path exists, writable when asked, free space above threshold. |
| `gauge` | A sampled metric is within `warn`/`alert` bounds (disk, memory, CPU, swap). |

## The Docker plane

`docker_view.py` is the entire window onto the engine:

- container list → `State.Status`, `State.Health.Status`, `RestartCount`,
  `StartedAt`, image and image id, exit code, error
- per-node stats → CPU %, memory (minus cache) and limit, net rx/tx, pids
- **whitelisted fields only** — `Config.Env` is never read, because on this
  host it carries the CouchDB password and the Google OAuth secret
- **no mutations** — no start, stop, restart, exec or remove call exists
- no socket → `unknown` with a reason; service checks still decide the node

Caching: container list 5 s, stats 12 s (one non-streaming stats call costs
about a second, so the cluster loop samples rather than hammers).

## Retention

Fine-grained series live in memory for an hour; each completed minute folds
into one CouchDB document per metric per hour. Raw probes are pruned per
entity; incidents are durable. A monitor sharing the disk it watches must not
be the reason that disk fills.

## API

```
GET    /api/cluster                    posture, nodes, dependencies, docker view, attention
POST   /api/cluster/check              evaluate every node now
GET    /api/nodes                      the register (with container state + stats)
GET    /api/nodes/<id>                 facts, checks, node checks, series, incidents, audit
PATCH  /api/nodes/<id>                 required / enabled / interval / name
POST   /api/nodes/<id>/check           evaluate one node now
GET    /api/nodes/<id>/series          1h CPU/memory samples
GET    /api/targets[?node=<id>]        checks, optionally scoped to a node
GET    /api/self                       monitor, nodes, checks, incidents, storage
GET    /api/metrics                    catalogue, latest values, 1h series
GET    /api/metrics/<key>/series       1h (memory) · 24h / 7d (rollups)
GET    /api/resources                  disks, container, top processes, rates
GET    /api/incidents[?state=&include_suppressed=&unacked=]   register
POST   /api/incidents/<id>/ack         acknowledge one incident
POST   /api/incidents/ack              acknowledge `{"ids": [...]}` or `{"all": true}`
GET    /api/audit                      the trail
GET/PATCH /api/settings                sampling, node cadence, retention, disk paths
```

## Boundaries

- **Not the control loop.** The Loop composes the meaning of the PVSM; ACMS
  reports the substrate.
- **Not an orchestrator.** Container access is read-only; no action endpoint
  exists, by design. A later phase may add an explicit restart action behind
  a confirmation — it is not part of this one.
- **Not a log store.** Probe evidence, container samples and hourly rollups.
- **Not a cluster scheduler.** CouchDB's own `_membership` (phase B) describes
  a CouchDB cluster; ACMS treats each system as one node in the Autoregia
  cluster.
