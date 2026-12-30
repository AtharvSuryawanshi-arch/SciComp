# Matrix / Scientific Computing

Matrix is a public library of scientific computing projects. Every project answers one question twice: an **Explanation** for a curious reader and the author's **Original** technical document, including the derivation and code samples. Both documents live at the same URL, and switching views is a shareable history change.

This repository contains the complete application: Django 5.2 LTS REST API, PostgreSQL 17, React 19 + Vite frontend, Nginx single-origin deployment, Docker Compose environments, tests, Playwright end-to-end coverage, CI, encrypted backup/restore scripts and production deployment files.

## Quick start (clean clone)

Requirements on the host: Docker Engine with Compose, Make and Python 3 (standard library only). No Python project packages, Node packages or global installs are required on the host.

```bash
make setup     # creates .env with fresh random secrets; never overwrites it
make up        # builds db, one-shot migrations, API and web; waits for health
make admin     # interactive, hidden-password bootstrap of the single administrator
make demo      # optional, idempotent local demo data; refuses production
```

Open <http://localhost:8080>.

`make setup` copies `.env.example` to `.env`, generates random `POSTGRES_PASSWORD`, `DJANGO_SECRET_KEY` and `BACKUP_ENCRYPTION_KEY`, and chmods `.env` to `600`. `.env` is gitignored and excluded from Docker build contexts. If `.env` already exists it is left untouched.

Startup commands and their Compose equivalents:

| Make target | Equivalent / purpose |
|---|---|
| `make setup` | `bash scripts/setup.sh` |
| `make up` | `docker compose up -d --build` (port published only on loopback: `127.0.0.1:8080`) |
| `make dev` | `docker compose -f compose.yaml -f compose.dev.yaml up -d --build` (Vite on `:5173`, Django runserver hot reload) |
| `make down` | `docker compose -f compose.yaml -f compose.dev.yaml down` (volumes and data preserved) |
| `make build` / `make rebuild` | build images / no-cache rebuild and restart |
| `make logs` | follow container logs |
| `make ps` | show service health |
| `make admin` | `docker compose exec api python manage.py bootstrap_admin` |
| `make demo` | `docker compose exec api python manage.py seed_demo` |
| `make test` | API pytest against PostgreSQL + web Vitest/Testing Library, both in containers |
| `make check` | Ruff, format, migration drift, schema drift, API tests, ESLint, strict typecheck, web tests, build, generated client drift |
| `make e2e` | Playwright against the local Compose stack (`scripts/e2e.sh`) |
| `make backup` | encrypted custom-format `pg_dump` into `backups/` |
| `make restore FILE=backups/...` | restore into a fresh database; live database is never overwritten |
| `make reset` | **destructive**; removes containers and the Postgres volume after asking for `YES` |

`make reset` is the only target that deletes persistent data. It is never run automatically. `make down` preserves the named `matrix_pgdata` volume.

## Why this architecture

The application deliberately stays at three runtime pieces plus PostgreSQL instead of splitting into more services:

- **Django** supplies password hashing (Argon2 first), sessions, ORM migrations, relational constraints and `transaction.atomic` saves. The project, edition, asset and audit lifecycle is relational and benefits from row locks and atomic saves.
- **Python/Pillow** is convenient for streaming-limit checks, decompression limits, orientation handling and re-encoding every uploaded image to bounded static WebP.
- **React** owns the reader, editor and moderation UI. It fetches only JSON and image bytes from the same origin.
- **PostgreSQL** holds sessions, metadata, Markdown and bounded normalized image bytes in an image table (`projects_asset` with a `bytea` column). Lists always defer/omit `data`; binary bytes are selected only when streaming an image. No Redis, separate job system or public uploads directory is needed. The repository favors atomic saves, easy restores and one access policy over tiny backups.
- **Nginx** is the single origin in production: it serves the built React app, proxies `/api/` to Gunicorn, applies IP rate limits, body limits and security headers, and falls back to `index.html` only for frontend routes (file-like missing paths return 404).
- **Django session cookies and CSRF** are used; there are no browser-stored bearer tokens. No Django admin route is installed or exposed. Moderation is a React console backed by explicit server-side role checks.

Image operations stay behind `projects.storage.AssetStorage`, leaving a seam for private object storage later. User-visible image responses are normalized WebP only, served with `private, no-store` and `nosniff`.

