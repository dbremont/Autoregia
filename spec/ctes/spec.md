# Computation Task Execution System

> This document establishes the conceptual foundations, taxonomy, and design of
> a **Computation Task Execution System (CTES)** — a system that manages the
> execution of specified tasks from submission to completion.

> Within the Autoregia Personal Viable System Model (PVSM), CTES is a tool of
> the **Agent Toolbox Ecosystem (ATE)** — VSM System 1 (Execution): the
> lifecycle of the tasks themselves — emission, storage, scheduling, dispatch,
> execution, results.

Status: **phase 3 async queue live.** The register of handles (full lifecycle),
task specs, synchronous runs, audit, settings, self monitoring and a durable
CouchDB-backed queue are implemented at `/ate/tool/ctes/`. A submit/claim/
lease/worker path executes queued tasks through the same runner; retries and
dead-letter policy remain future work. Lane workers and retention coordinate
through shared CouchDB leader leases, and operational logs default to a
3-day retention window.

## Formulation

### What is a task?

> A **task** is a specification of a unit of work to be performed, together
> with the information necessary to determine and execute that work.

A task is characterized by:

- **Objective** — what is to be accomplished
- **Input** — information on which execution operates
- **Operation** — what is to be done
- **Output** — expected result
- **Constraints** — conditions governing execution
- **Dependencies** — other tasks or resources required
- **Temporal mode** — when and how the result is expected

### What is a task execution system?

> **Task execution system** = a system that manages the lifecycle of tasks,
> using mechanisms such as queues, schedulers, workers, executors, and result
> channels.

### The problem it solves

A task execution system manages the transformation of specified work into
completed results. It solves:

> **How can tasks be emitted, stored, scheduled, executed, and have their
> results returned reliably under the constraints of the system?**

This becomes a *systems* problem when there are multiple tasks, executors,
dependencies, failures, priorities, resource constraints, or asynchronous
execution.

## The Execution Workflow

```
Task Emitter
  │ creates & submits task
  ▼
Task Submission
  ▼
Task Storage / Queue
  │ stores pending work
  ▼
Scheduling / Dispatch
  │ selects & assigns task
  ▼
Task Executor
  │ performs work
  ▼
Task Result
  │ stored / delivered
  ▼
Result / Feedback Channel
  ▼
Task Emitter ──► uses the result to determine subsequent tasks
```

Cross-cutting mechanisms — state management, leases, heartbeats, timeouts,
retries, logging, monitoring — operate across this structure.

### Temporal modes

- **Synchronous** — the emitter waits for the result:
  `Emitter → Execute → Result → Emitter`.
- **Asynchronous** — the emitter submits and continues; the result arrives
  later through the feedback channel.

## Characterization

Task execution systems are characterized along: execution model (sync/async),
scheduling model (immediate/scheduled/priority/dependency), topology
(local/distributed), concurrency (sequential/parallel/concurrent), persistence
(ephemeral/durable), coordination (centralized/decentralized), dependencies
(independent/DAG), resource model, failure model (fail-stop/retry/
fault-tolerant), result model (returned/stored/streamed/event-driven),
granularity (function/process/job/workflow), scheduling horizon, and state
model (stateless/stateful).

### The taxonomy

These are not separate categories — different configurations of the same
underlying task-execution problem:

| Type | Executes | Instances |
| --- | --- | --- |
| Function Execution | a discrete function per task | AWS Lambda, OpenFaaS |
| Job Execution | submitted jobs via queue + worker pool | Celery, Sidekiq |
| Workflow Execution | tasks coordinated by dependencies and workflow logic | Temporal, Apache Airflow |
| Build Execution | source artifacts → derived artifacts | Bazel, Buck, Ninja |
| Batch Execution | collections of tasks as batches | Apache Hadoop, Apache Spark |
| Stream Processing | continuous computation over a stream | Apache Flink, Kafka Streams |
| Serverless Execution | tasks without user-managed infrastructure | AWS Lambda, Google Cloud Functions |
| Distributed Execution | tasks across machines | Ray, Dask |
| Cluster Execution | tasks across a managed cluster | Kubernetes, Slurm |

