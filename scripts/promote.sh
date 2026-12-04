#!/usr/bin/env bash
# Set the role (and optionally clearance) of an account – demo/admin helper.
#   ./scripts/promote.sh ana@demo.ro leader [secret]
# Roles: manager | leader | member      Clearance: nesecret | confidential | secret
set -euo pipefail
cd "$(dirname "$0")/.."

email="${1:?email}"
role="${2:?role (manager|leader|member)}"
clearance="${3:-}"

case "$role" in manager|leader|member) ;; *) echo "Rol invalid: $role" >&2; exit 1 ;; esac
case "$clearance" in ""|nesecret|confidential|secret) ;; *) echo "Clearance invalid: $clearance" >&2; exit 1 ;; esac

docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -v email="$1" -v role="$2" -v clearance="$3" <<SQL
UPDATE users SET role = :'"'"'role'"'"',
       clearance = COALESCE(NULLIF(:'"'"'clearance'"'"', '"''"'), clearance)
 WHERE email = lower(:'"'"'email'"'"')
RETURNING name, email, role, clearance;
SQL' _ "$email" "$role" "$clearance"
