#!/usr/bin/env bash
# Bounded final release for one chosen feedback batch.
# Usage: FEEDBACK_SUMMARIES_JSON='{"1":"...","2":"..."}' \
#   feedback-release.sh <id[,id...]> -- <deploy-command> [args...]
#
# The only lock is a process-scoped flock with a bounded wait. It is released
# automatically on every exit, including process death. No database lease or
# durable deploy guard exists. If a process dies, rows stay Working and the
# normal stale-recovery path retries the exact recorded batch.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$SCRIPT_DIR/.." && pwd)"
LATEST_NODE_BIN="$(find "$HOME/.nvm/versions/node" -mindepth 2 -maxdepth 2 -type d -name bin 2>/dev/null | sort -V | tail -n 1 || true)"
if [[ -n "$LATEST_NODE_BIN" ]]; then export PATH="$LATEST_NODE_BIN:$PATH"; fi
IDS="${1:-}"
[[ "$IDS" =~ ^[1-9][0-9]*(,[1-9][0-9]*)*$ ]] || {
  printf 'usage: %s <feedback-id[,id...]> -- <deploy-command> [args...]\n' "${0##*/}" >&2
  exit 2
}
shift
[[ "${1:-}" == "--" ]] || { printf 'missing -- before command\n' >&2; exit 2; }
shift
(( $# > 0 )) || { printf 'missing release command\n' >&2; exit 2; }
SUMMARIES_JSON="${FEEDBACK_SUMMARIES_JSON:-}"
[[ -n "$SUMMARIES_JSON" ]] || { printf 'FEEDBACK_SUMMARIES_JSON is required for batch completion\n' >&2; exit 2; }
IDS="$IDS" SUMMARIES_JSON="$SUMMARIES_JSON" python3 - <<'PY' >/dev/null
import json,os
ids={str(int(x)) for x in os.environ["IDS"].split(",")}
data=json.loads(os.environ["SUMMARIES_JSON"])
assert isinstance(data,dict) and set(data)==ids
assert all(isinstance(v,str) and 0 < len(v.strip()) <= 120 for v in data.values())
PY

COMMON_DIR="$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)" || exit 1
MAIN_REPO="$(dirname "$COMMON_DIR")"
STATUS_CMD="${FEEDBACK_STATUS_CMD:-$MAIN_REPO/scripts/feedback-status.sh}"
WORKTREE_CMD="${FEEDBACK_WORKTREE_CMD:-$MAIN_REPO/scripts/feedback-worktree.sh}"
BUILD_LOG="${FEEDBACK_BUILD_LOG:-$MAIN_REPO/builds.log}"
RELEASE_LOCK="${FEEDBACK_RELEASE_LOCK:-$COMMON_DIR/feedback-final-release.lock}"
LOCK_WAIT_SECS="${FEEDBACK_RELEASE_LOCK_WAIT_SECS:-90}"
[[ "$LOCK_WAIT_SECS" =~ ^[0-9]+$ ]] || { printf 'FEEDBACK_RELEASE_LOCK_WAIT_SECS must be a non-negative integer\n' >&2; exit 2; }
APP_URL="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("appUrl",""))' "$MAIN_REPO/app.config.json")"
ADMIN_KEY="${ADMIN_KEY:-$(cat "$MAIN_REPO/.admin-key" 2>/dev/null || true)}"
APP_KEY="${APP_KEY:-$ADMIN_KEY}"
STATE_PATH="$("$WORKTREE_CMD" metadata "$IDS")" || { printf 'batch %s has no ownership metadata\n' "$IDS" >&2; exit 10; }
BATON_ENABLED=1
[[ "${FEEDBACK_BATON_DISABLED:-0}" == 1 ]] && BATON_ENABLED=0

log_line() {
  printf '[%s] #%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$IDS" "$1" >> "$BUILD_LOG" 2>/dev/null || true
}
run_baton() {
  if [[ -n "${FEEDBACK_BATON_CMD:-}" ]]; then
    "$FEEDBACK_BATON_CMD" "$@"
  elif [[ -x "$MAIN_REPO/scripts/feedback-worker-baton.sh" ]]; then
    "$MAIN_REPO/scripts/feedback-worker-baton.sh" "$@"
  else
    # During this feature's first isolated release the baton exists only in the
    # batch worktree. After landing, the main-repo path takes over for cleanup.
    "$REPO/scripts/feedback-worker-baton.sh" "$@"
  fi
}
clear_baton() {
  [[ "$BATON_ENABLED" == 1 ]] || return 0
  run_baton complete "$IDS" >/dev/null 2>&1 || log_line "note — completed release left a stale baton for watcher cleanup"
}
metadata_field() {
  python3 - "$STATE_PATH" "$1" <<'PY'
import json,sys
try: print(json.load(open(sys.argv[1],encoding="utf-8")).get(sys.argv[2],""))
except Exception: print("")
PY
}
deployment_id() {
  if [[ -n "${FEEDBACK_DEPLOYMENT_STATUS_CMD:-}" ]]; then
    "$FEEDBACK_DEPLOYMENT_STATUS_CMD"
  else
    if [[ -z "${CLOUDFLARE_API_TOKEN:-}" && -f "$MAIN_REPO/.cf-token" ]]; then
      CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < "$MAIN_REPO/.cf-token")"
      export CLOUDFLARE_API_TOKEN
    fi
    npx wrangler deployments status --json
  fi | python3 -c 'import json,sys; d=json.load(sys.stdin); v=[x for x in d.get("versions",[]) if float(x.get("percentage",0))>0]; assert len(v)==1 and float(v[0].get("percentage",0))==100; print(v[0]["version_id"])'
}
rollback_prior() {
  local prior="$1"
  [[ -n "$prior" ]] || return 1
  if [[ -n "${FEEDBACK_ROLLBACK_CMD:-}" ]]; then "$FEEDBACK_ROLLBACK_CMD" "$prior"
  else npx wrangler rollback "$prior" --yes --message "feedback batch #$IDS failed before landing; restore prior deployment"
  fi
}
row_state_json() {
  local id="$1" body response
  if [[ -n "${FEEDBACK_ROW_STATE_CMD:-}" ]]; then
    "$FEEDBACK_ROW_STATE_CMD" "$id"
    return
  fi
  body="$(printf '{\"action\":\"feedbackRequestState\",\"args\":{\"id\":%s}}' "$id")"
  response="$(curl -fsS --max-time 20 -X POST "$APP_URL/actions" -H 'content-type: application/json' \
    -H "x-app-key: $APP_KEY" -H "x-admin-key: $ADMIN_KEY" -d "$body")" || return 1
  RESP="$response" python3 - <<'PY'
import json,os
print(json.dumps(json.loads(os.environ["RESP"])["data"],separators=(",",":")))
PY
}
complete_rows() {
  local id summary state status current one_summary
  while IFS= read -r id; do
    summary="$(ID="$id" SUMMARIES_JSON="$SUMMARIES_JSON" python3 -c 'import json,os; print(json.loads(os.environ["SUMMARIES_JSON"])[os.environ["ID"]])')"
    state="$(row_state_json "$id")" || return 10
    read -r status current < <(STATE="$state" python3 - <<'PY'
import json,os
s=json.loads(os.environ["STATE"])
print(s.get("status") or "pending", json.dumps(s.get("summary"),separators=(",",":")))
PY
)
    if [[ "$status" == completed && "$current" == "$(SUMMARY="$summary" python3 -c 'import json,os; print(json.dumps(os.environ["SUMMARY"],separators=(",",":")))')" ]]; then
      continue
    fi
    # Cancellation may race the final preflight. Keep the cancellation and
    # finish unaffected siblings individually rather than wedging the batch.
    if [[ "$status" == rejected && "$current" == '"__feedback_canceled__"' ]]; then
      continue
    fi
    [[ "$status" == seen ]] || {
      printf 'request %s changed to %s before completion; preserving recovery metadata\n' "$id" "$status" >&2
      return 10
    }
    one_summary="$(ID="$id" SUMMARY="$summary" python3 -c 'import json,os; print(json.dumps({os.environ["ID"]:os.environ["SUMMARY"]},separators=(",",":")))')"
    FEEDBACK_SUMMARIES_JSON="$one_summary" FEEDBACK_EXPECT_STATUS=seen FEEDBACK_REQUIRE_CHANGED=1 \
      "$STATUS_CMD" "$id" completed >/dev/null || return 10
  done < <(tr ',' '\n' <<< "$IDS")
}

DEPLOY_ATTEMPTED=0
LANDED=0
PRIOR_VERSION=""
finish_release() {
  local rc="$1" marker current branch target
  trap - EXIT
  if [[ "$rc" -ne 0 && "$DEPLOY_ATTEMPTED" == 1 && "$LANDED" != 1 ]]; then
    # Do not undo production if landing reached main but the shell exited in
    # the tiny window before LANDED=1. The durable marker normally proves it;
    # while land is between fast-forward and marker write, the owned branch
    # still provides the target commit. Exact-batch recovery finishes later.
    current="$(git -C "$MAIN_REPO" rev-parse HEAD 2>/dev/null || true)"
    marker="$(metadata_field landed_commit)"
    branch="$(metadata_field branch)"
    target=""
    [[ -z "$branch" ]] || target="$(git -C "$MAIN_REPO" rev-parse "refs/heads/$branch" 2>/dev/null || true)"
    if [[ (-n "$marker" && "$current" == "$marker") || (-n "$target" && "$current" == "$target") ]]; then
      log_line "recoverable — batch reached main; preserving deployment for History recovery"
    elif rollback_prior "$PRIOR_VERSION" >/dev/null 2>&1; then
      log_line "rollback — restored prior deployment after release failure; rows remain recoverable"
    else
      log_line "failed — release and rollback both failed; rows remain Working for stale recovery"
    fi
  fi
  exit "$rc"
}
trap 'finish_release "$?"' EXIT

# Event-hook workers have a hard runtime budget. Refuse to begin a long release
# near that boundary: persist an exact git/summaries baton and let the watcher
# wake a fresh worker on its next poll. This state has no database authority and
# never suppresses ordinary recovery.
if [[ "$BATON_ENABLED" == 1 ]]; then
  set +e
  FEEDBACK_SUMMARIES_JSON="$SUMMARIES_JSON" run_baton prepare-release "$IDS"
  BATON_RC=$?
  set -e
  if [[ "$BATON_RC" -eq 75 ]]; then
    log_line "handoff — release-ready checkpoint saved for a fresh worker"
    exit 75
  elif [[ "$BATON_RC" -ne 0 ]]; then
    log_line "failed — worker baton missing or invalid; release not started"
    exit "$BATON_RC"
  fi
fi

exec 9>"$RELEASE_LOCK"
if ! flock -w "$LOCK_WAIT_SECS" 9; then
  log_line "retryable — release lock stayed busy for ${LOCK_WAIT_SECS}s; rows remain Working"
  exit 75
fi

# A prior process may have landed and died before the status transition. This
# is the only durable recovery marker: one landed commit, not a release state
# machine. Finish the exact batch without deploying again.
LANDED_COMMIT="$(metadata_field landed_commit)"
if [[ -n "$LANDED_COMMIT" ]]; then
  CURRENT_MAIN="$(git -C "$MAIN_REPO" rev-parse HEAD)"
  [[ "$CURRENT_MAIN" == "$LANDED_COMMIT" ]] || {
    printf 'landed commit %s is not current main; preserving batch for recovery\n' "$LANDED_COMMIT" >&2
    exit 10
  }
  complete_rows
  "$WORKTREE_CMD" finalize "$IDS"
  clear_baton
  log_line "release recovered — completed already-landed batch without another deploy"
  exit 0
fi

# Final ownership/cancellation check. There is intentionally no persistent
# database guard after this point: cancellation may win a later status CAS,
# and any interruption leaves ordinary Working rows eligible for stale recovery.
"$WORKTREE_CMD" check "$IDS"
PRIOR_VERSION="${FEEDBACK_PRIOR_VERSION:-$(deployment_id)}"
DEPLOY_ATTEMPTED=1
"$@"
if [[ "${FEEDBACK_TEST_KILL_AFTER_DEPLOY:-0}" == 1 ]]; then kill -KILL $$; fi

"$WORKTREE_CMD" land "$IDS"
LANDED=1
if [[ "${FEEDBACK_TEST_KILL_AFTER_LAND:-0}" == 1 ]]; then kill -KILL $$; fi

complete_rows
"$WORKTREE_CMD" finalize "$IDS"
clear_baton
log_line "release complete — deployed once, landed, and moved batch to History"
exit 0
