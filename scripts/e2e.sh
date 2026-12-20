#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ ! -f .env ]]; then
  echo "Missing .env. Run make setup first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

if [[ "${DEBUG:-}" != "True" && "${DEBUG:-}" != "true" ]]; then
  echo "End-to-end tests require DEBUG=True in .env (they seed demo data and clear dev rate counters)." >&2
  exit 1
fi

echo "Starting the local stack for end-to-end tests..."
docker compose up -d --build
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:8080/api/v1/health/ready/ >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
curl -fsS http://127.0.0.1:8080/api/v1/health/ready/ >/dev/null

echo "Ensuring demo data is present..."
docker compose exec -T api python manage.py seed_demo

admin_count="$(docker compose exec -T api python manage.py shell -c \
  "from accounts.models import User; print(User.objects.filter(role='admin').count())" | tail -n 1 | tr -d '\r')"
created_admin=false
if [[ "${admin_count}" == "0" ]]; then
  admin_password="${E2E_ADMIN_PASSWORD:-E2E-Admin-Password-12345!}"
  echo "Creating the development administrator e2e_admin..."
  printf 'e2e_admin\n%s\n%s\n' "${admin_password}" "${admin_password}" | \
    docker compose exec -T api python manage.py bootstrap_admin
  created_admin=true
fi

# Playwright registration runs are rate-limited to five per IP per hour. These are
# local-only test counters; clear them so repeated local e2e runs stay deterministic.
docker compose exec -T api python manage.py shell -c \
  "from accounts.models import RegistrationCounter; RegistrationCounter.objects.all().delete()"

# Reset Nginx's in-memory rate-limit buckets so repeated local e2e runs start clean.
docker compose restart web
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8080/api/v1/health/ready/ >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

echo "Running Playwright tests..."
docker compose -f compose.e2e.yaml build e2e
docker compose -f compose.e2e.yaml run --rm e2e

if [[ "${created_admin}" == "true" && "${E2E_KEEP_ADMIN:-0}" != "1" ]]; then
  echo "Removing the temporary development administrator created for this run..."
  docker compose exec -T api python manage.py shell -c "
from accounts.models import User
from accounts.services import revoke_user_sessions
user = User.objects.filter(username='e2e_admin', role='admin').first()
if user is not None and not user.projects.exists():
    revoke_user_sessions(user)
    user.delete()
    print('removed e2e_admin')
"
fi