## Repository map

```text
api/                    Django project, apps (accounts, projects, moderation, common), tests, fixtures
web/                    React + Vite app, CSS modules, tests, Playwright specs
shared/fixtures/        Cross-parser Markdown fixtures used by Python and Vitest
deploy/nginx/           Nginx template, proxy include, security headers, production real-IP include
deploy/caddy/           Production TLS edge Caddyfile
docs/example-bundle/    The five example files plus metadata.json
docs/heat-equation-example.zip  Downloadable example bundle for documentation
docs/deploy-railway.md  Railway Free deployment worksheet
e2e/                    Playwright runner image
scripts/                setup, backup, restore, OpenAPI export and e2e scripts
compose.yaml            db, migrate (one-shot), api, web + test profile
compose.dev.yaml        bind mounts and hot reload overlay
compose.prod.yaml       production override with TLS edge (Caddy), non-root images, restart policies
compose.e2e.yaml        host-network Playwright runner
.github/workflows/ci.yml
```

## Configuration

`.env.example` documents all local variables. `scripts/setup.sh` generates random values for the three secrets. Do not commit `.env`.

| Variable | Default / notes |
|---|---|
| `POSTGRES_DB` | `matrix` |
| `POSTGRES_USER` | `matrix` |
| `POSTGRES_PASSWORD` | generated by `make setup`; no default password is shipped |
| `DATABASE_URL` | optional; when set, overrides `POSTGRES_HOST/DB/USER/PASSWORD` (managed Postgres, Railway/Neon connection strings) |
| `POSTGRES_SSLMODE` / `POSTGRES_CHANNEL_BINDING` | optional managed-Postgres TLS settings when using the individual `POSTGRES_*` variables |
| `DJANGO_SECRET_KEY` | generated by `make setup`; required when `DEBUG=False`; placeholder values are refused in production |
| `DEBUG` | `True` for local Compose; production override forces `False` |
| `DEMO_ENABLED` | `True` locally; production override forces `False`; `seed_demo` refuses unless both `DEBUG=True` and `DEMO_ENABLED=True` |
| `ALLOWED_HOSTS` | comma-separated Django hosts |
| `CSRF_TRUSTED_ORIGINS` | comma-separated origins for production/public hostnames |
| `SITE_ORIGIN` | canonical public origin, e.g. `http://localhost:8080` |
| `CONTACT_EMAIL` | removal/privacy contact shown on About; baked into the web build as `VITE_CONTACT_EMAIL` |
| `DJANGO_COOKIE_SECURE` | `False` locally; production override sets `True` |
| `DJANGO_SECURE_SSL_REDIRECT` | `False` locally; production override sets `True` |
| `DJANGO_HSTS_SECONDS` | `0` locally; production override sets `31536000` |
| `TRUST_PROXY_HTTPS` | `False` locally; production override sets `True` and uses only the trusted edge protocol header |
| `BACKUP_ENCRYPTION_KEY` | generated by `make setup`; required by backup/restore scripts; keep it away from backups |
| `DOMAIN` | production override only; set the public hostname before TLS deployment |
| `GUNICORN_WORKERS` | optional, default `3` |

The API also needs `POSTGRES_HOST=db` and `POSTGRES_PORT=5432` inside Compose; those are set by the Compose services.

## File contract and lifecycle

