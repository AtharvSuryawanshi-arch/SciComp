# Deploy Matrix on Railway (Free plan)

This guide uses Railway's **Free plan** with one project and three services:

```text
postgres   Railway single-node PostgreSQL + 0.5 GB volume
api        Django/Gunicorn built from api/Dockerfile
web        Nginx + built React app built from web/Dockerfile
```

The web service is the only public service. It proxies `/api/` to `api.railway.internal:8000`, so the app remains single-origin. Railway's edge terminates HTTPS and overwrites `X-Forwarded-Proto`, `X-Real-IP` and `X-Forwarded-For`.

Current Free-plan limits to expect (verify in the Railway dashboard because terms change):

- one project, up to three services, each up to 1 vCPU / 0.5 GB RAM;
- `*.up.railway.app` domain per service, no custom domains on container services;
- one 0.5 GB Postgres volume; databases sleep and wake with the services;
- `$5` of usage per month, no credit card required;
- new accounts get a 30-day trial with 1 GB RAM, no sleeping and custom domains; switch to the Free plan after the trial before services stop.

## 1. Push the repository

Railway deploys from a Git repository or from the Railway CLI. If using GitHub, commit and push this repository to a private or public GitHub repository. The repository root is the build context; the Dockerfiles already reference files from the root.

## 2. Create the Railway project and Postgres

