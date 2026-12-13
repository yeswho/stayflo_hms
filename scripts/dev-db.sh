#!/bin/sh
# Local dev database: the project's Docker Postgres (docker-compose.yml, port 5433), database stayflo_dev.
# Starts the container if needed, creates the database once, and applies migrations. `npm run dev` runs it.
# build-local, e2e and the integration tests keep their own PGlite and never touch this database.
set -eu

docker compose up -d --wait postgres >/dev/null
# A transaction left open (a request awaiting something else) is ended after 30s instead of holding its locks
docker compose exec -T postgres psql -U postgres -q -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'CREATE DATABASE stayflo_dev' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'stayflo_dev')\gexec
ALTER DATABASE stayflo_dev SET idle_in_transaction_session_timeout = '30s';
SQL
npm run db:migrate