- Metadata fields: title 3–100, summary 20–280, 1–5 distinct lowercase tags matching `[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?`, optional canonical `https://github.com/OWNER/REPO` (no credentials, port, query, fragment or extra segments; trailing slash normalized; never fetched), `explanationAssisted` default false, cover/banner alt 1–180. Unknown JSON fields are rejected.
- A save is a flat multipart bundle: `metadata` JSON string, `cover`, `banner`, `explanation` (`.md`), `original` (`.md`) and zero to twelve repeated `figures` parts. Filenames `back1`/`back2` and `mkd1`/`mkd2` (or `md1`/`md2`) are auto-assigned by the editor; the four primary slots can also be assigned manually and are renamed to canonical roles on submission.
- Markdown is strict UTF-8, optional BOM stripped, CRLF normalized, NUL and whitespace-only documents rejected, maximum 256 KiB. Images are at most 4 MiB input and 16 megapixels, total raw files per save at most 16 MiB, normalized images per bundle at most 16 MiB. Covers and banners are center-cropped to 1200×750 and 1800×600 (requiring at least 600×375 and 900×300 after EXIF orientation); figures keep aspect ratio, max longest edge 2400px without enlargement; all are re-encoded static WebP quality 88 with metadata stripped. SVG, GIF, PDF and archives are rejected; deceptive extensions and malformed/truncated/animated images fail validation.
- Figures use inline Markdown image syntax such as `![Temperature at four times](profiles.png)`. Inline/fenced code and math are ignored by the CommonMark parser; raw HTML, reference-style images, titles, remote/path/encoded references, missing figures and unused figures are rejected with document locations. Missing and unused figure checks run on both documents. Python and TypeScript use the shared fixtures in `shared/fixtures/markdown-cases.json`.
- Draft saves create/replace only the `draft` edition. Retained images are copied from the exact current editor edition after rechecking ownership and references under locks. Publishing promotes the draft in one transaction, removes the old live edition, sets `firstPublishedAt` once and updates `lastPublishedAt`; re-publishing keeps the original feed position. Unpublishing moves live-to-draft or deletes the live edition when a newer draft exists. Deleting permanently removes both editions and all image bytes, so previously copied image URLs stop serving.
- Every existing-project write requires `If-Match: "<project version>"`: missing is 428, stale is 412 with “This project changed elsewhere. Reload saved version.”, invalid lifecycle transitions are 409. Every mutation locks the account before the project (and consistent ordering for multiple accounts), rechecks active status/role inside the lock, and increments the version and `updatedAt` once. Quotas: 30 projects per author and 256 MiB of normalized assets per account counting both slots; defaults are enforced inside the save transaction.
- Exactly one administrator is provisioned by the interactive `bootstrap_admin` command with hidden password input. A second admin is refused. Admin is an application role only: `is_staff` and `is_superuser` are constrained to false and no Django admin routes are installed. Admin moderation cannot read another author's private draft or edit their work.
- Account removal revokes target sessions through the session index, deletes owned projects, records the handle in `UsernameReservation`, writes an `AuditEvent` with actor snapshot/affected project count, and refuses self/admin removal. Password change updates the session hash and invalidates all other sessions. There is no public password reset by unverified email; operator recovery only via `python manage.py changepassword` after manual identity verification. Without proof, recovery is unavailable.
- Audit events retain no manuscript bytes, passwords or session data and are pruned after 180 days by maintenance. `run_maintenance` also deletes expired session rows and stale session-index entries.

## HTTP API

Base path `/api/v1/`, trailing slash required, JSON unless multipart save or image stream. Dates are ISO-8601 UTC; nullable values are explicit. List responses are `{count,page,pageSize,results}`. Errors have shape `{error:{code,message,fields,requestId}}`; `X-Request-ID` is set on responses. Every unsafe `/api/` request (including anonymous login/register) requires the double-submit CSRF cookie and `X-CSRFToken` header. Anonymous requests return 401 with `WWW-Authenticate: Session` where authentication is required. API data uses `Cache-Control: no-store`.

| Method and path | Contract |
|---|---|
| `GET /session/` | Ensure CSRF cookie; `{user: null or {id,username,role}, csrfToken}` |
| `POST /auth/register/` | `{username,password,passwordConfirm}` → 201 session payload; rate-limited DB counter 5/IP/hour plus Nginx minute limit |
| `POST /auth/login/` | `{username,password}` → session payload; generic failure |
| `POST /auth/logout/` | Flush session → 204 |
| `POST /auth/password/` | `{currentPassword,newPassword,passwordConfirm}` → session payload; other sessions revoked |
| `GET /projects/` | `q` ≤100, `tag`, `sort=newest\|oldest`, `page`; 12/page; search title/summary/author; AND tag; ordered by `firstPublishedAt` then id in requested direction |
| `GET /tags/` | Sorted live tags with live counts |
| `GET /projects/{slug}/` | Public detail: card + banner, figures, explanation, original, explanationAssisted |
| `GET /assets/{assetId}/` | WebP bytes with correct length, `nosniff`, `private, no-store`; live edition or owner of draft only; otherwise 404 |
| `GET /me/projects/` | Own projects newest updated first, 12/page: id, slug, title, status, version, updatedAt + root `usageBytes` |
| `POST /me/projects/` | Complete multipart bundle → 201 editor payload + `ETag` |
| `GET` / `PUT /me/projects/{id}/` | Editor payload (`draft` if present else `live`) + `ETag`; PUT replaces draft via complete multipart bundle and `If-Match` |
| `POST /me/projects/{id}/publish/` / `unpublish/` | Empty body + `If-Match` → editor payload + `ETag` |
| `DELETE /me/projects/{id}/` | `If-Match` and JSON `{confirmSlug[,reason for admin owner]}` → 204 |
| `GET /admin/users/` | Admin only; `q` by handle, 25/page; id, username, role, joinedAt, projectCount |
| `GET /admin/projects/` | Admin only; `q` by title/slug/author, 25/page; id, slug, author, current editor title, status, version, updatedAt |
| `DELETE /admin/users/{id}/` | `{confirmUsername,expectedProjectCount,reason}` → 204; count mismatch 409 |
| `DELETE /admin/projects/{id}/` | `If-Match` and `{confirmSlug,reason}` → 204 |
| `GET /admin/activity/` | `q` by action or target UUID, 25/page, newest first |
| `GET /health/live/`, `/health/ready/` | Process health / database readiness; minimal JSON, 503 when unavailable |

