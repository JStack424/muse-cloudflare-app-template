#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MAIN_ROOT="$(dirname "$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir)")"
WRAPPER="$ROOT/scripts/feedback-release.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
STATE="$TMP/batch-11-12.json"
STATUS_LOG="$TMP/status.log"; WORKTREE_LOG="$TMP/worktree.log"; DEPLOY_LOG="$TMP/deploy.log"
ROLLBACK_LOG="$TMP/rollback.log"; BUILD_LOG="$TMP/builds.log"; COMPLETE_FILE="$TMP/completed"
DEPLOYMENT_FILE="$TMP/deployment"; CANCELED_FILE="$TMP/canceled"; BATON_LOG="$TMP/baton.log"

cat > "$TMP/bin/feedback-status" <<'SH'
#!/usr/bin/env bash
printf '%s expect=%s require=%s summaries=%s\n' "$*" "${FEEDBACK_EXPECT_STATUS:-}" "${FEEDBACK_REQUIRE_CHANGED:-}" "${FEEDBACK_SUMMARIES_JSON:-}" >> "$STATUS_LOG"
if [[ "${FAIL_COMPLETE:-0}" == 1 && "${2:-}" == completed ]]; then exit 10; fi
if [[ "${2:-}" == completed ]]; then
  summary="$(ID="$1" python3 -c 'import json,os; print(json.loads(os.environ["FEEDBACK_SUMMARIES_JSON"])[os.environ["ID"]])')"
  printf '%s:%s\n' "$1" "$summary" >> "$COMPLETE_FILE"
  if [[ "${KILL_RUNNER_AFTER_COMPLETE:-0}" == 1 ]]; then kill -KILL "$PPID"; sleep 1; fi
fi
SH
cat > "$TMP/bin/row-state" <<'SH'
#!/usr/bin/env bash
id="$1"
if grep -qx "$id" "$CANCELED_FILE" 2>/dev/null; then
  printf '{"exists":true,"status":"rejected","summary":"__feedback_canceled__"}\n'
  exit 0
fi
line="$(grep "^$id:" "$COMPLETE_FILE" 2>/dev/null | tail -n1 || true)"
if [[ -n "$line" ]]; then
  ID="$id" SUMMARY="${line#*:}" python3 -c 'import json,os; print(json.dumps({"exists":True,"status":"completed","summary":os.environ["SUMMARY"]}))'
else
  printf '{"exists":true,"status":"seen","summary":null}\n'
fi
SH
cat > "$TMP/bin/feedback-worktree" <<'SH'
#!/usr/bin/env bash
cmd="${1:-}"; ids="${2:-}"; printf '%s %s\n' "$cmd" "$ids" >> "$WORKTREE_LOG"
case "$cmd" in
  metadata) [[ -f "$STATE" ]] || exit 1; printf '%s\n' "$STATE" ;;
  check) [[ -f "$STATE" && "${FAIL_CHECK:-0}" != 1 ]] ;;
  land)
    [[ -f "$STATE" ]] || exit 1
    # Production rechecks ownership before fast-forwarding main. A
    # cancellation during deploy therefore fails conservatively and rolls back.
    [[ ! -s "$CANCELED_FILE" ]] || exit 10
    python3 - "$STATE" "$MAIN_ROOT" <<'PY'
import json,os,subprocess,sys,time
p,root=sys.argv[1:]; d=json.load(open(p)); d['landed_commit']=subprocess.check_output(['git','-C',root,'rev-parse','HEAD'],text=True).strip(); d['landed_at']=int(time.time()); t=p+'.tmp'; json.dump(d,open(t,'w')); os.replace(t,p)
PY
    if [[ "${CANCEL_AFTER_LAND:-0}" == 1 ]]; then printf '11\n' > "$CANCELED_FILE"; fi
    if [[ "${FAIL_LAND_AFTER_MARKER:-0}" == 1 ]]; then exit 10; fi
    ;;
  finalize)
    python3 - "$STATE" <<'PY'
import json,sys
assert json.load(open(sys.argv[1])).get('landed_commit')
PY
    rm -f "$STATE" ;;
  *) exit 2 ;;
