#!/bin/sh
# Records an episode's StayFlo clips from scratch (docs/sales/video-series.md §9): a fresh demo database, the
# demo hotel seeded into it, the built app and a worker started on it, then the recording. The scenes change
# the data for good (a night audit, a check-in, an invoice), so each attempt starts again from a new database;
# a take whose page missed a refresh (see `landed` in the episode scripts) is retried, six attempts in all.
#
#   npm run build-local    # or any production build in .next
#   sh scripts/demo/record/take-episode.sh 3      # the episode number: runs scripts/demo/record/episode3.ts
#
# Needs Docker's Postgres and Redis up (docker compose up -d), ffmpeg, and `npx tsx scripts/demo/clerk.ts` run once.
# Uses database stayflo_demo_video, Redis database 1 and port 3101: the dev database is not touched.

set -u
cd "$(dirname "$0")/../../.."

EPISODE=${1:?usage: take-episode.sh <episode number>}
SCRIPT=scripts/demo/record/episode$EPISODE.ts
DB=stayflo_demo_video
URL="postgresql://postgres:postgres@127.0.0.1:${POSTGRES_PORT:-5433}/$DB"
REDIS="redis://127.0.0.1:${REDIS_PORT:-6379}/1"
PORT=3101

if [ ! -f "$SCRIPT" ]; then
  echo "No recording script $SCRIPT" >&2
  exit 1
fi
if [ ! -f .next/BUILD_ID ]; then
  echo "No production build in .next: run npm run build-local first" >&2
  exit 1
fi

attempt=1
while [ "$attempt" -le 6 ]; do
  echo "Take $attempt: seeding $DB"
  docker compose exec -T postgres psql -U postgres -q -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB" >/dev/null || exit 1
  docker compose exec -T redis redis-cli -n 1 flushdb >/dev/null || exit 1
  DATABASE_URL="$URL" npx drizzle-kit migrate >/dev/null 2>&1 || { echo "migration failed" >&2; exit 1; }
  DEMO_DATABASE_URL="$URL" npx vitest run --config scripts/demo/vitest.config.ts >/dev/null 2>&1 || { echo "seed failed: run it alone to see why" >&2; exit 1; }

  DATABASE_URL="$URL" REDIS_URL="$REDIS" NEXT_PUBLIC_APP_URL="http://localhost:$PORT" NEXT_PUBLIC_SENTRY_DISABLED=true \
    node_modules/.bin/next start -p "$PORT" >/dev/null 2>&1 &
  app=$!
  DATABASE_URL="$URL" REDIS_URL="$REDIS" WORKER_PORT=8096 node_modules/.bin/tsx --conditions=react-server src/workers/index.ts >/dev/null 2>&1 &
  worker=$!
  until curl -s -o /dev/null "http://localhost:$PORT/en/sign-in"; do sleep 1; done

  DEMO_BASE_URL="http://localhost:$PORT" npx tsx "$SCRIPT"
  status=$?
  kill "$app" "$worker" 2>/dev/null
  wait "$app" "$worker" 2>/dev/null
  rm -rf docs/sales/video/clips/.frames
  if [ "$status" -eq 0 ]; then
    echo "Done: docs/sales/video/clips"
    exit 0
  fi
  attempt=$((attempt + 1))
done
echo "Six takes stalled: see the messages above" >&2
exit 1