The generated OpenAPI schema is committed at `api/openapi.yaml`; generated TypeScript types are committed at `web/src/api/schema.d.ts`. Regenerate/check with `make schema` and `make check` (or CI drift jobs). Public cards, editor payloads, admin lists and error envelopes are documented in the schema, including error examples.

## Frontend routes

| Route | Name |
|---|---|
| `/` | Recent projects feed: search, tag, newest/oldest, 12/page, URL state, skeletons, empty/error/offline states, `/` focuses search |
| `/p/:slug` | Reader, default Explanation; `?view=original`; unknown view normalizes to Explanation; sticky switch via history push; prefixed heading IDs, TOC, direct hash support, Copy link + fallback URL, KaTeX, local Prism code blocks with Copy code |
| `/about` | Archive purpose, two views, formats, attribution, rights/responsibility, removal contact and password limitation |
| `/login`, `/register` | Accessible forms, safe internal return route only, CSRF/session handling, password limitations |
| `/account` | Immutable handle, change password, logout |
| `/studio` | Author project list: Draft / Published / Published with changes / Unpublished, New/Edit/View live/Unpublish/Delete (with exact confirmations), storage usage |
| `/studio/new`, `/studio/:id` | Basics → Files → Preview, reversible steps, drag/drop + manual slots, thumbnails/sizes, missing/unused figure feedback, unsaved-change blocker, XHR upload progress, explicit Save draft, publish only saved version, reauthentication dialog on session expiry, private real-reader preview |
| `/admin` | Users/Projects/Activity tabs, paginated debounced search, exact confirmations, reasons, self-removal disabled, audit view |
| `*` | Helpful 404; route error boundary also provided |

Private routes (`/account`, `/studio*`, `/admin`, `/login`, `/register`) set `noindex`; page titles reflect project and selected view. Theme defaults to system, cycles light/dark/system and persists locally. Light/dark palettes, 232px/196px rails, 56px mobile bar with focus-trapped drawer, 44px touch targets, reduced-motion support, skip link, landmarks and visible focus are implemented. Typography is bundled IBM Plex Sans/Mono; font licenses are in `web/public/licenses/`. No runtime CDN is used.

## Example multipart request

An example downloadable bundle is in [`docs/heat-equation-example.zip`](docs/heat-equation-example.zip), with individual files also in [`docs/example-bundle/`](docs/example-bundle/). Extract it locally and add the individual files; the server never unpacks archives. The metadata is:

```json
{
  "title": "Why does a heated rod cool down?",
  "summary": "Follow a cooling rod from a familiar observation to an exact solution of the one-dimensional heat equation.",
  "tags": ["pde", "python", "heat-transfer"],
  "githubUrl": null,
  "explanationAssisted": true,
  "coverAlt": "Temperature profiles flattening over time",
  "bannerAlt": "A family of decaying sine curves on a fixed interval",
  "retained": {"cover": null, "banner": null, "figures": []}
}
```

Session/CSRF acquisition, registration, upload, publish and an update retaining images:

