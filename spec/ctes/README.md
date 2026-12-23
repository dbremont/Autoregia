# Computation Task Execution System

> A **Computation Task Execution System (CTES)** is a technical object
> engineered to `manage the execution of tasks` — a system that manages the
> lifecycle of tasks from submission to completion, using mechanisms such as
> queues, schedulers, workers, executors, and result channels.

Within the Autoregia Personal Viable System Model (PVSM), CTES is a tool of
the **Agent Toolbox Ecosystem (ATE)** — the task-lifecycle layer: the
discipline of the work itself, from emission to results. It is deliberately a
design study, not a workflow engine.

## Status

**Phase 3 async queue live** — a WOS-style working app at `/ate/tool/ctes/`:
the register of handles with a full manager (register, edit,
activate/inactivate, delete, code viewer), task specs bound to handlers, the
synchronous run journal with per-run code provenance, a durable CouchDB-backed
queue with lane workers (`heavy`, `poll`, `ivs`), shared leader leases, audit,
settings, global log retention (default 3 days), self monitoring,
documentation, and export.

Scheduled/future execution, per-task retries/backoff, dead-letter policy and
dependency execution remain future phases (see
[spec.md](spec.md) → Implementation Status and the project decision log).

- Full design: [spec.md](spec.md)
- Dependability context: [Dependability — Fault Tolerance & Continuity](../dependability.md)
