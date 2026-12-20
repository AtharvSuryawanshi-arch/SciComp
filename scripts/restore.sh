#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ $# -lt 1 ]]; then
  echo "Usage: scripts/restore.sh <backup-file.dump.enc>" >&2
  exit 2
fi
backup="$1"
if [[ ! -f "${backup}" ]]; then
  echo "Backup file not found: ${backup}" >&2
  exit 1
fi
if [[ ! -f .env ]]; then
  echo "Missing .env. Run make setup first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

: "${POSTGRES_DB:?POSTGRES_DB is required}"
: "${POSTGRES_USER:?POSTGRES_USER is required}"
: "${BACKUP_ENCRYPTION_KEY:?BACKUP_ENCRYPTION_KEY is required}"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
target="${RESTORE_DB:-matrix_restore_${stamp}}"

if [[ "${target}" == "${POSTGRES_DB}" ]]; then
  echo "Refusing to restore over the live database '${POSTGRES_DB}'. Choose a fresh RESTORE_DB." >&2
  exit 1
fi

tmpdir="$(mktemp -d)"
trap 'rm -rf "${tmpdir}"' EXIT
plain="${tmpdir}/restore.dump"

echo "Decrypting ${backup}..."
openssl enc -d -aes-256-cbc -pbkdf2 -pass "env:BACKUP_ENCRYPTION_KEY" -in "${backup}" -out "${plain}"

exists="$(docker compose exec -T db psql -U "${POSTGRES_USER}" -d postgres -tAc \
  "SELECT 1 FROM pg_database WHERE datname='${target}'")"
if [[ "${exists}" == "1" ]]; then
  echo "Database '${target}' already exists. Refusing to overwrite it." >&2
  exit 1
fi

echo "Creating fresh database ${target}..."
docker compose exec -T db createdb -U "${POSTGRES_USER}" "${target}"

echo "Restoring into ${target}..."
docker compose exec -T db pg_restore -U "${POSTGRES_USER}" -d "${target}" --no-owner < "${plain}"

echo "Flushing sessions and verifying health and image retrieval in ${target}..."
docker compose run --rm -T --no-deps -e POSTGRES_DB="${target}" api python - <<'PY'
import os

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
import django

django.setup()

from django.conf import settings
from django.contrib.sessions.models import Session
from django.test import Client

from accounts.models import SessionIndex
from projects.models import Asset

if "testserver" not in settings.ALLOWED_HOSTS:
    settings.ALLOWED_HOSTS.append("testserver")

Session.objects.all().delete()
SessionIndex.objects.all().delete()
print("sessions flushed")

client = Client()
ready = client.get("/api/v1/health/ready/")
assert ready.status_code == 200, (ready.status_code, ready.content)
projects = client.get("/api/v1/projects/")
assert projects.status_code == 200
data = projects.json()
asset_bytes = sum(Asset.objects.values_list("byte_size", flat=True))
print("health ok; projects", data["count"], "assets", Asset.objects.count(), "asset_bytes", asset_bytes)
if data["count"]:
    slug = data["results"][0]["slug"]
    detail = client.get(f"/api/v1/projects/{slug}/")
    assert detail.status_code == 200, detail.content
    cover = detail.json()["cover"]
    image = client.get(cover["url"])
    assert image.status_code == 200, image.content
    assert image["Content-Type"] == "image/webp"
    assert len(image.content) == cover["byteSize"] > 0
    print("image retrieval ok;", cover["url"], len(image.content), "bytes")
else:
    print("no published projects in this backup; image retrieval check skipped")
PY

echo "Restore complete in fresh database '${target}'. The live database '${POSTGRES_DB}' was not modified."
echo "To serve the restored copy, point POSTGRES_DB at '${target}' in a separate stack/environment, then:"
echo "  docker compose up -d api web"
echo "  curl -fsS http://localhost:8080/api/v1/health/ready/"
echo "  curl -fsS http://localhost:8080/api/v1/projects/ | head"
echo "Verify an image URL from that response returns 200 image/webp, and that sessions were flushed (users sign in again)."
