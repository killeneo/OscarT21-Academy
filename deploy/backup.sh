#!/bin/sh
# Nightly backup loop, run by the "backup" service of docker-compose.prod.yml (postgres:17 image).
# Every day at BACKUP_HOUR (local time, TZ) it writes into /backups:
#   db-YYYYMMDD-HHMM.dump       pg_dump custom format (restore: pg_restore, see docs/deploy-vps.md)
#   documents-YYYYMMDD-HHMM.tar.gz   private documents and chat attachments
#   bot-db-YYYYMMDD-HHMM.dump   the channel bot's database (ADR 0014), only when the "bot" database exists
# and deletes copies older than BACKUP_KEEP_DAYS. Set BACKUP_NOW=1 (docker compose run) for a single run.
# The files contain personal data: keep the folder readable by root only and copy it off the server only to storage
# that is legally acceptable (see docs/deploy-vps.md).
set -eu
umask 077

run_backup() {
  stamp=$(date +%Y%m%d-%H%M)
  tmp="/backups/.tmp-$stamp"
  # Explicit "|| return 1": set -e does not apply inside a function called from an if-condition.
  mkdir -p "$tmp" || return 1
  pg_dump --format=custom --no-owner --file="$tmp/db-$stamp.dump" || { rm -rf "$tmp"; return 1; }
  tar -czf "$tmp/documents-$stamp.tar.gz" -C /documents . || { rm -rf "$tmp"; return 1; }
  has_bot=$(psql -tAc "SELECT 1 FROM pg_database WHERE datname = 'bot'") || { rm -rf "$tmp"; return 1; }
  if [ "$has_bot" = "1" ]; then
    pg_dump --format=custom --no-owner --dbname=bot --file="$tmp/bot-db-$stamp.dump" || { rm -rf "$tmp"; return 1; }
  fi
  # Move into place only when every part succeeded, so a half-written copy never looks complete.
  mv "$tmp"/* /backups/ || return 1
  rmdir "$tmp"
  find /backups -maxdepth 1 -type f \( -name 'db-*.dump' -o -name 'bot-db-*.dump' -o -name 'documents-*.tar.gz' \) \
    -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
  echo "backup $stamp done"
}

if [ "${BACKUP_NOW:-0}" = "1" ]; then
  run_backup
  exit 0
fi

last=""
while true; do
  today=$(date +%Y%m%d)
  hour=$(date +%H | sed 's/^0//')
  if [ "$last" != "$today" ] && [ "${hour:-0}" -ge "${BACKUP_HOUR:-3}" ]; then
    if run_backup; then last="$today"; else echo "backup FAILED, retrying in an hour" >&2; sleep 3300; fi
  fi
  sleep 300
done
