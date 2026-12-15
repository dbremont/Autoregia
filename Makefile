# Autoregia — project operations.
#
#   make deploy-cluster    deploy the declared cluster (app, CouchDB + optional nodes)
#   make deploy-autoregia  deploy only the app; its CouchDB must already exist
#   make deploy-server     pull the GHCR app image and deploy the cluster (production)
#
# A cluster deploy owns its CouchDB. An Autoregia-only deploy never creates,
# restarts or removes CouchDB; it checks that the external store answers first.

CONTAINER   := autoregia
LOCAL_IMAGE := autoregia:local
HEAVY_IMAGE := autoregia-ctes-heavy:local
GHCR_IMAGE  := ghcr.io/dbremont/autoregia:latest
CLUSTER_COMPOSE := docker compose --env-file .env -f ops/cluster/compose.yml

# Port for the dev server (`make run`) — kept distinct from the deployed
# container's port so it never collides with it.
DEV_PORT ?= 8090

# Repo-local defaults (.env is git-ignored). Loaded at parse time; explicit
# `make AUTOREGIA_PORT=...` overrides still win.
AUTOREGIA_PORT ?= 8080
-include .env
export

.PHONY: help run test semantic ivs-eval build build-heavy \
	deploy-cluster deploy-autoregia deploy-couchdb deploy-nitter deploy-redlib \
	deploy-redis deploy-worker deploy-heavy deploy-server \
	deploy-cluster-down deploy-autoregia-down deploy-couchdb-down deploy-nitter-down \
	deploy-redlib-down deploy-redis-down deploy-worker-down deploy-heavy-down \
	deploy-ps deploy-logs deploy-cluster-logs deploy-autoregia-logs \
	deploy-check-couchdb deploy-check-nitter deploy-check-app-worker deploy-check-app-heavy \
	logs stop prefix-assets audit-ui \
	nitter-config nitter-up nitter-down nitter-logs nitter-health \
	redlib-build redlib-up redlib-down redlib-logs redlib-health redlib-feed

help: ## list targets
	@grep -E '^[a-zA-Z_-]+:.*## ' Makefile | awk 'BEGIN {FS = ":.*## "}; {printf "  %-15s %s\n", $$1, $$2}'

run: ## local dev server, no docker (port DEV_PORT, default 8090)
	AUTOREGIA_PORT=$(DEV_PORT) python3 app/app.py

test: ## pytest ctes + mad + sopcs + gss + sarl + gcal + css + acms + wos + gis + acsms + pks + ags + situation suites (needs CouchDB on 127.0.0.1:5984)
	python3 -m pytest app/module/ate/tool/ctes/test_ctes.py app/module/mad/test_mad_intents.py app/module/ate/tool/sopcs/test_sopcs.py app/module/ate/tool/gss/test_gss.py app/module/ate/tool/sarl/test_sarl.py app/module/ate/tool/gcal/test_gcal.py app/module/ate/tool/css/test_css.py app/module/ate/tool/acms/test_acms.py app/module/ate/test_ate_static.py app/module/wos/test_wos.py app/module/wos/test_wos_content.py app/module/wos/test_summaries.py app/module/wos/test_briefs.py app/module/wos/test_ivs.py app/module/wos/test_enrich.py app/module/gis/test_gis.py app/module/acsms/test_acsms.py app/module/pks/test_pks.py app/module/ags/test_ags.py app/support/test_situation.py

semantic: ## recompute the WOS semantic atlas on the host (heavy ML deps live in env/)
	env/bin/python app/module/wos/semantic_cli.py

ivs-eval: ## score the IVS benchmark and enforce the quality gates
	env/bin/python app/module/wos/ivs_cli.py --eval --strict

build: ## docker build the local image (autoregia:local)
	docker build -t $(LOCAL_IMAGE) .

build-heavy: ## docker build the CTES heavy runtime image
	docker build -f Dockerfile.ctes-runtime -t $(HEAVY_IMAGE) .

# ── cluster deployment (ops/cluster/compose.yml) ────────────────────────────
# deploy-cluster owns the declared nodes. deploy-autoregia is the app-only
# path: it checks the external store and never touches CouchDB.

deploy-check-couchdb:
	@url="$${COUCHDB_HEALTH_URL:-$${COUCHDB_URL:-http://127.0.0.1:5984}}"; \
	user="$${COUCHDB_USER:-admin}"; pass="$${COUCHDB_PASSWORD:-admin}"; \
	curl -fsS -u "$$user:$$pass" "$$url/" >/dev/null || { \
		echo "CouchDB is not reachable or authenticated at $$url" >&2; \
		echo "Start it separately (make deploy-couchdb) or fix COUCHDB_URL." >&2; \
		exit 1; }

deploy-check-nitter:
	@test -s $(NITTER_DIR)/secrets/sessions.jsonl || { \
		echo "no session: create $(NITTER_DIR)/secrets/sessions.jsonl — see $(NITTER_DIR)/README.md" >&2; \
		exit 1; }