## Design

### Task representation

A task carries: identifier; operation or executable reference; input data or
references; expected output or destination; execution parameters; constraints;
dependencies; priority; scheduling information; retry policy; timeout/deadline;
execution metadata.

### Task lifecycle

```
Created → Submitted → Pending → Dispatched → Running
                                           ├─► Completed
                                           └─► Failed ─┬─► Retry → Pending
                                                       └─► Abandoned
```

Cancellation may transition a task from several intermediate states to
`Cancelled`, subject to the system's semantics.

### Coordination

Which executor owns a task, whether it may run concurrently, and who takes over
after failure, are established by: **lease** (temporary ownership), **lock**
(exclusion), **heartbeat** (liveness), **acknowledgement** (receipt),
**commit** (durable completion), **deduplication** (collapse of repeats), and
**idempotency** (safe re-execution).

### Failure handling

The system distinguishes at least: task failure, executor failure,
infrastructure failure, dependency failure, timeout, cancellation, and
result-delivery failure. The handling path:

```
Failure Detection
  ├─► Retry ──► Backoff ──► Re-execution
  ├─► Reschedule
  ├─► Reassign
  └─► Abandon / Dead Letter
```

### Techniques

Queue-based execution · worker-pool execution · scheduled execution ·
priority-based scheduling · dependency-aware execution · parallel execution ·
distributed execution · retry-based recovery · backoff · lease-based execution ·
heartbeat-based execution · idempotent execution · isolation-based execution ·
resource-aware scheduling.

### Trade-offs

| Trade-off | One side | Other side |
| --- | --- | --- |
| Throughput ↔ Latency | maximize completion rate | minimize individual completion time |
| Parallelism ↔ Coordination | more concurrent execution | more coordination overhead |
| Reliability ↔ Resource cost | retries, replication, persistence | less resource consumption |
| Persistence ↔ Performance | durable task/state storage | lower overhead and latency |
| Fault tolerance ↔ Complexity | recover from more failures | simpler implementation |
| Ordering ↔ Concurrency | preserve execution order | run independent tasks concurrently |

### Scales of implementation

| Scale | Typical implementation |
| --- | --- |
| Local | function calls, process execution, local queue |
| Single-process | in-memory task queue and worker pool |
| Single-machine | processes/threads plus persistent queue |
| Multi-process | broker plus multiple workers |
| Distributed | distributed queue/state store plus worker pool |
| Workflow-scale | persistent workflow state plus task orchestration |

## Verification

What must hold: task correctness (the operation produces the specified
result); completeness (accepted tasks are never silently lost); state
correctness (lifecycle state reflects execution); dependency correctness (no
execution before dependencies); concurrency correctness; persistence
correctness (required state survives the specified failures); failure
correctness (failures produce the specified recovery behavior).

Key invariants: a task cannot be `Completed` without a producing execution
path; a task cannot be dispatched before it is executable; a task under an
exclusive lease cannot be simultaneously owned by another worker; a failed task
is retried only per its retry policy; **a task must not be silently lost
between submission and terminal state**.

## Relation to Autoregia

- **CSS** (`/ate/tool/css/`) — decides *when* recurring or manual work runs and
  submits it here; CTES decides *how* and keeps the lifecycle of each task.
- **Dependability** ([`../dependability.md`](../dependability.md)) — the
  continuity guarantees a real CTES must carry are already enumerated there:
  durable queue, at-least-once processing with reconciliation, deduplication,
  idempotent continuation, failure detection. CTES is the generalization of
  what `pkts_raw`/`pwts_raw` + RQ workers already do ad hoc for telemetry
  batches.

## Implementation Status

