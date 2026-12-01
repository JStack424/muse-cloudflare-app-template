#!/usr/bin/env bash
# Exact-CAS launcher status transitions for new_app_requests.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./scripts/wrangler-json.sh
IDS="${1:-}"; STATUS_INPUT="${2:-}"; DETAIL="${3:-}"
[[ "$IDS" =~ ^[0-9]+(,[0-9]+)*$ ]] || { printf 'ids must be comma-separated positive integers\n' >&2; exit 2; }
case "$STATUS_INPUT" in pending) STATUS="";; batching|seen|needs_permission|completed|rejected) STATUS="$STATUS_INPUT";; blocked) [[ -n "$DETAIL" ]] || { printf 'blocked requires a reason\n' >&2; exit 2; }; STATUS=blocked;; *) printf 'bad status: %s\n' "$STATUS_INPUT" >&2; exit 2;; esac
EXPECTED="${NEW_APP_EXPECT_STATUS:-}"
REQUIRE_CHANGED="${NEW_APP_REQUIRE_CHANGED:-0}"
case "$EXPECTED" in ""|pending|batching|seen|needs_permission) ;; *) printf 'bad expected status: %s\n' "$EXPECTED" >&2; exit 2;; esac
[[ "$REQUIRE_CHANGED" == 0 || "$REQUIRE_CHANGED" == 1 ]] || exit 2
[[ "$REQUIRE_CHANGED" == 0 || -n "$EXPECTED" ]] || { printf 'exact count needs expected status\n' >&2; exit 2; }
DB_NAME="$(python3 -c 'import json; print(json.load(open("app.config.json"))["databaseName"])')"
TBL="$(python3 -c 'import json; c=json.load(open("app.config.json")); print(c.get("tablePrefix","") + "new_app_requests")')"
NOW="$(python3 -c 'import time; print(int(time.time()*1000))')"
SQL="$(IDS="$IDS" STATUS="$STATUS" DETAIL="$DETAIL" EXPECTED="$EXPECTED" REQUIRE_CHANGED="$REQUIRE_CHANGED" TBL="$TBL" NOW="$NOW" python3 - <<'PY'
import os
q=lambda value: "'"+str(value).replace("'","''")+"'"
ids=','.join(str(int(x)) for x in os.environ['IDS'].split(',')); expected=os.environ['EXPECTED']
pred="(status IS NULL OR status='')" if expected=='pending' else (f"status={q(expected)}" if expected else '1=1')
status=os.environ['STATUS']; detail=os.environ['DETAIL']
sets=[f"status={q(status)}",f"last_updated={os.environ['NOW']}"]
if status in ('blocked','needs_permission'): sets.append(f"blocked_reason={q(detail)}")
elif status in ('','batching','seen','completed','rejected'): sets.append('blocked_reason=NULL')
where=f"id IN ({ids}) AND {pred}"
if os.environ['REQUIRE_CHANGED']=='1': where+=f" AND (SELECT COUNT(*) FROM {os.environ['TBL']} WHERE id IN ({ids}) AND {pred})={len(set(ids.split(',')))}"
print(f"UPDATE {os.environ['TBL']} SET {','.join(sets)} WHERE {where} RETURNING id")
PY
)"
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then [[ -f .cf-token ]] || exit 1; CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < .cf-token)"; fi
export CLOUDFLARE_API_TOKEN
wrangler_json_capture "new-app-status" npx wrangler d1 execute "$DB_NAME" --remote --json --command "$SQL"
OUT="$WRANGLER_JSON_OUT"; ERR="$WRANGLER_JSON_ERR"; RC="$WRANGLER_JSON_RC"
if [[ "$RC" -ne 0 ]]; then
  MSG="$(printf '%s' "${ERR:-$OUT}" | tr '\n' ' ' | cut -c1-180)"
  printf '[%s] new-app #%s status failed — %s\n' "$(date -u +%FT%TZ)" "$IDS" "$MSG" >> builds.log
  printf 'new-app-status: %s\n' "$MSG" >&2
  exit "$RC"
fi
# D1 meta.changes includes writes performed by status-clock triggers. Count the
# rows returned by the outer UPDATE so exact-CAS checks stay exact.
CHANGED="$(OUT="$OUT" python3 -c 'import json,os; d=json.loads(os.environ["OUT"]); d=d[0] if isinstance(d,list) else d; print(len(d.get("results",[])) if isinstance(d,dict) and isinstance(d.get("results"),list) else -1)' 2>/dev/null || echo -1)"
if [[ "$CHANGED" -lt 0 ]]; then
  printf '[%s] new-app #%s status failed — invalid Wrangler JSON stdout\n' "$(date -u +%FT%TZ)" "$IDS" >> builds.log
  printf 'new-app-status: invalid Wrangler JSON stdout\n' >&2
  exit 1
fi
if [[ "$REQUIRE_CHANGED" == 1 ]]; then
  EXPECT_COUNT="$(tr ',' '\n' <<< "$IDS" | sort -u | wc -l | tr -d ' ')"
  [[ "$CHANGED" == "$EXPECT_COUNT" ]] || { printf 'new-app-status: compare-and-swap lost (%s/%s rows changed)\n' "$CHANGED" "$EXPECT_COUNT" >&2; exit 10; }
fi
printf 'updated %s launcher row(s)\n' "$CHANGED"
