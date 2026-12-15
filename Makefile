# Autoregia — project operations.
#
#   make deploy-local    build the local image and run the container (dev/testing)
#   make deploy-server   pull the GHCR image CI publishes and run it (production)
#
# Deploys require Docker and CouchDB running on 127.0.0.1:5984.

CONTAINER   := autoregia
LOCAL_IMAGE := autoregia:local
HEAVY_IMAGE := autoregia-ctes-heavy:local
GHCR_IMAGE  := ghcr.io/dbremont/autoregia:latest
CLUSTER_COMPOSE := docker compose --project-directory . -f ops/cluster/compose.yml

# Port for the dev server (`make run`) — kept distinct from the deployed
# container's port so it never collides with it.
DEV_PORT ?= 8090

# Repo-local defaults (.env is git-ignored). Loaded at parse time; explicit
# `make AUTOREGIA_PORT=...` overrides still win.
AUTOREGIA_PORT ?= 8080
-include .env
export

ifneq (,$(wildcard .env))
ENV_MOUNT := -v $(CURDIR)/.env:/srv/.env:ro
endif

.PHONY: help run test semantic ivs-eval build build-heavy deploy-local deploy-server logs stop prefix-assets audit-ui \
	light-up light-all light-heavy light-worker light-down light-logs light-ps \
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

build-heavy: ## docker build the optional CTES heavy runtime image
	docker build -f Dockerfile.ctes-runtime -t $(HEAVY_IMAGE) .

# ── light deployment (ops/cluster/compose.yml) ───────────────────────────────
# One app image + CouchDB. Optional Compose profiles add the queue broker,
# Nitter, Redlib, a separate CTES worker, or the warm heavy runtime.
light-up: build ## start the light stack (autoregia + couchdb)
	docker rm -f $(CONTAINER) 2>/dev/null || true
	$(CLUSTER_COMPOSE) up -d

light-all: build ## start light + optional redis, nitter and redlib
	docker rm -f $(CONTAINER) 2>/dev/null || true
	$(CLUSTER_COMPOSE) --profile redis --profile nitter --profile redlib up -d

light-heavy: build build-heavy ## start light + warm CTES heavy runtime
	docker rm -f $(CONTAINER) 2>/dev/null || true
	$(CLUSTER_COMPOSE) --profile heavy up -d

light-worker: build ## start light + a separate CTES queue worker
	docker rm -f $(CONTAINER) 2>/dev/null || true
	CTES_QUEUE_WORKER=0 $(CLUSTER_COMPOSE) --profile worker up -d

light-down: ## stop the compose stack and all optional profiles
	$(CLUSTER_COMPOSE) --profile redis --profile nitter --profile redlib \
		--profile heavy --profile worker down

light-logs: ## follow the light stack's application logs
	$(CLUSTER_COMPOSE) logs -f autoregia

light-ps: ## show the light stack's services
	$(CLUSTER_COMPOSE) --profile redis --profile nitter --profile redlib \
		--profile heavy --profile worker ps

deploy-local: build ## build the local image and recreate container autoregia
	$(call run_container,$(LOCAL_IMAGE))

deploy-server: ## pull the GHCR image and recreate container autoregia
	docker pull $(GHCR_IMAGE)
	$(call run_container,$(GHCR_IMAGE))

logs: ## follow container autoregia logs
	docker logs -f $(CONTAINER)

stop: ## stop and remove container autoregia
	docker rm -f $(CONTAINER) 2>/dev/null || true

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

nitter-up: nitter-config ## start the private nitter + redis containers
	@test -s $(NITTER_DIR)/secrets/sessions.jsonl || \
		{ echo "no session: create $(NITTER_DIR)/secrets/sessions.jsonl — see $(NITTER_DIR)/README.md" >&2; exit 1; }
	$(NITTER_COMPOSE) up -d

nitter-down: ## stop and remove the nitter + redis containers
	$(NITTER_COMPOSE) down

nitter-logs: ## follow nitter logs
	$(NITTER_COMPOSE) logs -f nitter

nitter-health: ## print nitter's /.health (sessions, request counters)
	@curl -fsS "http://127.0.0.1:$${NITTER_PORT:-8095}/.health" | python3 -m json.tool

# ── private Redlib (ops/redlib) ───────────────────────────────────────────────
# Independent of the app container: no SUBSYSTEMS entry, no CouchDB access.
# It proxies Reddit and serves RSS on loopback for WOS's redlib source.
REDLIB_DIR := ops/redlib
REDLIB_COMPOSE := docker compose --project-directory $(REDLIB_DIR) -f $(REDLIB_DIR)/compose.yml

redlib-build: ## build the local Redlib image
	$(REDLIB_COMPOSE) build

redlib-up: redlib-build ## build and start Redlib (127.0.0.1:8096)
	$(REDLIB_COMPOSE) up -d

redlib-down: ## stop and remove the Redlib container
	$(REDLIB_COMPOSE) down

redlib-logs: ## follow Redlib logs
	$(REDLIB_COMPOSE) logs -f redlib

redlib-health: ## print Redlib health
	@curl -fsS "http://127.0.0.1:$${REDLIB_PORT:-8096}/settings" >/dev/null && echo "redlib ok"
	@curl -fsS "http://127.0.0.1:$${REDLIB_PORT:-8096}/r/$${REDLIB_SUB:-selfhosted}.rss?sort=new" | head -c 200; echo

redlib-feed: ## print a Redlib RSS feed (REDLIB_SUB=selfhosted)
	@curl -fsS "http://127.0.0.1:$${REDLIB_PORT:-8096}/r/$${REDLIB_SUB:-selfhosted}.rss?sort=new" | head -40

# Shared by both deploy targets: same semantics as the old run.sh — host
# network, restart policy, AUTOREGIA_PORT passed explicitly, .env mounted
# read-only at /srv/.env (app/app.py load_dotenvs it; real env vars win).
define run_container
	docker rm -f $(CONTAINER) 2>/dev/null || true
	docker run -d --name $(CONTAINER) --restart unless-stopped \
		--network host \
		-e AUTOREGIA_PORT="$(AUTOREGIA_PORT)" \
		-e ACMS_DOCKER_SOCKET=/var/run/docker.sock \
		-v /var/run/docker.sock:/var/run/docker.sock:ro \
		$(ENV_MOUNT) \
		$(1)
endef
