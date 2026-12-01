#!/usr/bin/env bash
# Recent feedback rows. Open first, newest first within each group.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./scripts/wrangler-json.sh
DB_NAME="$(python3 -c 'import json; print(json.load(open("app.config.json"))["databaseName"])')"
TBL="$(python3 -c 'import json; c=json.load(open("app.config.json")); print(c.get("tablePrefix","") + "feedback")')"
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  [[ -f .cf-token ]] || { printf 'missing CLOUDFLARE_API_TOKEN/.cf-token\n' >&2; exit 1; }
  CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < .cf-token)"
fi
export CLOUDFLARE_API_TOKEN
wrangler_json_capture "feedback-list" npx wrangler d1 execute "$DB_NAME" --remote --json --command \
  "SELECT id, COALESCE(NULLIF(status,''),'submitted') AS status, COALESCE(who,'unknown') AS who, datetime(created_at/1000,'unixepoch') AS at_utc, substr(text,1,160) AS preview, blocked_reason, summary, json_extract(progress,'\$[#-1]') AS latest_progress FROM ${TBL} ORDER BY CASE COALESCE(status,'') WHEN 'needs_permission' THEN 0 WHEN 'blocked' THEN 0 WHEN 'seen' THEN 1 WHEN 'handoff' THEN 1 WHEN 'planning' THEN 2 WHEN 'plan_ready' THEN 2 WHEN '' THEN 3 ELSE 4 END, created_at ASC, id ASC LIMIT 30"
if [[ "$WRANGLER_JSON_RC" -ne 0 ]]; then
  printf 'feedback-list: %s\n' "${WRANGLER_JSON_ERR:-Wrangler failed}" >&2
  exit "$WRANGLER_JSON_RC"
fi
if ! WRANGLER_JSON_OUT="$WRANGLER_JSON_OUT" python3 -c 'import json,os; json.loads(os.environ["WRANGLER_JSON_OUT"])' >/dev/null 2>&1; then
  printf 'feedback-list: invalid Wrangler JSON stdout\n' >&2
  exit 1
fi
printf '%s\n' "$WRANGLER_JSON_OUT"
