#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ -f .env ]]; then
  echo ".env already exists; leaving it untouched."
  exit 0
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 is required to generate local secrets (no Python packages needed)." >&2
  exit 1
fi

cp .env.example .env
python3 - <<'PY'
from pathlib import Path
import secrets

path = Path(".env")
text = path.read_text()
text = text.replace("POSTGRES_PASSWORD=change-me", f"POSTGRES_PASSWORD={secrets.token_hex(24)}")
text = text.replace("DJANGO_SECRET_KEY=change-me", f"DJANGO_SECRET_KEY={secrets.token_urlsafe(64)}")
text = text.replace("BACKUP_ENCRYPTION_KEY=change-me", f"BACKUP_ENCRYPTION_KEY={secrets.token_hex(32)}")
path.write_text(text)
PY
chmod 600 .env
mkdir -p backups
echo "Created .env with fresh random secrets and chmod 600. Review CONTACT_EMAIL before publishing."

