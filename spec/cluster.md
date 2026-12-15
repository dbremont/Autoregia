# Autoregia Cluster

> This document defines the deployment unit, the declared cluster, and the
> execution profiles CTES is allowed to use. It is deliberately narrower than
> the rest of Autoregia: a personal system runs on one machine, and the light
> path must stay light.

Status: **light profile implemented.** The light stack is
[`ops/cluster/compose.yml`](../ops/cluster/compose.yml); the CTES worker entry
point is [`worker.py`](../app/module/ate/tool/ctes/worker.py); the optional
warm runtime image is [`Dockerfile.ctes-runtime`](../Dockerfile.ctes-runtime).
The isolated runner (per-run containers through a Docker socket) is a later
profile, not part of light.

## The unit of deployment

Autoregia is one application image. The cluster is the set of services that
image needs, plus the optional mirrors that feed WOS.

| Service | Kind | Required in light | Notes |
| --- | --- | --- | --- |
| `autoregia` | container | yes | Flask app, all mounts, static Market Research, in-process CTES queue workers |
| `couchdb` | container | yes | internal `couchdb:5984`; the document store for every system |
| `redis` | container | no | PKTS/PWTS queue broker; ingest persists before enqueue |
| `nitter` | container | no | private X/Twitter mirror; WOS has public fallbacks |
| `nitter-redis` | container | no | Nitter's session/timeline cache |
| `redlib` | container | no | private Reddit mirror; WOS has public fallbacks |
| `market-research` | **no container** | yes | static submodule served read-only at `/ate/tool/market-research/` |
| `ctes-worker` | container | no | worker profile: drains the CouchDB queue, same app image |
| `ctes-runtime-heavy` | container | no | heavy profile: warm runtime, separate heavy-dependency image |
| `ctes-runner` | container | no | isolated profile (future): owns the Docker socket for per-run containers |

`epistecnica` is outside the cluster even when a container is running on the
host. CTES handles are execution units, not cluster nodes.

## Deployment profiles

| Profile | Start command | Services | CTES execution |
| --- | --- | --- | --- |
| `light` | `make light-up` | `autoregia`, `couchdb` | in-process queue workers, `subprocess` |
| `all` | `make light-all` | light + `redis`, `nitter`, `nitter-redis`, `redlib` | same |
| `worker` | `make light-worker` | light + `ctes-worker` (app workers disabled) | worker process, `subprocess` |
| `heavy` | `make light-heavy` | light + `ctes-runtime-heavy` | heavy handles via `runtime: heavy` → HTTP |
| `isolated` | not yet implemented | worker + `ctes-runner` | per-run disposable containers |

The light stack never pulls the heavy image. The heavy image is built with
`make build-heavy` and only enters a deployment that starts the `heavy`
profile.

### Why Compose for light

A single-host light deployment does not need an orchestrator. Compose gives
the same service DNS, restart policy and dependency ordering without Swarm's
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
- `heavy` — if `CTES_RUNTIME_PROFILES` maps `heavy` to an HTTP runtime, the
  worker sends the task to `runtime_agent.py` instead. The runtime keeps
  imports and models warm and accepts several tasks; concurrency is bounded
  by the runtime's own worker model.
- `docker` — the existing per-run container backend, available when the
  Docker CLI and image are present.
- An unconfigured profile falls back to the handle/default backend. A missing
  optional runtime must not break the light path.

The profile registry is environment configuration, not a database document:

```sh
CTES_RUNTIME_PROFILES='{"heavy":{"mode":"http","url":"http://ctes-runtime-heavy:8099/execute"}}'
CTES_RUNTIME_TOKEN=...        # optional shared secret for the runtime agent
```

`runtime_agent.py` resolves packages under `CTES_PACKAGES_DIR`, validates the
handle path, and executes with the same JSON envelope as every other backend.
It has no Docker socket.

### Queue workers

- Light: `CTES_QUEUE_WORKER=1` inside `autoregia`; worker threads claim the
  `heavy`, `poll` and `ivs` lanes.
- Worker profile: `CTES_QUEUE_WORKER=0` on `autoregia`, and
  `CTES_WORKER_LANES=heavy,poll,ivs` on `ctes-worker`. Both processes share
  CouchDB and the packages directory.
- `CTES_WORKER_ID` labels the claimant in task events.

The worker entrypoint never starts Flask. It imports the queue helpers and
runs only the worker loops.

## Storage and secrets

- CouchDB is the durable queue and state store.
- The compose stack bind-mounts `app/module/ate/tool/ctes/packages` into the
  app, worker and heavy runtime so a handle registered at runtime is visible
  to every executor. A later production profile can replace this with a named
  volume plus a bootstrap step.
- `.env` remains the source of CouchDB credentials and optional OAuth/CTES
  secrets for this single-host stack. Swarm secrets/configs are a later
  migration, not a light requirement.
- The Docker socket is mounted **read-only** into `autoregia` for ACMS. CTES
  does not receive it in the light, worker or heavy profiles.

## Image and build segregation

Swarm does not reduce downloads. The build does:

- dependency resolution happens in a throwaway `reqs` stage;
- the IVS model downloads in its own layer **before** `COPY . .`, and
  `app/module/wos/data/ivs-model/` is in `.dockerignore`;
- the light app image is one artifact reused by `autoregia` and `ctes-worker`;
- the heavy runtime is a separate image and is built only for the heavy
  profile;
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
make light-up        # light stack: app + CouchDB
make light-all       # + redis, nitter, redlib
make light-worker    # + separate CTES queue worker
make light-heavy     # + warm CTES heavy runtime
make light-ps        # service state across all profiles
make light-logs      # follow app logs
make light-down      # stop every profile
```

`make deploy-local` and `make deploy-server` remain the single-container
paths. The compose stack is the segregated light path; `make deploy-server`
is reserved for the human operator.

### Migrating an existing single-container host

The light stack reuses the `couchdb_data` volume but declares the `autoregia`
and `couchdb` container names, so stop the old containers first (the volume
survives):

```sh
docker rm -f autoregia couchdb
make light-up
```

`make light-up` removes only the legacy `autoregia` container itself. CouchDB
is left to the operator because removing it is a data-plane decision; the
volume is reused when the compose service starts.

## Boundaries

- Not a scheduler: CSS decides when work runs; CTES keeps the task lifecycle.
- Not a multi-tenant platform: one operator, one host, one cluster.
- Not an orchestrator: ACMS observes; it does not start or stop services.
- Not a replacement for image caching: the Dockerfile layer order is part of
  the deployment contract.

See [`spec/ctes/spec.md`](ctes/spec.md), [`spec/acms/spec.md`](acms/spec.md),
and [`spec/dependability.md`](dependability.md).
