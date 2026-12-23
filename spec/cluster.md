# Autoregia Cluster

> This document defines the deployment unit, the declared cluster, and the
> execution profiles CTES is allowed to use. It is deliberately narrower than
> the rest of Autoregia: a personal system runs on one machine, and an
> app-only deploy must stay small.

Status: **cluster and app-only scopes implemented.** The cluster stack is
[`ops/cluster/compose.yml`](../ops/cluster/compose.yml); the CTES worker entry
point is [`worker.py`](../app/module/ate/tool/ctes/worker.py); the optional
warm runtime image is [`Dockerfile.ctes-runtime`](../Dockerfile.ctes-runtime).
The isolated runner (per-run containers through a Docker socket) is a later
profile, not part of the cluster deploy.

## The unit of deployment

Autoregia is one application image. The cluster is the set of services that
image needs, plus the optional mirrors that feed WOS.

| Service | Kind | Required in cluster | Notes |
| --- | --- | --- | --- |
| `autoregia` | container | yes | Flask app, all mounts, static Market Research; cluster mode hands CTES queue work to `ctes-worker` |
| `couchdb` | container | yes | internal `couchdb:5984`; the document store for every system |
| `redis` | container | no | PKTS/PWTS queue broker; ingest persists before enqueue |
| `nitter` | container | no | private X/Twitter mirror; WOS has public fallbacks |
| `nitter-redis` | container | no | Nitter's session/timeline cache |
| `redlib` | container | no | private Reddit mirror; WOS has public fallbacks |
| `market-research` | **no container** | yes | static submodule served read-only at `/ate/tool/market-research/` |
| `ctes-worker` | container | yes | drains the CouchDB queue; same app image |
| `ctes-runtime-heavy` | container | yes | warm runtime with heavy dependencies and the IVS model |
| `ctes-runner` | container | no | isolated profile (future): owns the Docker socket for per-run containers |

`epistecnica` is outside the cluster even when a container is running on the
host. CTES handles are execution units, not cluster nodes.

## Deployment scopes

| Scope | Start command | Services | CTES execution |
| --- | --- | --- | --- |
| cluster | `make deploy-cluster` | `autoregia`, `couchdb`, `redis`, `nitter`, `nitter-redis`, `redlib`, `ctes-worker`, `ctes-runtime-heavy` | dedicated worker; heavy handles via `runtime: heavy` → HTTP |
| app only | `make deploy-autoregia` | `autoregia`; external CouchDB required | in-process queue workers; lexical WOS fallback |
| CouchDB only | `make deploy-couchdb` | `couchdb` | — |
| Nitter only | `make deploy-nitter` | `nitter`, `nitter-redis` | — |
| Redlib only | `make deploy-redlib` | `redlib` | — |
| Redis only | `make deploy-redis` | `redis` | — |
| worker | `make deploy-worker` | `ctes-worker` only; app must already be cluster-configured | worker process, `subprocess` |
| isolated | not yet implemented | worker + `ctes-runner` | per-run disposable containers |

`deploy-cluster` builds both the app image and the heavy runtime image. The
heavy runtime is part of the cluster; there is no standalone deploy target for
it.

### Cluster deploy versus app-only deploy

`deploy-cluster` owns CouchDB lifecycle: it starts the data plane, waits for
its healthcheck, then starts the rest of the declared nodes. It may stop and
restart those containers, but it never deletes the `couchdb-data` volume
(Compose logical name `couchdb_data`).

`deploy-autoregia` is the part deploy. It:

- checks that the external CouchDB answers and authenticates;
- fails before touching the app if it does not;
- starts only the `autoregia` container;
- reaches CouchDB through the Compose service name (`couchdb:5984`) or the
  external `AUTOREGIA_COUCHDB_URL`;
- never starts, stops, restarts or removes CouchDB.

The same split applies to the other parts: `deploy-couchdb`, `deploy-nitter`,
`deploy-redlib`, `deploy-redis` and `deploy-worker` each own only their own
component. The worker target refuses to start unless the app was already
deployed in cluster mode, so its configuration cannot silently diverge from
the app. The heavy runtime is cluster-only.

### Why Compose

A single-host personal deployment does not need an orchestrator. Compose gives
service DNS, restart policy and health ordering without Swarm's
overlay-network and host-network rewrites. Swarm remains an option for a
larger deployment, but it does not solve image-layer caching; it only changes
runtime orchestration.

## CTES execution profiles

A handle declares its runtime in `manifest.json`:

```json
{
  "id": "wos-semantic",
  "entry_point": "main:run",
  "runtime": "heavy",
  "timeout_s": 1800
}
```

- `light` — the default. The queue worker runs `runner.py` in a subprocess.
- `heavy` — the worker sends the task to `runtime_agent.py` in
  `ctes-runtime-heavy`. The runtime keeps imports and models warm and accepts
  several tasks; concurrency is bounded by the runtime's own worker model.
  `wos-ivs` and `wos-semantic` declare this profile, and the IVS embedding
  model lives in the heavy image, not the app image.
- `docker` — the existing per-run container backend, available when the
  Docker CLI and image are present.
- An unconfigured profile falls back to the handle/default backend, so the
  app-only deploy runs the heavy handles as subprocesses and WOS uses lexical
  scoring. The cluster deploy includes the heavy runtime, so its path is
  HTTP.

The profile registry is environment configuration, not a database document:

```sh
CTES_RUNTIME_PROFILES='{"heavy":{"mode":"http","url":"http://ctes-runtime-heavy:8099/execute"}}'
CTES_RUNTIME_TOKEN=...        # optional shared secret for the runtime agent
```

`runtime_agent.py` resolves packages under `CTES_PACKAGES_DIR`, validates the
handle path, and executes with the same JSON envelope as every other backend.
It has no Docker socket.