```bash
BASE=http://localhost:8080/api/v1
COOKIES=$(mktemp)
SESSION=$(curl -sS -c "$COOKIES" "$BASE/session/")
CSRF=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["csrfToken"])' <<<"$SESSION")

# Register and sign in. The returned session payload carries a refreshed CSRF token.
REGISTER=$(curl -sS -b "$COOKIES" -c "$COOKIES" \
  -H "X-CSRFToken: $CSRF" -H 'Content-Type: application/json' \
  -d '{"username":"ada_writer","password":"CorrectHorseBattery9","passwordConfirm":"CorrectHorseBattery9"}' \
  "$BASE/auth/register/")
CSRF=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["csrfToken"])' <<<"$REGISTER")

# First save: no retained assets. Fill metadata from the example file.
UPLOAD=$(curl -sS -b "$COOKIES" -c "$COOKIES" -H "X-CSRFToken: $CSRF" \
  -F "metadata=<docs/example-bundle/metadata.json" \
  -F "cover=@docs/example-bundle/back1.png" \
  -F "banner=@docs/example-bundle/back2.png" \
  -F "explanation=@docs/example-bundle/mkd1.md" \
  -F "original=@docs/example-bundle/mkd2.md" \
  -F "figures=@docs/example-bundle/profiles.png" \
  -D /tmp/upload-headers.txt \
  "$BASE/me/projects/")
PROJECT_ID=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])' <<<"$UPLOAD")
echo "Project: $PROJECT_ID, ETag: $(grep -i '^etag:' /tmp/upload-headers.txt)"

# Publish the saved draft using its quoted version.
PUBLISH=$(curl -sS -b "$COOKIES" -c "$COOKIES" -X POST \
  -H "X-CSRFToken: $CSRF" -H 'If-Match: "1"' \
  "$BASE/me/projects/$PROJECT_ID/publish/")

# Load the saved edition, then save an edit that retains every image by asset id.
EDITOR=$(curl -sS -b "$COOKIES" -c "$COOKIES" "$BASE/me/projects/$PROJECT_ID/")
python3 -c '
import json, sys
p = json.load(sys.stdin)
print(json.dumps({
  "title": p["title"], "summary": p["summary"], "tags": p["tags"],
  "githubUrl": p["githubUrl"], "explanationAssisted": p["explanationAssisted"],
  "coverAlt": p["cover"]["alt"], "bannerAlt": p["banner"]["alt"],
  "retained": {"cover": p["cover"]["id"], "banner": p["banner"]["id"],
               "figures": [f["id"] for f in p["figures"]]}
}))
' <<<"$EDITOR" > /tmp/meta.json
curl -sS -b "$COOKIES" -c "$COOKIES" -X PUT \
  -H "X-CSRFToken: $CSRF" -H 'If-Match: "2"' \
  -F "metadata=</tmp/meta.json" \
  -F "explanation=@docs/example-bundle/mkd1.md" \
  -F "original=@docs/example-bundle/mkd2.md" \
  "$BASE/me/projects/$PROJECT_ID/"
```

The last snippet's `EDITOR` request is only used to read asset IDs; the actual PUT sends the two Markdown documents as fresh `.md` file parts and retains the cover, banner and figure by ID. `If-Match` is the project version from the previous response (`ETag` / `version`). Do not set multipart `Content-Type` manually in a browser; send `X-CSRFToken` on every unsafe same-origin request.

## Testing and verification

All tests run in containers against PostgreSQL:

```bash
make test      # API pytest (separate PostgreSQL test DB) + web Vitest/Testing Library
make check     # static checks, drift checks, builds and tests
make e2e       # Playwright: register, upload, publish, edit, stale save, moderation, reader, axe
```

- API: pytest-django creates a separate PostgreSQL test database. Coverage includes session/CSRF enforcement (including anonymous login), auth lifecycle and password-change session revocation, bundle validation and image limits, CommonMark image parsing and cross-parser fixtures, publish/unpublish transitions, stale 412/missing 428/rollback, quotas, admin removal/audit/session revocation/handle reservation, maintenance and seed idempotence.
- Web: Vitest/Testing Library covers URL/tag/GitHub validation, safe redirects, date formatting, the shared Markdown fixtures, KaTeX/error fallback, link/image safety, language fallback, table containers, file classification and card semantics.
- Playwright: runs against the built Nginx single-origin stack, including logged-in upload/preview/save/publish, guest visibility before/after publish, image retention, stale-save local-edit preservation, moderation with exact confirmations, history/view restoration, direct heading links, keyboard shortcuts, mobile drawer focus return, no horizontal overflow at 360/768/1440 in light/dark, no console errors and axe scans on feed/reader.
- CI (`.github/workflows/ci.yml`) runs PostgreSQL-backed API tests, migration drift, OpenAPI export/schema drift, Ruff, ESLint, strict TypeScript, Vitest, production build, generated-client drift, Compose smoke and Playwright.

