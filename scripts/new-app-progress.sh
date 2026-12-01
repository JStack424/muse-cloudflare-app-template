#!/usr/bin/env bash
# Atomic progress append for launcher-only new_app_requests.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./scripts/wrangler-json.sh
ID="${1:-}"; NOTE="${2:-}"
[[ "$ID" =~ ^[0-9]+$ && -n "$NOTE" ]] || { printf 'usage: new-app-progress.sh <id> "<5-7 word note>"\n' >&2; exit 2; }
DB_NAME="$(python3 -c 'import json; print(json.load(open("app.config.json"))["databaseName"])')"
TBL="$(python3 -c 'import json; c=json.load(open("app.config.json")); print(c.get("tablePrefix","") + "new_app_requests")')"
NOW="$(python3 -c 'import time; print(int(time.time()*1000))')"
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  [[ -f .cf-token ]] || { printf 'missing CLOUDFLARE_API_TOKEN/.cf-token\n' >&2; exit 1; }
  CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < .cf-token)"
fi
export CLOUDFLARE_API_TOKEN
SQL="$(NOTE="$NOTE" NOW="$NOW" TBL="$TBL" ID="$ID" python3 - <<'PY'
import os
q=lambda value: "'"+str(value).replace("'","''")+"'"
print(f"""UPDATE {os.environ['TBL']}
SET progress=json_insert(CASE WHEN json_valid(progress) AND json_array_length(progress)>=30 THEN json_remove(progress,'$[0]') WHEN json_valid(progress) THEN progress ELSE '[]' END,'$[#]',json_array({os.environ['NOW']},{q(os.environ['NOTE'][:80])})),
    last_updated={os.environ['NOW']}
WHERE id={os.environ['ID']} AND status IN ('batching','seen')""")
PY
)"
wrangler_json_capture "new-app-progress" npx wrangler d1 execute "$DB_NAME" --remote --json --command "$SQL"
OUT="$WRANGLER_JSON_OUT"; ERR="$WRANGLER_JSON_ERR"; RC="$WRANGLER_JSON_RC"
if [[ "$RC" -ne 0 ]]; then
  MSG="$(printf '%s' "${ERR:-$OUT}" | tr '\n' ' ' | cut -c1-180)"
  printf '[%s] new-app #%s progress failed — %s\n' "$(date -u +%FT%TZ)" "$ID" "$MSG" >> builds.log
  printf 'new-app-progress: %s\n' "$MSG" >&2
  exit "$RC"
fi
CHANGED="$(OUT="$OUT" python3 -c 'import json,os; d=json.loads(os.environ["OUT"]); d=d[0] if isinstance(d,list) else d; print(int((d.get("meta") or {}).get("changes",-1)))' 2>/dev/null || echo -1)"
if [[ "$CHANGED" -lt 0 ]]; then printf '[%s] new-app #%s progress failed — invalid Wrangler JSON stdout\n' "$(date -u +%FT%TZ)" "$ID" >> builds.log; printf 'new-app-progress: invalid Wrangler JSON stdout\n' >&2; exit 1; fi
[[ "$CHANGED" == 1 ]] || { printf '[%s] new-app #%s progress failed — request no longer active\n' "$(date -u +%FT%TZ)" "$ID" >> builds.log; printf 'new-app-progress: request no longer active\n' >&2; exit 10; }
printf 'new-app progress appended\n'
