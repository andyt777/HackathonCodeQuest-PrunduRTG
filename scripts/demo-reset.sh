#!/usr/bin/env bash
# Resets the demo: empty database, migrations, demo data (scripts/seed-demo.ts).
#   ./scripts/demo-reset.sh
# DELETES EVERYTHING in the database (demo data only). Needs Docker and Node 22.6+
# with mobile/node_modules installed (cd mobile && npm install).
set -euo pipefail
cd "$(dirname "$0")/.."

API_URL="${SEED_API_URL:-http://localhost:8000}"

wait_healthy() {
  for _ in $(seq 1 60); do
    if curl -fs "$API_URL/health" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "API-ul nu a pornit (vezi: docker compose logs api)" >&2
  exit 1
}

echo "1/4 Opresc API-ul…"
docker compose up -d db
docker compose stop api >/dev/null

echo "2/4 Recreez baza de date (goală)…"
docker compose exec -T db sh -c 'psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
  -c "DROP DATABASE IF EXISTS \"$POSTGRES_DB\" WITH (FORCE)" \
  -c "CREATE DATABASE \"$POSTGRES_DB\""'

echo "3/4 Migrări și API cu limita de înregistrare ridicată (doar pe durata seed-ului)…"
docker compose run --rm migrate >/dev/null
RATE_LIMIT_AUTH=1000/minute docker compose up -d --force-recreate api >/dev/null
wait_healthy

echo "4/4 Date demo…"
SEED_API_URL="$API_URL" node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning \
  scripts/seed-demo.ts

# Back to the normal rate limit (5/minute on login and register).
docker compose up -d --force-recreate api >/dev/null
wait_healthy
echo "Demo resetat. Conturi și parolă: docs/DEMO.md"
