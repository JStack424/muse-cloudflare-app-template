#!/usr/bin/env bash
# Set feedback status through the live Worker first, then wrangler as fallback.
# Usage: feedback-status.sh <id[,id...]> <pending|planning|plan_ready|seen|handoff|needs_permission|completed|rejected> [summary]
# For atomic batch completion, set FEEDBACK_SUMMARIES_JSON='{"1":"summary","2":"summary"}'.
#        feedback-status.sh <id[,id...]> blocked "visible reason"
set -euo pipefail
cd "$(dirname "$0")/.."
source ./scripts/wrangler-json.sh

IDS="${1:-}"
STATUS_INPUT="${2:-}"
DETAIL="${3:-}"
[[ "$IDS" =~ ^[0-9]+(,[0-9]+)*$ ]] || { printf 'ids must be comma-separated positive integers\n' >&2; exit 2; }
case "$STATUS_INPUT" in
  pending) STATUS="" ;;
  planning|plan_ready|seen|handoff|needs_permission|completed|rejected) STATUS="$STATUS_INPUT" ;;
  blocked) [[ -n "$DETAIL" ]] || { printf 'blocked requires a visible reason\n' >&2; exit 2; }; STATUS="blocked" ;;
  *) printf 'bad status: %s\n' "$STATUS_INPUT" >&2; exit 2 ;;
esac
EXPECTED_STATUS="${FEEDBACK_EXPECT_STATUS:-}"
REQUIRE_CHANGED="${FEEDBACK_REQUIRE_CHANGED:-0}"
[[ "$REQUIRE_CHANGED" == 0 || "$REQUIRE_CHANGED" == 1 ]] || { printf 'FEEDBACK_REQUIRE_CHANGED must be 0 or 1\n' >&2; exit 2; }
case "$EXPECTED_STATUS" in
  ""|pending|planning|plan_ready|seen|handoff|needs_permission) ;;
  *) printf 'bad expected status: %s\n' "$EXPECTED_STATUS" >&2; exit 2 ;;
esac
if [[ "$REQUIRE_CHANGED" == 1 && -z "$EXPECTED_STATUS" ]]; then
  printf 'FEEDBACK_REQUIRE_CHANGED=1 needs FEEDBACK_EXPECT_STATUS\n' >&2
  exit 2
fi
SUMMARIES_JSON="${FEEDBACK_SUMMARIES_JSON:-}"
if [[ -n "$SUMMARIES_JSON" ]]; then
  [[ "$STATUS" == "completed" && -z "$DETAIL" ]] || { printf 'FEEDBACK_SUMMARIES_JSON is only for completed status without a shared summary\n' >&2; exit 2; }
  IDS="$IDS" SUMMARIES_JSON="$SUMMARIES_JSON" python3 - <<'PY' >/dev/null
import json, os
ids={str(int(x)) for x in os.environ["IDS"].split(",")}
data=json.loads(os.environ["SUMMARIES_JSON"])
assert isinstance(data,dict) and set(data)==ids
assert all(isinstance(v,str) and 0 < len(v.strip()) <= 120 for v in data.values())
PY
fi

DB_NAME="$(python3 -c 'import json; print(json.load(open("app.config.json"))["databaseName"])')"
TBL="$(python3 -c 'import json; c=json.load(open("app.config.json")); print(c.get("tablePrefix","") + "feedback")')"
APP_URL="$(python3 -c 'import json; print(json.load(open("app.config.json")).get("appUrl",""))')"
ADMIN_KEY="${ADMIN_KEY:-$(cat .admin-key 2>/dev/null || true)}"
APP_KEY="${APP_KEY:-$ADMIN_KEY}"
BUILD_LOG="builds.log"
log_fail() {
  local msg; msg="$(printf '%s' "$1" | tr '\n' ' ' | cut -c1-220)"
  printf '[%s] #%s %s failed — %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$IDS" "$STATUS_INPUT" "$msg" >> "$BUILD_LOG" 2>/dev/null || true
  printf 'feedback-status: %s\n' "$msg" >&2
}

PAYLOAD="$(IDS="$IDS" STATUS="$STATUS" DETAIL="$DETAIL" EXPECTED_STATUS="$EXPECTED_STATUS" REQUIRE_CHANGED="$REQUIRE_CHANGED" SUMMARIES_JSON="$SUMMARIES_JSON" python3 - <<'PY'
import json, os
args = {"ids": [int(x) for x in os.environ["IDS"].split(",")], "status": os.environ["STATUS"]}
detail = os.environ.get("DETAIL", "").strip()
expected = os.environ.get("EXPECTED_STATUS", "")
summaries = os.environ.get("SUMMARIES_JSON", "").strip()
if detail:
    args["reason" if os.environ["STATUS"] in ("blocked", "needs_permission") else "summary"] = detail
if summaries:
    args["summaries"] = json.loads(summaries)
if expected:
    args["expectedStatus"] = expected
if os.environ.get("REQUIRE_CHANGED") == "1":
    args["requireAll"] = True