esac
SH
cat > "$TMP/bin/deployment-status" <<'SH'
#!/usr/bin/env bash
v="$(cat "$DEPLOYMENT_FILE")"
printf '{"versions":[{"version_id":"%s","percentage":100}]}\n' "$v"
SH
cat > "$TMP/bin/fake-deploy" <<'SH'
#!/usr/bin/env bash
printf 'deploy\n' >> "$DEPLOY_LOG"
if [[ "${FAIL_DEPLOY:-0}" == 1 ]]; then exit 7; fi
if [[ "${CANCEL_DURING_DEPLOY:-0}" == 1 ]]; then printf '11\n' > "$CANCELED_FILE"; fi
printf version-after > "$DEPLOYMENT_FILE"
SH
cat > "$TMP/bin/fake-rollback" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$1" >> "$ROLLBACK_LOG"
printf '%s' "$1" > "$DEPLOYMENT_FILE"
SH
cat > "$TMP/bin/fake-baton" <<'SH'
#!/usr/bin/env bash
printf '%s %s\n' "$1" "${2:-}" >> "$BATON_LOG"
if [[ "$1" == prepare-release && "${BATON_HANDOFF:-0}" == 1 ]]; then exit 75; fi
SH
chmod +x "$TMP/bin/"*
export ROOT MAIN_ROOT STATE STATUS_LOG WORKTREE_LOG DEPLOY_LOG ROLLBACK_LOG BUILD_LOG COMPLETE_FILE DEPLOYMENT_FILE CANCELED_FILE BATON_LOG
SUMMARIES='{"11":"First request shipped","12":"Second request shipped"}'
COMMON=(env PATH="$TMP/bin:$PATH" FEEDBACK_SUMMARIES_JSON="$SUMMARIES" FEEDBACK_STATUS_CMD="$TMP/bin/feedback-status" FEEDBACK_WORKTREE_CMD="$TMP/bin/feedback-worktree" FEEDBACK_ROLLBACK_CMD="$TMP/bin/fake-rollback" FEEDBACK_DEPLOYMENT_STATUS_CMD="$TMP/bin/deployment-status" FEEDBACK_ROW_STATE_CMD="$TMP/bin/row-state" FEEDBACK_BUILD_LOG="$BUILD_LOG" FEEDBACK_RELEASE_LOCK="$TMP/final-release.lock" FEEDBACK_RELEASE_LOCK_WAIT_SECS=1 FEEDBACK_BATON_DISABLED=1)
reset_case() {
  : > "$STATUS_LOG"; : > "$WORKTREE_LOG"; : > "$DEPLOY_LOG"; : > "$ROLLBACK_LOG"; : > "$BUILD_LOG"; : > "$BATON_LOG"
  rm -f "$COMPLETE_FILE" "$CANCELED_FILE" "$TMP/final-release.lock"
  printf version-before > "$DEPLOYMENT_FILE"
  cat > "$STATE" <<JSON
{"ids":[11,12],"main":"$MAIN_ROOT","path":"$ROOT","branch":"feedback-batch-11-12-test","base":"base-commit","created_at":1}
JSON
}

# An old worker's baton refuses release before the lock/deploy and leaves the
# exact batch for immediate watcher continuation.
reset_case
set +e
"${COMMON[@]}" FEEDBACK_BATON_DISABLED=0 FEEDBACK_BATON_CMD="$TMP/bin/fake-baton" BATON_HANDOFF=1 "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy" >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" -eq 75 && -e "$STATE" && ! -s "$DEPLOY_LOG" && ! -s "$STATUS_LOG" ]]
grep -qx 'prepare-release 11,12' "$BATON_LOG"
grep -q 'release-ready checkpoint saved' "$BUILD_LOG"

# Ordinary success integrates baton prepare + cleanup around one deploy.
reset_case
"${COMMON[@]}" FEEDBACK_BATON_DISABLED=0 FEEDBACK_BATON_CMD="$TMP/bin/fake-baton" "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy"
grep -qx 'prepare-release 11,12' "$BATON_LOG"
grep -qx 'complete 11,12' "$BATON_LOG"

# Legacy/manual test mode still has one deploy and removes ownership.
reset_case
"${COMMON[@]}" "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy"
[[ "$(grep -c '^deploy$' "$DEPLOY_LOG")" == 1 ]]
grep -q '^11 completed expect=seen require=1 summaries=' "$STATUS_LOG"
grep -q '^12 completed expect=seen require=1 summaries=' "$STATUS_LOG"
[[ ! -e "$STATE" ]]
grep -q 'release complete' "$BUILD_LOG"

# Cancellation during deploy is caught by the real land preflight. Production
# rolls back conservatively and leaves the exact batch recoverable.
reset_case
set +e
"${COMMON[@]}" CANCEL_DURING_DEPLOY=1 "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy" >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" -eq 10 && -e "$STATE" && ! -s "$STATUS_LOG" ]]
grep -qx 'version-before' "$ROLLBACK_LOG"

