#!/usr/bin/env bash
# Durable feedback planner operations. Planning never touches builder inflight,
# baton, worktree, source, or build-evidence files.
set -euo pipefail
cd "$(dirname "$0")/.."
CMD="${1:-}"; shift || true
APP_URL="$(python3 -c 'import json; print(json.load(open("app.config.json"))["appUrl"])')"
ADMIN_KEY="${ADMIN_KEY:-}"
if [[ -z "$ADMIN_KEY" && -f .admin-key ]]; then ADMIN_KEY="$(<.admin-key)"; fi
[[ -n "$ADMIN_KEY" ]] || { printf 'missing ADMIN_KEY\n' >&2; exit 1; }
APP_KEY="${APP_KEY:-$ADMIN_KEY}"
post() {
  local action="$1" args="$2" response
  response="$(curl -sS --max-time 20 -X POST "$APP_URL/actions" -H 'content-type: application/json' -H "x-app-key: $APP_KEY" -H "x-admin-key: $ADMIN_KEY" -d "$(ACTION="$action" ARGS="$args" python3 -c 'import json,os; print(json.dumps({"action":os.environ["ACTION"],"args":json.loads(os.environ["ARGS"])}))')")"
  RESPONSE="$response" python3 - <<'PY'
import json,os,sys
x=json.loads(os.environ['RESPONSE'])
if 'data' not in x:
 err=x.get('error'); message=err.get('message','plan action failed') if isinstance(err,dict) else str(err or 'plan action failed')
 print(message,file=sys.stderr); raise SystemExit(10)
print(json.dumps(x['data'],separators=(',',':')))
PY
}
case "$CMD" in
  acquire)
    IDS="${1:-}"; MODE="${2:-plan_and_build}"; INFLIGHT="${3:-}"; RETRY_OF="${4:-0}"
    [[ "$IDS" =~ ^[0-9]+(,[0-9]+){0,9}$ ]] || { printf 'acquire needs 1-10 ids\n' >&2; exit 2; }
    BASE="$(git rev-parse HEAD)"
    ARGS="$(IDS="$IDS" MODE="$MODE" INFLIGHT="$INFLIGHT" RETRY_OF="$RETRY_OF" BASE="$BASE" python3 -c 'import json,os; csv=lambda v:[int(x) for x in v.split(",") if x]; print(json.dumps({"ids":csv(os.environ["IDS"]),"mode":os.environ["MODE"],"inflightIds":csv(os.environ["INFLIGHT"]),"retryOf":int(os.environ["RETRY_OF"]),"baseCommit":os.environ["BASE"]}))')"
    post adminAcquireFeedbackPlan "$ARGS" ;;
  acquire-next)
    MODE="${1:-plan_and_build}"; INFLIGHT="${2:-}"; RETRY_OF="${3:-0}"; EXCLUDE="${4:-}"
    BASE="$(git rev-parse HEAD)"
    ARGS="$(MODE="$MODE" INFLIGHT="$INFLIGHT" RETRY_OF="$RETRY_OF" EXCLUDE="$EXCLUDE" BASE="$BASE" python3 -c 'import json,os; csv=lambda v:[int(x) for x in v.split(",") if x]; print(json.dumps({"ids":[],"mode":os.environ["MODE"],"inflightIds":csv(os.environ["INFLIGHT"]),"retryOf":int(os.environ["RETRY_OF"]),"excludeIds":csv(os.environ["EXCLUDE"]),"baseCommit":os.environ["BASE"]}))')"
    post adminAcquireFeedbackPlan "$ARGS" ;;
  publish)
    PLAN_ID="${1:-}"; TOKEN="${2:-}"; IDS="${3:-}"; DEFERRED="${4:-}"; PLAN_FILE="${5:-}"
    [[ -f "$PLAN_FILE" ]] || { printf 'publish needs a plan JSON file\n' >&2; exit 2; }
    ARGS="$(PLAN_ID="$PLAN_ID" TOKEN="$TOKEN" IDS="$IDS" DEFERRED="$DEFERRED" PLAN_FILE="$PLAN_FILE" python3 - <<'PY'
import json,os
p=json.load(open(os.environ['PLAN_FILE'],encoding='utf-8'))
csv=lambda v:[int(x) for x in v.split(',') if x]
print(json.dumps({'planId':int(os.environ['PLAN_ID']),'token':os.environ['TOKEN'],'ids':csv(os.environ['IDS']),'deferredIds':csv(os.environ['DEFERRED']),'summary':p['summary'],'planText':p['plan_text'],'items':p.get('items',[])}))
PY
)"
    post adminPublishFeedbackPlan "$ARGS" ;;
  claim)
    post adminClaimFeedbackPlan "$(printf '{\"planId\":%d}' "${1:-0}")" ;;
  fail)
    PLAN_ID="${1:-}"; REASON="${2:-plan validation failed}"; FORCE="${3:-false}"
    ARGS="$(PLAN_ID="$PLAN_ID" REASON="$REASON" FORCE="$FORCE" python3 -c 'import json,os; print(json.dumps({"planId":int(os.environ["PLAN_ID"]),"reason":os.environ["REASON"],"force":os.environ["FORCE"].lower()=="true"}))')"
    post adminFailFeedbackPlan "$ARGS" ;;
  *) printf 'usage: feedback-plan.sh acquire|acquire-next|publish|claim|fail ...\n' >&2; exit 2 ;;
esac