deploy-check-app-worker:
	@envs="$$(docker inspect $(CONTAINER) --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null)" || { \
		echo "container $(CONTAINER) not found; deploy the cluster first" >&2; exit 1; }; \
	echo "$$envs" | grep -qx 'CTES_QUEUE_WORKER=0' || { \
		echo "$(CONTAINER) still has in-process CTES workers; deploy-cluster first" >&2; exit 1; }

deploy-check-app-heavy:
	@envs="$$(docker inspect $(CONTAINER) --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null)" || { \
		echo "container $(CONTAINER) not found; deploy the cluster first" >&2; exit 1; }; \
	echo "$$envs" | grep -q '^CTES_RUNTIME_PROFILES=.*"heavy"' || { \
		echo "$(CONTAINER) has no heavy runtime profile; deploy-cluster first" >&2; exit 1; }

# Start the data plane first, wait for health, then start every cluster
# component: app, optional nodes, the dedicated CTES worker and the warm heavy
# runtime. APP_IMAGE lets deploy-server reuse this recipe with the GHCR image.
define cluster_up
	docker rm -f nitter nitter-redis redlib 2>/dev/null || true
	APP_IMAGE=$(1) CLUSTER_COUCHDB_URL=http://couchdb:5984 \
		CTES_QUEUE_WORKER=0 \
		CTES_RUNTIME_PROFILES='{"heavy":{"mode":"http","url":"http://ctes-runtime-heavy:8099/execute"}}' \
		$(CLUSTER_COMPOSE) up -d couchdb
	@for i in $$(seq 1 30); do \
		health=$$(docker inspect -f '{{.State.Health.Status}}' couchdb 2>/dev/null || echo missing); \
		[ "$$health" = "healthy" ] && break; \
		sleep 2; \
	done; \
	health=$$(docker inspect -f '{{.State.Health.Status}}' couchdb 2>/dev/null || echo missing); \
	[ "$$health" = "healthy" ] || { echo "CouchDB did not become healthy ($$health)" >&2; exit 1; }
	APP_IMAGE=$(1) CLUSTER_COUCHDB_URL=http://couchdb:5984 \
		CTES_QUEUE_WORKER=0 \
		CTES_RUNTIME_PROFILES='{"heavy":{"mode":"http","url":"http://ctes-runtime-heavy:8099/execute"}}' \
		$(CLUSTER_COMPOSE) --profile redis --profile nitter --profile redlib \
		--profile worker --profile heavy up -d
endef

deploy-cluster: build build-heavy nitter-config deploy-check-nitter ## deploy the whole cluster (local images)
	$(call cluster_up,$(LOCAL_IMAGE))

deploy-autoregia: deploy-check-couchdb build ## deploy only the app; external CouchDB must already exist
	docker rm -f $(CONTAINER) 2>/dev/null || true
	APP_IMAGE=$(LOCAL_IMAGE) \
		CLUSTER_COUCHDB_URL="$${AUTOREGIA_COUCHDB_URL:-http://couchdb:5984}" \
		CTES_QUEUE_WORKER=1 \
		CTES_RUNTIME_PROFILES= \
		$(CLUSTER_COMPOSE) up -d autoregia

deploy-couchdb: ## start only CouchDB
	$(CLUSTER_COMPOSE) up -d couchdb

deploy-nitter: nitter-config deploy-check-nitter ## start only Nitter + Nitter Redis
	docker rm -f nitter nitter-redis 2>/dev/null || true
	$(CLUSTER_COMPOSE) --profile nitter up -d nitter nitter-redis

deploy-redlib: ## start only Redlib
	docker rm -f redlib 2>/dev/null || true
	$(CLUSTER_COMPOSE) --profile redlib up -d redlib

deploy-redis: ## start only Redis
	docker rm -f redis 2>/dev/null || true
	$(CLUSTER_COMPOSE) --profile redis up -d redis

deploy-worker: deploy-check-couchdb deploy-check-app-worker ## start only the CTES queue worker
	@profile="$$(docker inspect $(CONTAINER) --format '{{range .Config.Env}}{{println .}}{{end}}' \
		| sed -n 's/^CTES_RUNTIME_PROFILES=//p')"; \
	CTES_RUNTIME_PROFILES="$$profile" \
		$(CLUSTER_COMPOSE) --profile worker up -d --no-deps ctes-worker

deploy-heavy: build-heavy deploy-check-couchdb deploy-check-app-heavy ## start only the warm CTES heavy runtime
	HEAVY_IMAGE=$(HEAVY_IMAGE) \
		$(CLUSTER_COMPOSE) --profile heavy up -d --no-deps ctes-runtime-heavy

deploy-server: build-heavy nitter-config deploy-check-nitter ## deploy the cluster with the GHCR app image (production)
	docker pull $(GHCR_IMAGE)
	$(call cluster_up,$(GHCR_IMAGE))

deploy-cluster-down: ## stop the whole cluster (CouchDB volume kept)
	$(CLUSTER_COMPOSE) --profile redis --profile nitter --profile redlib \
		--profile heavy --profile worker down