### Queue workers

- Cluster/app-only: `CTES_QUEUE_WORKER=1` inside `autoregia`; worker threads
  claim the `heavy`, `poll` and `ivs` lanes.
- Worker profile: `CTES_QUEUE_WORKER=0` on `autoregia`, and
  `CTES_WORKER_LANES=heavy,poll,ivs` on `ctes-worker`. Both processes share
  CouchDB and the packages directory.
- `CTES_WORKER_ID` labels the claimant in task events.
- Each lane loop holds a shared CouchDB `LeaderLease`
  (`SYSLOCK-ctes-lane-heavy`, `ctes-lane-poll`, `ctes-lane-ivs`), so the app
  and a worker process can overlap without duplicate claims for a lane. Idle
  loops back off (2s → 5s → 10s); a bounded reaper returns expired running
  leases to pending.
- One hourly retention leader (`SYSLOCK-ctes-retention`) purges audit,
  terminal tasks and old runs beyond `retention_days` (default 3 days,
  1–365) in throttled CouchDB `_purge` batches. Pending/running tasks,
  handles, task specs, settings and lease/meta docs are never purged.

The worker entrypoint never starts Flask. It imports the queue helpers and
runs only the worker loops.

## Storage and secrets

- CouchDB is the durable queue and state store. `deploy-autoregia` checks
  `COUCHDB_HEALTH_URL` (default `COUCHDB_URL`) before touching the app.
- The optional Redis uses `redis:6379` inside the compose network and
  publishes `127.0.0.1:16379` by default, so it does not collide with a host
  Redis on 6379. Host workers can set `REDIS_PUBLISH_PORT`/`REDIS_URL`.
- The compose stack bind-mounts `app/module/ate/tool/ctes/packages` into the
  app, worker and heavy runtime so a handle registered at runtime is visible
  to every executor. A later production profile can replace this with a named
  volume plus a bootstrap step.
- `.env` remains the source of CouchDB credentials and optional OAuth/CTES
  secrets for this single-host stack. Swarm secrets/configs are a later
  migration, not a cluster requirement.
- The Docker socket is mounted **read-only** into `autoregia` for ACMS. CTES
  does not receive it in the cluster, worker or heavy scopes.

## Image and build segregation

Swarm does not reduce downloads. The build does:

- dependency resolution happens in a throwaway `reqs` stage;
- the IVS model downloads in the heavy image's own layer **before**
  `COPY app`, and `app/module/wos/data/ivs-model/` is in `.dockerignore`;
- the app image is one artifact reused by `autoregia` and `ctes-worker`; it
  carries no IVS model;
- the heavy runtime is a separate image built by `deploy-cluster`;
- Nitter and Redlib keep their own images and build contexts.

## Declared cluster (ACMS)

ACMS reads `app/module/ate/tool/acms/data/seed.json`:

- required: `autoregia`, `couchdb`, `market-research`;
- optional: `redis`, `nitter`, `nitter-redis`, `redlib`;
- `market-research` has `container: null`; its health is its HTTP mount check
  plus `depends_on: node-autoregia`;
- `ctes-worker` and `ctes-runtime-heavy` are deployment services, not
  user-facing ACMS nodes until they are declared deliberately.

## Commands

```sh
make deploy-cluster        # whole declared cluster
make deploy-autoregia      # app only; external CouchDB must exist
make deploy-couchdb        # only CouchDB
make deploy-nitter         # only Nitter + Nitter Redis
make deploy-redlib         # only Redlib
make deploy-redis          # only Redis
make deploy-worker         # only the CTES queue worker
make deploy-cluster-down   # stop the cluster; CouchDB volume kept
make deploy-autoregia-down # stop only the app
make deploy-couchdb-down   # stop only CouchDB; volume kept
make deploy-nitter-down    # stop only Nitter + Nitter Redis
make deploy-redlib-down    # stop only Redlib
make deploy-redis-down     # stop only Redis
make deploy-worker-down    # stop only the CTES queue worker
make deploy-ps             # service state across all scopes
make deploy-logs           # follow the app logs
make deploy-cluster-logs   # follow every cluster service
```

`make deploy-server` is the production variant of `deploy-cluster`: it pulls
the GHCR app image and is reserved for the human operator.

### Migrating an existing host

The cluster uses the `couchdb-data` volume (Compose logical name
`couchdb_data`) and the `autoregia`, `nitter`, `nitter-redis`, `redlib`
container names. `deploy-cluster` adopts the mirrors by replacing their
containers.

A pre-existing standalone CouchDB is not adopted automatically because
Compose cannot take over a container it did not create. Convert it explicitly:
stop the old app and CouchDB, rename the old containers so their names are free,
then run `make deploy-cluster`; the new Compose CouchDB mounts the same
`couchdb-data` volume. Never copy, recreate or delete the data volume as part
of that migration, and pin `COUCHDB_IMAGE` to the running CouchDB version while
converting so the data format is not upgraded in place.

For an app-only migration:

```sh
docker rm -f autoregia
make deploy-autoregia
```

`deploy-autoregia` never touches CouchDB. If CouchDB is not already running,
start it explicitly with `make deploy-couchdb`.

## Boundaries

- Not a scheduler: CSS decides when work runs; CTES keeps the task lifecycle.
- Not a multi-tenant platform: one operator, one host, one cluster.
- Not an orchestrator: ACMS observes; it does not start or stop services.
- Not a replacement for image caching: the Dockerfile layer order is part of
  the deployment contract.

See [`spec/ctes/spec.md`](ctes/spec.md), [`spec/acms/spec.md`](acms/spec.md),
and [`spec/dependability.md`](dependability.md).
