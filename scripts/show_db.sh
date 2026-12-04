#!/usr/bin/env bash
# Show what the SERVER actually stores for the latest tasks: metadata in clear, content as
# ciphertext only (spec §5 "Demonstrare"). Run from the repository root:
#   ./scripts/show_db.sh            # last 3 tasks
#   ./scripts/show_db.sh <task-id>  # one task + its key envelopes
set -euo pipefail
cd "$(dirname "$0")/.."

task_id="${1:-}"

docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -P pager=off -v task_id="$1" <<SQL
\echo
\echo === tasks: metadate in clar, continut DOAR criptat (nonce || ciphertext || tag, base64) ===
SELECT id, classification, status, key_version,
       left(encode(encrypted_title, '"'"'base64'"'"'), 48) || '"'"'…'"'"'       AS encrypted_title,
       left(encode(encrypted_description, '"'"'base64'"'"'), 48) || '"'"'…'"'"' AS encrypted_description,
       length(encrypted_title) AS title_bytes
  FROM tasks
 WHERE (:'"'"'task_id'"'"' = '"''"' OR id::text = :'"'"'task_id'"'"')
 ORDER BY created_at DESC
 LIMIT 3;

\echo === task_key_envelopes: cheia taskului impachetata hibrid (ECDH P-256 + ML-KEM-768) ===
SELECT task_id, user_id, key_version,
       length(ephemeral_pub)    AS ecdh_eph_pub_bytes,
       length(mlkem_ciphertext) AS mlkem_ct_bytes,
       left(encode(ciphertext, '"'"'base64'"'"'), 24) || '"'"'…'"'"' AS wrapped_key
  FROM task_key_envelopes
 WHERE (:'"'"'task_id'"'"' = '"''"' OR task_id::text = :'"'"'task_id'"'"')
 ORDER BY created_at DESC
 LIMIT 6;
SQL' _ "$task_id"
