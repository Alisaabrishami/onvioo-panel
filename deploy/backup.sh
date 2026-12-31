#!/usr/bin/env bash
# Daily verified database backup into backups/, keeping the last 14 days (atomic write, never overwrites with broken dump)
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p backups

stamp=$(date +%F)
tmp="backups/.onvioo-${stamp}.sql.gz.tmp"
final="backups/onvioo-${stamp}.sql.gz"
started=$(date -u +%Y-%m-%dT%H:%M:%SZ)

rm -f "$tmp"
if docker compose exec -T db pg_dump -U onvioo onvioo | gzip -c > "$tmp" \
  && [[ -s "$tmp" ]] \
  && gzip -t "$tmp"; then
  mv -f "$tmp" "$final"
  size=$(wc -c < "$final" | tr -d ' ')
  printf '{"status":"ok","file":"%s","size":%s,"startedAtUtc":"%s","finishedAtUtc":"%s"}\n' \
    "$(basename "$final")" "$size" "$started" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > backups/last-backup.json
  find backups -name 'onvioo-*.sql.gz' -mtime +14 -delete
else
  rm -f "$tmp"
  printf '{"status":"failed","startedAtUtc":"%s","finishedAtUtc":"%s"}\n' \
    "$started" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > backups/last-backup.json
  exit 1
fi
