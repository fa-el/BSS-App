#!/bin/sh
# Dumps the production database to backups/bss-YYYYmmdd-HHMMSS.sql (restorable with psql).
set -eu
cd "$(dirname "$0")/.."
mkdir -p backups
out="backups/bss-$(date +%Y%m%d-%H%M%S).sql"
docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' > "$out"
echo "Backup: $out ($(wc -c < "$out" | tr -d ' ') bytes)"
