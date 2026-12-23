# Cluster Monitoring System

The observability surface of the **cluster**: **ACMS** watches the declared
nodes — Autoregia, CouchDB, Redis, Nitter (+ its Redis) and Redlib — through a
read-only Docker socket for the container half and through each service's own
API for the other half. One node verdict, one root-cause incident, symptoms
collapsed underneath.

- **Implemented at** `/ate/tool/acms/` — `app/module/ate/tool/acms/`
- **Specification** — [spec.md](spec.md)
- **Read-only** with respect to everything it watches: no container actions,
  no environment reads.
- **Storage** — one CouchDB database, `acms` (nodes, checks with bounded
  embedded `recent` probes, incidents, availability, hourly rollups, audit,
  settings, lease). Monitoring is leader-elected (`SYSLOCK-acms-monitor`);
  operational logs older than `log_retention_days` (default 3 days, 1–365)
  are purged hourly in batches.
- **Docker plane** — `ACMS_DOCKER_SOCKET` (default `/var/run/docker.sock`,
  mounted read-only by the Makefile); without it the nodes fall back to
  service checks and say so.
- **Tests** — `app/module/ate/tool/acms/test_acms.py` (offline engine, node
  arithmetic, suppression, Docker whitelist; API tests skip when CouchDB is
  unreachable).
