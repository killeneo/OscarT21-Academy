#!/bin/sh
# Run by the "bot-db" service of docker-compose.prod.yml on every "up" (ADR 0014). Idempotent:
#   - creates the role "bot" (or updates its password) and the database "bot" owned by it;
#   - removes the default PUBLIC connect right from both databases, so "bot" cannot open "platform".
# Skipped while BOT_DB_PASSWORD is empty. The password is read inside psql (\getenv) and never printed.
set -eu

if [ -z "${BOT_DB_PASSWORD:-}" ]; then
  echo "bot-db: BOT_DB_PASSWORD is empty, nothing to do"
  exit 0
fi

psql -v ON_ERROR_STOP=1 --quiet <<'SQL'
\getenv bot_pw BOT_DB_PASSWORD
SELECT 'CREATE ROLE bot' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bot') \gexec
SELECT format('ALTER ROLE bot WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L', :'bot_pw') \gexec
SELECT 'CREATE DATABASE bot OWNER bot' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'bot') \gexec
REVOKE ALL ON DATABASE bot FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE bot TO bot;
REVOKE CONNECT, TEMPORARY ON DATABASE platform FROM PUBLIC;
SQL
echo "bot-db: role and database ready"
