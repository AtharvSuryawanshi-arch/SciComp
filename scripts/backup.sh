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

: "${POSTGRES_DB:?POSTGRES_DB is required}"
: "${POSTGRES_USER:?POSTGRES_USER is required}"
: "${BACKUP_ENCRYPTION_KEY:?BACKUP_ENCRYPTION_KEY is required}"

if [[ "${BACKUP_ENCRYPTION_KEY}" == "change-me" ]]; then
  echo "Set a real BACKUP_ENCRYPTION_KEY in .env before taking encrypted backups." >&2
  exit 1
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "openssl is required on the host to encrypt backups." >&2
  exit 1
fi

mkdir -p backups
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="backups/matrix-${stamp}.dump.enc"

echo "Dumping ${POSTGRES_DB} to ${out} (custom format, AES-256 encrypted)..."
docker compose exec -T db pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Fc \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass "env:BACKUP_ENCRYPTION_KEY" -out "${out}"

chmod 600 "${out}"
echo "Wrote ${out} ($(wc -c < "${out}") bytes)."

find backups -maxdepth 1 -type f -name 'matrix-*.dump.enc' -mtime +14 -print -delete

echo "Retention: local encrypted files older than 14 days were removed."
echo "Next: copy ${out} off-host, for example:"
echo "  rsync -av ${out} backup-host:/srv/matrix-backups/"
echo "Never store the encryption key beside the backup."

