#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose run --rm --no-deps api python manage.py spectacular --validate > api/openapi.yaml
echo "Wrote api/openapi.yaml"