# Cancellation after landing is preserved without wedging an unaffected
# sibling in Working; completion can resume row-by-row without another deploy.
reset_case
"${COMMON[@]}" CANCEL_AFTER_LAND=1 "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy"
! grep -q '^11 completed ' "$STATUS_LOG"
grep -q '^12 completed ' "$STATUS_LOG"
[[ ! -e "$STATE" ]]

# A failed final ownership/cancellation check never starts deployment.
reset_case
set +e
"${COMMON[@]}" FAIL_CHECK=1 "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy" >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" -ne 0 && -e "$STATE" && ! -s "$DEPLOY_LOG" && ! -s "$STATUS_LOG" ]]

# A normal deploy failure rolls back, but leaves ordinary Working ownership for recovery.
reset_case
set +e
"${COMMON[@]}" FAIL_DEPLOY=1 "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy" >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" -eq 7 && -e "$STATE" && ! -s "$STATUS_LOG" ]]
grep -qx 'version-before' "$ROLLBACK_LOG"
grep -q 'rows remain recoverable' "$BUILD_LOG"

# A hard death after deploy leaves no durable lock or special row state. The
# exact batch can retry normally (a second upload is safer than an orphaned row).
reset_case
set +e
"${COMMON[@]}" FEEDBACK_TEST_KILL_AFTER_DEPLOY=1 "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy" >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" -eq 137 && -e "$STATE" && ! -s "$STATUS_LOG" ]]
"${COMMON[@]}" "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy"
[[ "$(grep -c '^deploy$' "$DEPLOY_LOG")" == 2 && ! -e "$STATE" ]]

# A hard death after landing records only the landed commit. Retry completes
# History without another deployment or another land.
reset_case
set +e
"${COMMON[@]}" FEEDBACK_TEST_KILL_AFTER_LAND=1 "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy" >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" -eq 137 && -e "$STATE" ]]
land_count="$(grep -c '^land 11,12$' "$WORKTREE_LOG")"
"${COMMON[@]}" "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy"
[[ "$(grep -c '^deploy$' "$DEPLOY_LOG")" == 1 ]]
[[ "$(grep -c '^land 11,12$' "$WORKTREE_LOG")" == "$land_count" ]]
[[ ! -e "$STATE" ]]

# A transient completion failure after landing remains recoverable and never
# rolls production back or deploys again.
reset_case
set +e
"${COMMON[@]}" FAIL_COMPLETE=1 "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy" >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" -eq 10 && -e "$STATE" && ! -s "$ROLLBACK_LOG" ]]
"${COMMON[@]}" "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy"
[[ "$(grep -c '^deploy$' "$DEPLOY_LOG")" == 1 && ! -e "$STATE" ]]

# If the land helper exits after recording the landed commit but before the
# caller flips its in-memory flag, the exit trap must preserve production.
reset_case
set +e
"${COMMON[@]}" FAIL_LAND_AFTER_MARKER=1 "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy" >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" -eq 10 && -e "$STATE" && ! -s "$ROLLBACK_LOG" ]]
grep -q 'batch reached main' "$BUILD_LOG"
"${COMMON[@]}" "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy"
[[ "$(grep -c '^deploy$' "$DEPLOY_LOG")" == 1 && ! -e "$STATE" ]]

# Process serialization is bounded. A busy lock returns promptly and leaves
# the batch untouched for the normal stale-recovery wake.
reset_case
(
  exec 8>"$TMP/final-release.lock"
  flock 8
  sleep 3
) &
holder=$!
sleep 0.1
set +e
env "${COMMON[@]:1}" FEEDBACK_RELEASE_LOCK_WAIT_SECS=0 "$WRAPPER" 11,12 -- "$TMP/bin/fake-deploy" >/dev/null 2>&1
rc=$?
set -e
kill "$holder" 2>/dev/null || true
wait "$holder" 2>/dev/null || true
[[ "$rc" -eq 75 && -e "$STATE" && ! -s "$DEPLOY_LOG" && ! -s "$STATUS_LOG" ]]
grep -q 'release lock stayed busy' "$BUILD_LOG"

# Compatibility entry point delegates to the bounded helper and contains no
# release logic or durable state of its own.
grep -q 'exec .*feedback-release.sh' "$ROOT/scripts/feedback-run-guarded.sh"

printf 'feedback-release regression checks passed (bounded lock and crash recovery)\n'
