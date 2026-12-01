#!/usr/bin/env bash
# Idempotently add/backfill the status transition clock and install centralized
# triggers so every existing status writer (Worker, helper, watcher, recovery)
# gets identical normalized transition semantics.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./scripts/wrangler-json.sh
DB_NAME="$(python3 -c 'import json; print(json.load(open("app.config.json"))["databaseName"])')"
PREFIX="$(python3 -c 'import json; print(json.load(open("app.config.json")).get("tablePrefix", ""))')"
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  [[ -f .cf-token ]] || { printf 'missing Cloudflare token\n' >&2; exit 1; }
  CLOUDFLARE_API_TOKEN="$(cat .cf-token)"
fi
export CLOUDFLARE_API_TOKEN
migrate_table() {
  local table="$1" trigger_base="$2"
  wrangler_json_capture "status-age inspect $table" npx wrangler d1 execute "$DB_NAME" --remote --json --command "PRAGMA table_info($table)"
  [[ "$WRANGLER_JSON_RC" == 0 ]] || { printf '%s\n' "$WRANGLER_JSON_ERR" >&2; return "$WRANGLER_JSON_RC"; }
  local state
  state="$(WRANGLER_JSON_OUT="$WRANGLER_JSON_OUT" python3 - <<'PY'
import json,os
x=json.loads(os.environ['WRANGLER_JSON_OUT']); rows=x[0].get('results',[]) if x else []
if not rows: print('missing')
elif any(r.get('name')=='status_changed_at' for r in rows): print('ready')
else: print('alter')
PY
)"
  [[ "$state" != missing ]] || return 0
  if [[ "$state" == alter ]]; then
    wrangler_json_capture "status-age alter $table" npx wrangler d1 execute "$DB_NAME" --remote --json --command "ALTER TABLE $table ADD COLUMN status_changed_at INTEGER"
    [[ "$WRANGLER_JSON_RC" == 0 ]] || { printf '%s\n' "$WRANGLER_JSON_ERR" >&2; return "$WRANGLER_JSON_RC"; }
  fi
  local sql="UPDATE $table SET status_changed_at=COALESCE(last_updated,created_at,CAST(unixepoch()*1000 AS INTEGER)) WHERE status_changed_at IS NULL;
CREATE TRIGGER IF NOT EXISTS ${trigger_base}_status_changed_insert AFTER INSERT ON $table WHEN NEW.status_changed_at IS NULL BEGIN UPDATE $table SET status_changed_at=COALESCE(NEW.created_at,NEW.last_updated,CAST(unixepoch()*1000 AS INTEGER)) WHERE id=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS ${trigger_base}_status_changed_update AFTER UPDATE OF status ON $table WHEN COALESCE(OLD.status,'') != COALESCE(NEW.status,'') BEGIN UPDATE $table SET status_changed_at=COALESCE(NEW.last_updated,CAST(unixepoch()*1000 AS INTEGER)) WHERE id=NEW.id; END;"
  wrangler_json_capture "status-age triggers $table" npx wrangler d1 execute "$DB_NAME" --remote --json --command "$sql"
  [[ "$WRANGLER_JSON_RC" == 0 ]] || { printf '%s\n' "$WRANGLER_JSON_ERR" >&2; return "$WRANGLER_JSON_RC"; }
  printf '✓ status transition clock: %s\n' "$table"
}
migrate_table "${PREFIX}feedback" "${PREFIX}feedback"
# Launcher-only table is absent from clones and is intentionally skipped there.
migrate_table "${PREFIX}new_app_requests" "${PREFIX}new_app"