1. Sign in at [railway.com](https://railway.com) and create an empty project.
2. Choose **New → Database → PostgreSQL** (or **Add PostgreSQL**). Rename the service to `postgres` so the variable reference below is predictable.
3. Confirm the database service has a volume attached. Railway creates a single-node Postgres database and variables including `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and `PGPASSWORD`.

Do not copy the database password into the repository. Use Railway variable references instead.

## 3. Create the API service

1. **New → GitHub Repo** and choose this repository. Name the service `api`.
2. In **Settings → Build**, set the Dockerfile path to `api/Dockerfile`. Alternatively create a service variable named `RAILWAY_DOCKERFILE_PATH` with value `api/Dockerfile`. Leave the build context/repo root unchanged. Railway uses the final (`prod`) stage of the Dockerfile.
3. In **Settings → Deploy**, set the start command to:

   ```sh
   sh -c "python manage.py migrate --noinput && exec gunicorn config.wsgi:application --bind 0.0.0.0:8000 --workers 1 --timeout 60 --access-logfile - --error-logfile -"
   ```

   The `migrate --noinput` runs before Gunicorn on each API restart. The Free plan has one replica, so this is safe. `--workers 1` is deliberate for the 0.5 GB-per-service limit; raise it only on Hobby or with more memory.
4. Add these API variables in the **Variables** tab:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | `${{postgres.DATABASE_URL}}` (use the actual database service name if different) |
   | `DJANGO_SECRET_KEY` | a fresh random value, e.g. `python3 -c "import secrets; print(secrets.token_urlsafe(64))"` |
   | `DEBUG` | `False` |
   | `DEMO_ENABLED` | `False` |
   | `ALLOWED_HOSTS` | `${{web.RAILWAY_PUBLIC_DOMAIN}},api.railway.internal,localhost,127.0.0.1` |
   | `CSRF_TRUSTED_ORIGINS` | `https://${{web.RAILWAY_PUBLIC_DOMAIN}}` |
   | `SITE_ORIGIN` | `https://${{web.RAILWAY_PUBLIC_DOMAIN}}` |
   | `CONTACT_EMAIL` | your real contact address |
   | `DJANGO_COOKIE_SECURE` | `True` |
   | `DJANGO_SECURE_SSL_REDIRECT` | `True` |
   | `DJANGO_HSTS_SECONDS` | `31536000` |
   | `TRUST_PROXY_HTTPS` | `True` |

   `ALLOWED_HOSTS` must contain the public **web** domain because Nginx forwards the browser's Host header to the API. Do not generate a public domain for the API service; it is reached only through Railway private networking.

## 4. Create the web service

1. **New → GitHub Repo** and choose the same repository. Name the service `web`.
2. In **Settings → Build**, set the Dockerfile path to `web/Dockerfile` (or set `RAILWAY_DOCKERFILE_PATH=web/Dockerfile`). The build uses the `prod` target and builds the React app with `VITE_CONTACT_EMAIL` as a build argument.
3. Add these web variables:

   | Variable | Value |
   |---|---|
   | `PORT` | `8080` |
   | `API_UPSTREAM` | `api.railway.internal:8000` |
   | `VITE_CONTACT_EMAIL` | your real contact address (build-time value; redeploy after changing it) |
   | `RAILWAY_DOCKERFILE_PATH` | `web/Dockerfile` (if not set in Build settings) |

   The Nginx template listens on `${PORT}` and proxies to `${API_UPSTREAM}`. The default image values are `PORT=80` and `API_UPSTREAM=api:8000` for local Compose; Railway overrides them.
4. In **Settings → Networking**, generate a public domain for **web only**. If Railway asks for a target port, use `8080`. The generated hostname is the `RAILWAY_PUBLIC_DOMAIN` referenced by the API variables.
5. Optionally set the web service healthcheck path to `/api/v1/health/ready/` (this check goes through Nginx to the API). Ensure the API service is deployed and healthy before relying on it.

## 5. Deploy and verify

1. Deploy the **api** service first (or redeploy it after setting all variables) and inspect its logs for migrations and Gunicorn startup.
2. Deploy the **web** service.
3. Open `https://<web-service>.up.railway.app/api/v1/health/ready/`; it should return `{"status":"ok"}`.
4. Open the root domain; the six seeded projects will not be present because `DEMO_ENABLED=False` and `seed_demo` refuses production. The archive starts empty until projects are uploaded.
5. If you get a 502 from the web domain, check that the API service is named `api`, that its Gunicorn process is listening on `8000`, and that `API_UPSTREAM` is `api.railway.internal:8000`. The API is private-only, so there is no public API URL to open.

## 6. Provision the administrator

The only supported administrator creation is the interactive `bootstrap_admin` command. Use the Railway CLI:

```bash
# One way to install the CLI without adding project dependencies:
npx @railway/cli login
npx @railway/cli link
npx @railway/cli ssh --service api
```

Inside the API container:

```bash
python manage.py bootstrap_admin
```

The command prompts for a username and a hidden password, refuses a second administrator and creates the role without Django superuser powers. If `railway ssh` refuses because the API has no public domain, temporarily generate a public domain for the API service (or use the service instance ID from the Railway command palette), run the command, then remove the temporary API domain.

## 7. Updating and backups

- With GitHub connected, push to the deployed branch; Railway rebuilds/redeploys. The API start command runs migrations.
- With CLI deploys: `npx @railway/cli up --service api` and `npx @railway/cli up --service web`.
- The repository's `scripts/backup.sh` is written for the Docker Compose `db` service and does not work unchanged against Railway. For Railway Postgres, run `pg_dump` from your machine against the database's public connection URL (Railway exposes a public URL when needed), encrypt it, and copy it off-host. Keep the encryption key separate. A restore into a fresh database and periodic restore drill are still required.
- The Free plan has a single 0.5 GB database volume. Matrix stores normalized images in PostgreSQL, so image-heavy accounts consume database storage. Raise the plan or move to a larger managed Postgres when you outgrow it.

## Free-plan behavior

- Services, including databases, sleep after 5–10 minutes without outbound traffic and wake on the next request/connection. The first visit after idle can be slow; data remains.
- When the monthly `$5` usage credit is exhausted, services stop until the next billing cycle. Volumes and database data are kept.
- Container services on Free use `*.up.railway.app`; custom domains and always-on services require Hobby ($5/month at the time of writing).
- After the 30-day trial, explicitly move the project to the Free plan or services will stop.
