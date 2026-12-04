#!/usr/bin/env bash
# Restore the database from the newest dump in ./backups (or a file given as $1).
# Run from the repository root: ./scripts/restore.sh [backups/reteaua_XXXX.dump]
set -euo pipefail

cd "$(dirname "$0")/.."

file="${1:-$(ls -1t backups/reteaua_*.dump 2>/dev/null | head -n 1 || true)}"
if [[ -z "${file}" || ! -f "${file}" ]]; then
  echo "Nu există niciun backup în ./backups" >&2
  exit 1
fi

echo "Restaurez din: ${file}"
# The API is stopped during restore so no writes interleave with it.
docker compose stop api
# Recreate the database so the result is exactly the backup state (objects created
# after the backup are removed too), then load the dump.
docker compose exec -T db sh -c '
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
    -c "DROP DATABASE IF EXISTS \"$POSTGRES_DB\" WITH (FORCE)" \
    -c "CREATE DATABASE \"$POSTGRES_DB\" OWNER \"$POSTGRES_USER\""'
docker compose exec -T db sh -c 'pg_restore --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "${file}"
# Bring the schema up to date in case the backup predates the latest migrations.
docker compose run --rm migrate
docker compose start api
echo "Restaurare finalizată."
