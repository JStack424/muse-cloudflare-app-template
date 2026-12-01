#!/usr/bin/env bash
# Append [timestamp_ms, note] to feedback.progress through the live Worker,
# with a wrangler read/modify/write fallback. Usage: <id> "short note".
set -euo pipefail
cd "$(dirname "$0")/.."
source ./scripts/wrangler-json.sh
ID="${1:-}"; NOTE="${2:-}"
[[ "$ID" =~ ^[0-9]+$ && -n "$NOTE" ]] || { printf 'usage: feedback-progress.sh <id> "short note"\n' >&2; exit 2; }
DB_NAME="$(python3 -c 'import json; print(json.load(open("app.config.json"))["databaseName"])')"
TBL="$(python3 -c 'import json; c=json.load(open("app.config.json")); print(c.get("tablePrefix","") + "feedback")')"
APP_URL="$(python3 -c 'import json; print(json.load(open("app.config.json")).get("appUrl",""))')"
APP_KEY="${APP_KEY:-$ADMIN_KEY}"
ADMIN_KEY="${ADMIN_KEY:-$(cat .admin-key 2>/dev/null || true)}"
log_fail() {
  local msg; msg="$(printf '%s' "$1" | tr '\n' ' ' | cut -c1-220)"
  printf '[%s] #%s progress failed — %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$ID" "$msg" >> builds.log 2>/dev/null || true
  printf 'feedback-progress: %s\n' "$msg" >&2
}
PAYLOAD="$(ID="$ID" NOTE="$NOTE" python3 -c 'import json,os; print(json.dumps({"action":"appendFeedbackProgress","args":{"id":int(os.environ["ID"]),"note":os.environ["NOTE"]}}))')"
if [[ -n "$APP_URL" ]]; then
  RESP="$(curl -sS --max-time 15 -X POST "$APP_URL/actions" -H 'content-type: application/json' -H "x-app-key: $APP_KEY" -H "x-admin-key: $ADMIN_KEY" -d "$PAYLOAD" 2>&1 || true)"
  if RESP="$RESP" python3 - <<'PY' >/dev/null 2>&1
import json, os
x=json.loads(os.environ["RESP"])
assert isinstance(x.get("data"), dict) and x["data"].get("ok") is True
PY
  then
    RESP="$RESP" python3 - <<'PY'
import json, os
x=json.loads(os.environ["RESP"])["data"]
print("progress appended via app action")
PY
    exit 0
  fi
  printf '[feedback-progress] app action unavailable; trying wrangler fallback\n' >&2
fi
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  [[ -f .cf-token ]] || { log_fail 'missing Cloudflare token for fallback'; exit 1; }
  CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < .cf-token)"
fi
export CLOUDFLARE_API_TOKEN
NOW="$(python3 -c 'import time; print(int(time.time()*1000))')"
SQL="$(NOTE="$NOTE" NOW="$NOW" TBL="$TBL" ID="$ID" python3 - <<'PY'
import os
q=lambda value: "'"+str(value).replace("'","''")+"'"
print(f"""UPDATE {os.environ['TBL']}
SET progress=json_insert(CASE WHEN json_valid(progress) AND json_array_length(progress)>=30 THEN json_remove(progress,'$[0]') WHEN json_valid(progress) THEN progress ELSE '[]' END,'$[#]',json_array({os.environ['NOW']},{q(os.environ['NOTE'][:80])})),
    last_updated={os.environ['NOW']}
WHERE id={os.environ['ID']} AND status IN ('batching','seen') AND (summary IS NULL OR summary!='__feedback_canceled__')""")
PY
)"
wrangler_json_capture "feedback-progress" npx wrangler d1 execute "$DB_NAME" --remote --json --command "$SQL"
WRITE_OUT="$WRANGLER_JSON_OUT"; WRITE_ERR="$WRANGLER_JSON_ERR"; WRITE_RC="$WRANGLER_JSON_RC"
if [[ "$WRITE_RC" -ne 0 ]]; then log_fail "${WRITE_ERR:-$WRITE_OUT}"; exit "$WRITE_RC"; fi
CHANGED="$(WRITE_OUT="$WRITE_OUT" python3 -c 'import json,os; d=json.loads(os.environ["WRITE_OUT"]); d=d[0] if isinstance(d,list) else d; print(int((d.get("meta") or {}).get("changes",-1)))' 2>/dev/null || echo -1)"
[[ "$CHANGED" -ge 0 ]] || { log_fail 'invalid Wrangler JSON stdout'; exit 1; }
[[ "$CHANGED" == 1 ]] || { log_fail 'request missing, canceled, or no longer active'; exit 10; }
printf '%s\n' "$WRITE_OUT" | tail -n 8