print(json.dumps({"action": "adminSetFeedbackStatus", "args": args}))
PY
)"
if [[ -n "$APP_URL" ]]; then
  RESP="$(curl -sS --max-time 15 -X POST "$APP_URL/actions" -H 'content-type: application/json' -H "x-app-key: $APP_KEY" -H "x-admin-key: $ADMIN_KEY" -d "$PAYLOAD" 2>&1 || true)"
  if RESP="$RESP" python3 - <<'PY' >/dev/null 2>&1
import json, os
x=json.loads(os.environ["RESP"])
assert isinstance(x.get("data"), dict) and x["data"].get("ok") is True
PY
  then
    CHANGED="$(RESP="$RESP" python3 -c 'import json,os; print(int(json.loads(os.environ["RESP"])["data"].get("changed",0)))')"
    EXPECT_COUNT="$(tr ',' '\n' <<< "$IDS" | sort -u | wc -l | tr -d ' ')"
    if [[ "$REQUIRE_CHANGED" == 1 && "$CHANGED" -ne "$EXPECT_COUNT" ]]; then
      printf 'feedback-status: compare-and-swap lost (%s/%s rows changed)\n' "$CHANGED" "$EXPECT_COUNT" >&2
      exit 10
    fi
    printf 'changed %s via app action\n' "$CHANGED"
    exit 0
  fi
  printf '[feedback-status] app action unavailable; trying wrangler fallback\n' >&2
fi

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  [[ -f .cf-token ]] || { log_fail 'missing Cloudflare token for fallback'; exit 1; }
  CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < .cf-token)"
fi
export CLOUDFLARE_API_TOKEN
NOW="$(python3 -c 'import time; print(int(time.time()*1000))')"
SQL="$(STATUS="$STATUS" DETAIL="$DETAIL" IDS="$IDS" TBL="$TBL" NOW="$NOW" EXPECTED_STATUS="$EXPECTED_STATUS" REQUIRE_CHANGED="$REQUIRE_CHANGED" SUMMARIES_JSON="$SUMMARIES_JSON" python3 - <<'PY'
import json,os
q=lambda s: "'" + s.replace("'", "''") + "'"
status,detail=os.environ["STATUS"],os.environ.get("DETAIL","")
sets=[f"status={q(status)}", f"last_updated={os.environ['NOW']}", "blocked_reason=NULL"]
summaries=os.environ.get("SUMMARIES_JSON","")
if status in ("blocked", "needs_permission"): sets[2]=f"blocked_reason={q(detail)}"
elif summaries:
    data=json.loads(summaries)
    cases=" ".join(f"WHEN {int(k)} THEN {q(v.strip()[:120])}" for k,v in data.items())
    sets.append(f"summary=CASE id {cases} ELSE summary END")
elif detail: sets.append(f"summary={q(detail[:120])}")
ids=os.environ["IDS"]
where=f"id IN ({ids})"
expected=os.environ.get("EXPECTED_STATUS","")
expected_clause = "(status IS NULL OR status='')" if expected == "pending" else (f"status={q(expected)}" if expected else "1=1")
if expected:
    where += f" AND {expected_clause}"
if os.environ.get("REQUIRE_CHANGED") == "1":
    count=len(set(ids.split(",")))
    where += f" AND (SELECT COUNT(*) FROM {os.environ['TBL']} WHERE id IN ({ids}) AND {expected_clause} AND (summary IS NULL OR summary!='__feedback_canceled__'))={count}"
where += " AND (summary IS NULL OR summary!='__feedback_canceled__')"
print(f"UPDATE {os.environ['TBL']} SET {', '.join(sets)} WHERE {where} RETURNING id")
PY
)"
wrangler_json_capture "feedback-status" npx wrangler d1 execute "$DB_NAME" --remote --json --command "$SQL"
WR_OUT="$WRANGLER_JSON_OUT"; WR_ERR="$WRANGLER_JSON_ERR"; WR_RC="$WRANGLER_JSON_RC"
if [[ "$WR_RC" -ne 0 ]]; then
  log_fail "${WR_ERR:-$WR_OUT}"
  exit "$WR_RC"
fi
if ! WR_OUT="$WR_OUT" python3 -c 'import json,os; json.loads(os.environ["WR_OUT"])' >/dev/null 2>&1; then
  log_fail "invalid Wrangler JSON stdout${WR_ERR:+; stderr: $WR_ERR}"
  exit 1
fi
if [[ "$REQUIRE_CHANGED" == 1 ]]; then
  CHANGED="$(WR_OUT="$WR_OUT" python3 - <<'PY'
import json, os
try:
    data=json.loads(os.environ["WR_OUT"])
    if isinstance(data,list): data=data[0] if data else {}
    rows=data.get("results") if isinstance(data,dict) else None
    print(len(rows) if isinstance(rows,list) else -1)
except Exception:
    print(-1)
PY
)"
  EXPECT_COUNT="$(tr ',' '\n' <<< "$IDS" | sort -u | wc -l | tr -d ' ')"
  if [[ "$CHANGED" -ne "$EXPECT_COUNT" ]]; then
    printf 'feedback-status: compare-and-swap lost or unverifiable (%s/%s rows changed)\n' "$CHANGED" "$EXPECT_COUNT" >&2
    exit 10
  fi
fi
printf '%s\n' "$WR_OUT" | tail -n 8