Local verification performed in this working copy: `make check` passed (API pytest 30, web Vitest 60, Ruff, ESLint, strict TypeScript, migration drift, OpenAPI schema drift, generated client drift and the production build); Playwright 9 passed including axe scans; the encrypted backup and isolated restore drill succeeded with health, session-flush and image-retrieval checks; light/dark screenshots at 360/768/1440 were inspected with no page-wide horizontal overflow or console errors; and the development hot-reload overlay was started and verified. Production TLS is configured but was not deployed to a public host here; treat production readiness as requiring the checklist below on the target host.

### Backup and recovery drill

`make backup` runs a custom-format `pg_dump -Fc` inside the `db` container, encrypts it on the host with OpenSSL AES-256-CBC/PBKDF2 using `BACKUP_ENCRYPTION_KEY`, writes `backups/matrix-<UTC>.dump.enc`, limits files to `600`, removes local encrypted files older than 14 days, and prints an off-host copy example. Copy backups off-host (for example with `rsync`/object storage); keep the encryption key separate.

Restore into a fresh database only:

```bash
make backup
make restore FILE=backups/matrix-20260101T030000Z.dump.enc
# or: RESTORE_DB=matrix_restore_demo make restore FILE=...
```

`scripts/restore.sh` decrypts to a private temporary directory, refuses to overwrite the live `POSTGRES_DB` or an existing database, creates a fresh target, runs `pg_restore`, flushes `django_session` and the session index, then verifies `/health/ready/`, the public project list and one image stream through Django's request stack (content type `image/webp` and matching byte count). It never modifies the live database. To serve the restored copy, point a separate stack/environment at the restored database name, restart API/web, check `GET /api/v1/health/ready/`, fetch `/api/v1/projects/`, and verify an image URL returns 200 `image/webp`. Users must sign in again because sessions were flushed.

Scheduled maintenance (example host cron; adjust paths):

```cron
# Daily backup at 03:15 UTC; copy resulting encrypted files off-host separately.
15 3 * * * cd /srv/matrix && ./scripts/backup.sh >> /var/log/matrix-backup.log 2>&1
# Daily cleanup: expired sessions/index entries and audit events older than 180 days.
30 3 * * * cd /srv/matrix && docker compose exec -T api python manage.py run_maintenance >> /var/log/matrix-maintenance.log 2>&1
```

Run a restore drill at least monthly against a fresh database; do not test restores by overwriting production.

## Production deployment

The production overlay is `compose.prod.yaml`:

```bash
# In .env: set production values, for example:
# DEBUG=False
# DEMO_ENABLED=False
# ALLOWED_HOSTS=matrix.example.org
# CSRF_TRUSTED_ORIGINS=https://matrix.example.org
# SITE_ORIGIN=https://matrix.example.org
# CONTACT_EMAIL=ops@example.org
# DOMAIN=matrix.example.org
docker compose -f compose.yaml -f compose.prod.yaml up -d --build
docker compose -f compose.yaml -f compose.prod.yaml exec api python manage.py bootstrap_admin
```

What the overlay does:

- Builds `api`/`migrate` at the `prod` Docker target (no dev/test dependencies) and `web` at the production Nginx target. API and web run as a non-root `app` user; `web` does not publish a host port.
- Forces `DEBUG=False`, `DEMO_ENABLED=False`, secure cookies, HTTPS redirect, HSTS and trusted-proxy HTTPS handling on the API.
- Adds a Caddy TLS edge with automatic HTTPS on 80/443. Caddy is the only trusted edge supplying `X-Forwarded-Proto`/`X-Forwarded-For`; the Nginx `real-IP` snippet trusts only the fixed edge address `172.30.0.10` on the fixed production network `172.30.0.0/24`. If that subnet conflicts on the host, change both the network subnet and `deploy/nginx/realip.prod.conf`.
- Keeps PostgreSQL on the named volume, uses restart policies, and relies on Compose health checks (database → one-shot migrate → API → web → edge).
- Never mounts `.env` into images; secrets are passed at runtime. Build contexts exclude `.env`, backups, node_modules and local demo archives.

