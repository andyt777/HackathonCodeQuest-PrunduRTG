#!/bin/sh
# Periodic logical backup of the database (runs inside the `backup` container).
# Every BACKUP_INTERVAL_MIN minutes: pg_dump (custom format) -> /backups, keep the newest BACKUP_KEEP files.
set -eu

INTERVAL_MIN="${BACKUP_INTERVAL_MIN:-5}"
KEEP="${BACKUP_KEEP:-10}"

echo "[backup] interval=${INTERVAL_MIN}min keep=${KEEP}"
while true; do
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  file="/backups/reteaua_${ts}.dump"
  if pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f "${file}.partial"; then
    mv "${file}.partial" "$file"
    echo "[backup] ok ${file}"
  else
    rm -f "${file}.partial"
    echo "[backup] FAILED at ${ts}" >&2
  fi
  # Rotation: delete everything except the newest $KEEP dumps.
  ls -1t /backups/reteaua_*.dump 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f
  sleep "$((INTERVAL_MIN * 60))"
done
