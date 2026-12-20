SHELL := /usr/bin/env bash
.DEFAULT_GOAL := help
COMPOSE ?= docker compose

.PHONY: help setup up dev down build rebuild logs ps admin demo test api-test web-test check schema e2e backup restore reset

help:
	@echo "Matrix / Scientific Computing"
	@echo "  make setup    Create .env with random local secrets (never overwrites)"
	@echo "  make up       Build and start db, migrate, api and web on http://localhost:8080"
	@echo "  make dev      Start the hot-reload development overlay on http://localhost:5173"
	@echo "  make down     Stop services and keep data"
	@echo "  make build    Build all images"
	@echo "  make rebuild  Rebuild images without cache and start"
	@echo "  make logs     Follow container logs"
	@echo "  make admin    Interactively provision the single administrator"
	@echo "  make demo     Seed six published demo projects (requires DEBUG + DEMO_ENABLED)"
	@echo "  make test     Run API and web tests in containers"
	@echo "  make check    Lint, schema drift, migrations drift, typecheck, build and tests"
	@echo "  make schema   Regenerate api/openapi.yaml and web/src/api/schema.d.ts"
	@echo "  make e2e      Run Playwright end-to-end tests against the local stack"
	@echo "  make backup   Take an encrypted custom-format pg_dump into backups/"
	@echo "  make restore FILE=backups/...  Restore into a fresh database"
	@echo "  make reset    DESTRUCTIVE: remove containers and the Postgres volume (asks first)"

setup:
	bash scripts/setup.sh

up:
	$(COMPOSE) up -d --build
	@$(COMPOSE) ps
	@echo "Open http://localhost:8080"

dev:
	$(COMPOSE) -f compose.yaml -f compose.dev.yaml up -d --build
	@echo "Open http://localhost:5173 (Vite hot reload, Django runserver)"

down:
	$(COMPOSE) -f compose.yaml -f compose.dev.yaml down

build:
	$(COMPOSE) build

rebuild:
	$(COMPOSE) build --no-cache
	$(COMPOSE) up -d

logs:
	$(COMPOSE) logs -f --tail=200

ps:
	$(COMPOSE) ps

admin:
	$(COMPOSE) exec api python manage.py bootstrap_admin

demo:
	$(COMPOSE) exec api python manage.py seed_demo

test: api-test web-test

api-test:
	$(COMPOSE) up -d --wait db
	$(COMPOSE) run --rm --build --no-deps api sh -c "pytest -q"

web-test:
	$(COMPOSE) --profile test run --rm --build web-test

check:
	$(COMPOSE) up -d --wait db
	$(COMPOSE) run --rm --build --no-deps api sh -c "ruff check . && ruff format --check . && python manage.py makemigrations --check --dry-run && python manage.py spectacular --validate --file /tmp/openapi.yaml && diff -u openapi.yaml /tmp/openapi.yaml && pytest -q"
	$(COMPOSE) --profile test run --rm --build web-test sh -c "npm run lint && npm run typecheck && npm run test -- --run && npm run build && npm run schema:check"

schema:
	$(COMPOSE) run --rm --no-deps api sh -c "python manage.py spectacular --validate --file -" > api/openapi.yaml
	$(COMPOSE) --profile test run --rm --build --no-deps --user "$$(id -u):$$(id -g)" -v "$$PWD/api/openapi.yaml:/app/api/openapi.yaml:ro" -v "$$PWD/web/src/api:/app/web/src/api" web-test sh -c "openapi-typescript /app/api/openapi.yaml -o /app/web/src/api/schema.d.ts"

e2e:
	bash scripts/e2e.sh

backup:
	bash scripts/backup.sh

restore:
	@if [ -z "$(FILE)" ]; then echo "Usage: make restore FILE=backups/matrix-....dump.enc" >&2; exit 2; fi
	bash scripts/restore.sh "$(FILE)"

reset:
	@if [ "$(CONFIRM)" != "yes" ]; then \
		read -r -p "This deletes ALL containers and the Postgres volume. Type YES to continue: " answer; \
		if [ "$$answer" != "YES" ]; then echo "Aborted. Nothing was deleted."; exit 1; fi; \
	fi
	$(COMPOSE) -f compose.yaml -f compose.dev.yaml down -v
	@echo "Development containers and volumes removed."