deploy-autoregia-down: ## stop only the app container
	docker rm -f $(CONTAINER) 2>/dev/null || true

deploy-couchdb-down: ## stop only the CouchDB container (volume kept)
	docker rm -f couchdb 2>/dev/null || true

deploy-nitter-down: ## stop only Nitter + Nitter Redis
	docker rm -f nitter nitter-redis 2>/dev/null || true

deploy-redlib-down: ## stop only Redlib
	docker rm -f redlib 2>/dev/null || true

deploy-redis-down: ## stop only Redis
	docker rm -f redis 2>/dev/null || true

deploy-worker-down: ## stop only the CTES queue worker
	docker rm -f ctes-worker 2>/dev/null || true

deploy-heavy-down: ## stop only the warm CTES heavy runtime
	docker rm -f ctes-runtime-heavy 2>/dev/null || true

deploy-ps: ## show all cluster services and profiles
	$(CLUSTER_COMPOSE) --profile redis --profile nitter --profile redlib \
		--profile heavy --profile worker ps

deploy-logs: ## follow the app logs
	$(CLUSTER_COMPOSE) logs -f autoregia

deploy-cluster-logs: ## follow logs from every cluster service
	$(CLUSTER_COMPOSE) --profile redis --profile nitter --profile redlib \
		--profile heavy --profile worker logs -f

deploy-autoregia-logs: ## follow only the app logs
	$(CLUSTER_COMPOSE) logs -f autoregia

logs: deploy-logs
stop: deploy-autoregia-down

prefix-assets: ## re-bake URL prefixes into static assets (after SUBSYSTEMS changes)
	python3 app/support/tools/prefix_assets.py

audit-ui: ## headless UI audit + policy lint + docs reconciliation (server must be running)
	env/bin/python app/support/tools/ui_audit.py --check --lint --docs $(if $(wildcard node_modules/axe-core/axe.min.js),--axe,)

# ── private Nitter (ops/nitter) ───────────────────────────────────────────────
# Independent of the app container: no SUBSYSTEMS entry, no CouchDB access.
# It only serves RSS over 127.0.0.1 for WOS's nitter source to poll.
NITTER_DIR := ops/nitter
NITTER_COMPOSE := docker compose --project-directory $(NITTER_DIR) -f $(NITTER_DIR)/compose.yml

nitter-config: ## generate ops/nitter/nitter.conf from the template (idempotent)
	@test -f $(NITTER_DIR)/nitter.conf && echo "$(NITTER_DIR)/nitter.conf exists" || \
		{ sed "s|__HMAC_KEY__|$$(openssl rand -hex 32)|" \
			$(NITTER_DIR)/nitter.conf.template > $(NITTER_DIR)/nitter.conf; \
		  echo "wrote $(NITTER_DIR)/nitter.conf"; }

nitter-up: nitter-config ## start standalone Nitter (legacy debug; use deploy-nitter)
	@test -s $(NITTER_DIR)/secrets/sessions.jsonl || \
		{ echo "no session: create $(NITTER_DIR)/secrets/sessions.jsonl — see $(NITTER_DIR)/README.md" >&2; exit 1; }
	$(NITTER_COMPOSE) up -d

nitter-down: ## stop the standalone Nitter debug stack
	$(NITTER_COMPOSE) down

nitter-logs: ## follow standalone Nitter logs
	$(NITTER_COMPOSE) logs -f nitter

nitter-health: ## print nitter's /.health (sessions, request counters)
	@curl -fsS "http://127.0.0.1:$${NITTER_PORT:-8095}/.health" | python3 -m json.tool

# ── private Redlib (ops/redlib) ───────────────────────────────────────────────
# Independent of the app container: no SUBSYSTEMS entry, no CouchDB access.
# It proxies Reddit and serves RSS on loopback for WOS's redlib source.
REDLIB_DIR := ops/redlib
REDLIB_COMPOSE := docker compose --project-directory $(REDLIB_DIR) -f $(REDLIB_DIR)/compose.yml

redlib-build: ## build the standalone Redlib image
	$(REDLIB_COMPOSE) build

redlib-up: redlib-build ## start standalone Redlib (legacy debug; use deploy-redlib)
	$(REDLIB_COMPOSE) up -d

redlib-down: ## stop the standalone Redlib debug stack
	$(REDLIB_COMPOSE) down

redlib-logs: ## follow standalone Redlib logs
	$(REDLIB_COMPOSE) logs -f redlib

redlib-health: ## print Redlib health
	@curl -fsS "http://127.0.0.1:$${REDLIB_PORT:-8096}/settings" >/dev/null && echo "redlib ok"
	@curl -fsS "http://127.0.0.1:$${REDLIB_PORT:-8096}/r/$${REDLIB_SUB:-selfhosted}.rss?sort=new" | head -c 200; echo

redlib-feed: ## print a Redlib RSS feed (REDLIB_SUB=selfhosted)
	@curl -fsS "http://127.0.0.1:$${REDLIB_PORT:-8096}/r/$${REDLIB_SUB:-selfhosted}.rss?sort=new" | head -40
