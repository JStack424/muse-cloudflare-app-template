#!/usr/bin/env bash
# migrate-done-to-completed.sh — deprecate old terminal status 'done'
# Old manual builds mistakenly marked rows status='done', which watcher
# treats as unfinished (only completed/rejected/blocked are terminal).
# This migrates them to 'completed' idempotently.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  if [[ -f .cf-token ]]; then
    CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < .cf-token)"
    export CLOUDFLARE_API_TOKEN
  else
    echo "missing CLOUDFLARE_API_TOKEN / .cf-token" >&2
    exit 1
  fi
fi

DB_NAME="$(python3 -c 'import json; print(json.load(open("app.config.json"))["databaseName"])')"
# Resolve wrangler binary (like other scripts)
WRN="$(ls node_modules/.bin/wrangler 2>/dev/null || echo npx)"

run_update() {
  local tbl="$1"
  echo "-> $tbl : UPDATE status='done' -> 'completed'"
  if [[ "$WRN" = "npx" ]]; then
    $WRN wrangler d1 execute "$DB_NAME" --remote --command "UPDATE ${tbl} SET status='completed' WHERE status='done'" 2>&1 | tail -c 400 || true
  else
    $WRN d1 execute "$DB_NAME" --remote --command "UPDATE ${tbl} SET status='completed' WHERE status='done'" 2>&1 | tail -c 400 || true
  fi
}

# This app's own feedback table (from its table prefix), plus the bare
# fallback name for legacy per-app databases.
TABLE_PREFIX="$(python3 -c 'import json; print(json.load(open("app.config.json")).get("tablePrefix",""))')"
TABLES=(
  "${TABLE_PREFIX}feedback"
  "feedback"
)

for t in "${TABLES[@]}"; do
  run_update "$t"
done

# Also cover bare per-app fallback tables (in case any legacy DBs still hold done rows, no-op on shared DB if table missing)
echo "Idempotent migration done — re-run safe, only affects rows where status='done'"