Before exposing the site publicly, complete this checklist:

1. Fresh host with Docker, Make, Python 3; clone; `make setup`; replace all placeholder secrets; do not reuse development secrets or `BACKUP_ENCRYPTION_KEY`.
2. Set production `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `SITE_ORIGIN`, `CONTACT_EMAIL` and `DOMAIN`. Ensure the hostname resolves to the host and ports 80/443 are reachable for Caddy. Keep the edge Caddy config and certificate volumes persistent.
3. Start with the production override, check all health checks, run `migrate`, and provision exactly one administrator with the interactive bootstrap command. Confirm a second bootstrap is refused.
4. Confirm demo seeding is refused in production (`make demo` through the production override should fail because `DEBUG`/`DEMO_ENABLED` are false).
5. Verify security headers and HTTPS redirect/HSTS at the public hostname; confirm only the edge/Caddy publishes ports and the API/web are not directly reachable.
6. Create a first encrypted backup, copy it off-host, and perform a restore drill into a fresh database on the host. Verify health, public listing, an image response (`image/webp`), and that restored sessions were flushed.
7. Schedule daily encrypted backups with off-host transfer and daily `run_maintenance`.
8. Verify media upload limits and 429 behavior through the real edge (including `Retry-After`), and check container logs use request IDs.
9. Perform a final accessibility/keyboard/contrast check and a light/dark render check at 360/768/1440 on the production host.

The local Compose stack is not a production readiness certificate. TLS and the production override were validated structurally with `docker compose config`, not deployed to a public host in this environment.

### Railway Free deployment

Railway’s Free plan fits this repository as one project with three services (`web`, `api`, `postgres`) and a 0.5 GB Postgres volume. The Nginx image is now templated with `PORT` and `API_UPSTREAM`, and Django accepts a managed `DATABASE_URL`; see [`docs/deploy-railway.md`](docs/deploy-railway.md) for the exact dashboard/CLI settings, variables, migration command, admin bootstrap and free-plan caveats.

## Limitations and troubleshooting

- **No public password reset by unverified email.** There is no email verification requirement or reset flow; operator recovery is only `python manage.py changepassword` after manual identity verification. Without proof, recovery is unavailable.
- No comments, likes, payments, collaboration, AI generation/AI detection, repository ingestion, code execution or arbitrary downloadable attachments in v1. GitHub links are displayed, never fetched. Previously downloaded copies of pages or images cannot be revoked by unpublishing or removal.
- **429 responses:** Nginx limits are shared by IP for login (10/min), registration (5/min Nginx plus 5/hour DB counter), bundle writes (20/min), general API (180/min) and assets (a larger burst). Wait for `Retry-After`; registration limits reset on the next UTC hour. Local e2e clears only the dev DB registration counters and restarts Nginx to reset in-memory buckets.
- **`make up` shows a service unhealthy:** run `make logs`. Common causes are an existing process on port 8080, a stale `.env` with placeholder `DJANGO_SECRET_KEY`, or missing permissions on `backups/`. Check `docker compose ps` and `curl -i http://localhost:8080/api/v1/health/ready/`.
- **Upload rejected:** check the returned `error.fields`. The editor shows field-level errors and server messages; common causes are a missing cover/banner, an unused figure, a missing figure reference, an uppercase figure basename, files over 4 MiB, images over 16 megapixels, an SVG/GIF/PDF/archive, or a deceptive extension (content type is verified against extension). Rename invalid figures to lowercase `[a-z0-9][a-z0-9_-]{0,62}\.(png|jpe?g|webp)` and add them again.
- **Schema or client drift:** run `make schema`; `make check` regenerates the schema into a temporary file and diffs both `api/openapi.yaml` and `web/src/api/schema.d.ts`, so committed drift fails the check.
- **Migration drift:** run `docker compose exec api python manage.py makemigrations` only if you are intentionally changing models; CI and `make check` fail on uncommitted model changes.
- **Restore conflicts:** the restore script refuses to overwrite any existing database. Pick a fresh `RESTORE_DB`; after key rotation you must keep the old key to decrypt old backups.
- **Password/account recovery:** use the documented operator recovery after identity verification; do not add an unverified email reset.
# SciComp
# SciComp