**Phase 2 app shell implemented** at `/ate/tool/ctes/` (decision log: "CTES
phase 1 shell", "CTES phase 2 app shell"). What exists:

- **The register** — CouchDB db `ctes` (shared `Store`; seed applies only
  when the DB is empty) of *handles*: self-contained Python packages under
  `packages/<id>/` (`manifest.json`, entry point `module:function`). Code
  stays on disk; the register holds metadata only. Full lifecycle through
  the UI and API: register, update (rewrites the manifest), activate/
  inactivate (soft path — inactive handles refuse runs), manual delete
  (purges doc + code; past tasks/runs are kept and mark the handle
  deleted), and read-only code viewing (path-contained).
- **Task specs** — registered intents that reference a handler directly:
  objective, payload template, expected output, priority, constraints
  (timeout, deadline), dependencies. *Emitting* a sync spec resolves the
  handler and dispatches synchronously.
- **Async queue** — `POST /api/queue` creates a durable task (`type: task`)
  with emitter, labels and idempotency key. `GET /api/queue` and
  `GET /api/queue/<id>` expose the queue to emitters and the dashboard; the
  queue surface is indexed for `.by_type`, `.by_lane_queue` and
  `.by_state_queue` views in separate design documents (`_design/ctes`
  `by_type` is preserved; `_design/ctes-queue` carries the queue views).
  A worker claims the next pending task through the lane-aware view
  (`heavy`, `poll` for `labels.job == poll` / `wos-poll`, `ivs` for
  `labels.job == ivs` / `wos-ivs`), ordered by priority then `created_at`,
  with a revision-checked write (`_rev` conflict loses the race); it executes
  through the normal runner and writes the run plus task state. Idle workers
  back off from 2s to 5s to 10s and reset on work; a bounded reaper returns
  expired running leases to pending without scanning the whole task corpus.
  Each worker lane holds a shared `LeaderLease` (`SYSLOCK-ctes-lane-<lane>`
  in the `ctes` DB) with a lazy heartbeat, so the app, a dev server and the
  dedicated worker never claim the same lane redundantly. WOS emits
  `wos-cluster`, `wos-semantic`, `wos-rollup` and `wos-poll` tasks; its web
  process does not fetch sources or run the heavy jobs. A poll task may write
  observations back to WOS and notify it through a signed callback.
- **Task following and results** — `GET /api/queue/<id>` returns the full task
  snapshot, `GET /api/queue/<id>/events?after_seq=N` returns incremental
  lifecycle events, and `GET /api/queue/<id>/result` returns the terminal
  result/run summary. Submit accepts an optional `callback` with URL, event
  filter and timeout. Callbacks are HMAC-signed, allowlisted, retried three
  times, and recorded on the task; callback failure does not change task state.
- **Synchronous runs** — every execution goes through the uniform
  `runner.py` shim (JSON payload on stdin, JSON envelope on stdout) in a
  self-contained environment: `docker run --rm -i --network none` with
  read-only mounts (default when the docker CLI is present), or the venv's
  own python (`CTES_EXEC_BACKEND=subprocess`, the test fallback). Each run
  is journaled: input, result, log, exit code, timing, backend, and a
  sha256 snapshot of the exact code that ran. A synchronous dispatch also
  creates a task envelope (state `running` then `completed`/`failed`) so the
  Execution Queue remains the single execution surface. Legacy runs without
  a task and legacy task durations are backfilled once per DB by the
  retention leader, gated by the `META-backfill` version marker; legacy run
  task ids are deterministic `QTASK-LEGACY-*` envelopes. The run count cap
  (`run_retention`) is enforced from settings.
- **Audit** — every mutation of the register, specs, and settings is
  recorded (typed docs in the same DB, time-ordered `AUD-YYYYMMDDHHMMSS-*`
  ids) with actor, action, and change details. The trail is retained for
  `retention_days` (default 3 days); `/api/audit` and task-scoped audit read
  the newest entries through the `type`/`entity_id`/`ts` indexes with a
  descending sort and bound.
- **Settings** — persisted, editable defaults (timeout, backend, log limit,
  run-count retention, global `retention_days` default 3 / range 1–365,
  network policy) consulted by the run path; env-derived values display
  read-only. Existing settings docs are migrated with missing defaults on
  load.
- **Log retention** — a single shared lease (`SYSLOCK-ctes-retention`) elects
  one hourly retention leader (which also owns the one-time startup
  backfills). It purges audit entries older than `retention_days`, terminal
  tasks (`completed | failed | cancelled` with `finished_at` older) and runs
  started before the cutoff in throttled 500-document CouchDB `_purge`
  batches, renewing/aborting if leadership is lost. Pending/running tasks,
  handles, task specs, settings and lease/meta documents are never touched;
  `run_retention` remains a separate count cap.
- **Read efficiency & monitoring** — `/api/self` counts come from the
  `ctes-metrics/counts` reduce view with field-projected, bounded 24-hour and
  failure queries instead of scanning whole corpora; `/api/audit` uses the
  audit index; queue claims use the `ctes-queue` views. Shared `Store`
  helpers batch reads and writes (`get_many`, `bulk_put`, `purge_many`,
  `find_ids`) and support ranged/descending `_all_docs` queries.
- **WOS projections** — `wos-cluster`, `wos-semantic`, `wos-rollup`,
  `wos-ivs` and `wos-enrich` are handles that keep heavy derivation outside
  the WOS web process. WOS ingest sends `wos-ivs` the exact observation IDs
  it just wrote; the CSS `WosIvs` feeder sends bounded chunks of missing IDs,
  and the task scores only those documents before merging them into
  `IVS-current`. `wos-enrich` receives the same bounded batch shape from the
  CSS `WosEnrich` feeder; it writes one `ENRICH-<OBS-id>` sidecar per
  observation plus a metadata-only `ENRICH-index`, never the archive or the
  raw observation. Neither task scans or recomputes the archive.
  `POST /api/ivs/recompute` is the explicit full-rebuild path.
- **The shell** — WOS-style app: header search, sidebar router, command
  palette, dashboard (outcome rates, per-handle activity), handler manager,
  self monitoring, settings, documentation, export, and a single
  **Execution Queue** surface. Every execution — synchronous or queued —
  is a task; a task owns its lifecycle journal, linked run and audit trail.
  There is no separate run-journal view. `#queue` is the live instrument:
  masthead + ruled ledger, a focal **Now** panel for pending/running work, and
  **Recently finished** history. `#queue/<task>` is the task-journal page with
  facts, lifecycle, run, payload/log details and task-scoped audit.
- **Dependency policy** — a handle declares `dependencies` in its manifest
  (shown in the register detail). Installation is owned by the execution
  environment: the `subprocess` backend uses the shared Autoregia venv/image,
  the `docker` backend uses the handle's declared image, and a warm runtime
  carries its own heavy dependency image. CTES does not pip install per run;
  per-handle virtualenvs are future work.
- **Execution profiles** — a handle also declares `runtime` (default
  `light`). `light` runs through the worker subprocess; `heavy` may route to
  a warm HTTP runtime agent configured in `CTES_RUNTIME_PROFILES`; `docker`
  keeps the per-run disposable backend. An absent profile falls back to the
  handle/default backend, so the light deployment keeps working without the
  heavy runtime. See [`../cluster.md`](../cluster.md).
- **Worker profile** — `worker.py` drains the durable queue without starting
  Flask. The light path keeps workers in-process (`CTES_QUEUE_WORKER=1`);
  the worker profile disables them in the app and runs the same image as a
  separate service. Both share CouchDB and the handle packages directory.
- **Not yet** (future phases): scheduled/future execution, per-task
  retries/backoff, dead-letter policy, dependency (DAG) execution, isolated
  per-run runner, and task-runner heartbeats beyond the current task lease
  expiry (the shared leader heartbeat covers lane and retention leadership,
  not an individual running task's lease).

Design-plate content lives in the spec and the
[decision log](../../log.md); the tool plate is the working app.

## References

- Sibling tools: [GCAL](../gcal/) · [SARL](../sarl/) · [SOPCS](../sopcs/)
- [Dependability — Fault Tolerance & Continuity](../dependability.md)
- Temporal · Apache Airflow · Celery — workflow/job execution references
- Agent System entry, Dependability case-study table (task/context state so the
  agent never silently forgets an unfinished operation)
