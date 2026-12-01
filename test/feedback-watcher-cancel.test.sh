#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REAL_HOME="$HOME"
TMP="$(mktemp -d /tmp/feedback-watcher-cancel.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT
HOME="$TMP/home"; export HOME
REPO="$TMP/repo"; STATE="$HOME/hooks/state/test-feedback"
mkdir -p "$REPO/scripts" "$REPO/node_modules/.bin" "$REPO/client/src" "$REPO/worker/src" "$REPO/db" "$REPO/test" "$STATE" "$HOME/hooks/scripts/lib"
git -C "$REPO" init -q
cp "$ROOT/scripts/wrangler-json.sh" "$REPO/scripts/wrangler-json.sh"
cp "$ROOT/scripts/feedback-candidate-selector.py" "$REPO/scripts/feedback-candidate-selector.py"
cp "$REAL_HOME/hooks/scripts/lib/icb-watcher.py" "$HOME/hooks/scripts/lib/icb-watcher.py"
printf token > "$REPO/.cf-token"
printf 'separate-admin-key-1234567890' > "$REPO/.admin-key"
printf '{"slug":"test","appUrl":"https://test.invalid"}\n' > "$REPO/app.config.json"
cat > "$TMP/runtime.sh" <<'SH'
log(){ :; }
silent(){ printf 'silent:%s\n' "$1"; }
wake(){ printf 'unexpected wake\n' >&2; exit 91; }
SH
cat > "$REPO/node_modules/.bin/wrangler" <<'SH'
#!/usr/bin/env bash
sql=""
while (( $# )); do
  if [[ "$1" == "--command" ]]; then shift; sql="${1:-}"; break; fi
  shift
done
printf '%s\n' "$sql" >> "$TEST_D1_CALLS"
if [[ "${TEST_PURGE_FAIL:-0}" == 1 && "$sql" == *"DELETE FROM"* && "$sql" == *"__feedback_canceled__"* ]]; then
  printf 'purge denied\n' >&2
  exit 42
fi
if [[ -n "${TEST_D1_ACTIVE_JSON:-}" && "$sql" == *"status IN ('batching','seen')"* ]]; then
  printf '%s\n' "$TEST_D1_ACTIVE_JSON"
else
  printf '[{"results":[]}]\n'
fi
SH
chmod +x "$REPO/node_modules/.bin/wrangler"
cat > "$REPO/scripts/feedback-status.sh" <<'SH'
#!/usr/bin/env bash
printf '%s %s\n' "$1" "$2" >> "$TEST_CALLS"
printf '%s %s\n' "${FEEDBACK_EXPECT_STATUS:-}" "${FEEDBACK_REQUIRE_CHANGED:-}" >> "$TEST_STATUS_GUARDS"
[[ "${TEST_REOPEN_CAS_FAIL:-0}" != 1 ]] || exit 10
SH
cat > "$REPO/scripts/feedback-worktree.sh" <<'SH'
#!/usr/bin/env bash
case "$1" in
 active) cat "$TEST_ACTIVE" 2>/dev/null || true ;;
 abandon) printf '%s\n' "$2" >> "$TEST_ABANDON" ;;
 *) exit 2 ;;
esac
SH
chmod +x "$REPO/scripts/"*.sh
python3 - "$ROOT/templates/feedback-watcher.template.sh" "$TMP/watcher.sh" "$REPO" <<'PY'
import sys
s=open(sys.argv[1]).read()
for a,b in {
 "__REPO_PATH__":sys.argv[3], "__DATABASE_NAME__":"db", "__APP_NAME__":"Test",
 "__APP_SLUG__":"test", "__HOOK_ID__":"test-feedback", "__FEEDBACK_TABLE__":"feedback",
 "__NEW_APP_TABLE__":"new_app_requests", "__APP_TITLE__":"Test"
}.items(): s=s.replace(a,b)
open(sys.argv[2],"w").write(s)
PY
chmod +x "$TMP/watcher.sh"
export HATCH_HOOK_RUNTIME="$TMP/runtime.sh" HATCH_HOOK_DRY_RUN=0
export TEST_CALLS="$TMP/calls" TEST_ACTIVE="$TMP/active" TEST_ABANDON="$TMP/abandon" TEST_D1_CALLS="$TMP/d1-calls" TEST_STATUS_GUARDS="$TMP/status-guards"
export TEST_PURGE_FAIL=0 TEST_REOPEN_CAS_FAIL=0
: > "$TEST_STATUS_GUARDS"

# A stale active row is always eligible for exact-batch recovery, even if an
# older deployment left a legacy guard-looking reason behind. No durable marker
# may suppress the watcher indefinitely.
STALE_LAST="$TMP/stale-last.json"; STALE_STATUS="$TMP/stale-status.json"; STALE_ACT="$TMP/stale-activity.log"
WATCHER_ROWS='[{"results":[{"id":99,"status":"seen","last_updated":1,"blocked_reason":"__deploy_guard__:legacy"}]}]' \
WATCH_LAST="$STALE_LAST" WATCH_STATUS="$STALE_STATUS" WATCH_ACT="$STALE_ACT" WATCH_STALE_MIN=12 \
WATCH_JOURNAL_AGE=9999 WATCH_EDITS='' WATCH_PROCS='' WATCH_DIRTY='' WATCH_INFLIGHT=99 WATCH_APP=Test \
python3 "$HOME/hooks/scripts/lib/icb-watcher.py" > "$TMP/stale-summary.json"
python3 - "$TMP/stale-summary.json" <<'PY'
import json,sys
assert json.load(open(sys.argv[1]))["stalled"] == [99]
PY

run_case() {
  local mode="$1" origin="${2:-seen}"
  : > "$TEST_CALLS"; : > "$TEST_ABANDON"; : > "$TEST_D1_CALLS"; : > "$TEST_STATUS_GUARDS"; printf '1\n' > "$TEST_ACTIVE"
  printf '1,2,3\n' > "$STATE/inflight_ids"
  printf '1,2,3\n' > "$STATE/inflight_feedback_ids"
  : > "$STATE/inflight_new_app_ids"; : > "$STATE/cancellations_handled"
  if [[ "$mode" == marker ]]; then
    export TEST_QUEUE="{\"data\":{\"all\":[{\"id\":1,\"status\":\"rejected\",\"summary\":\"__feedback_canceled__\",\"blocked_reason\":\"__canceled_from__:$origin\"},{\"id\":2,\"status\":\"planning\"},{\"id\":3,\"status\":\"seen\"}],\"fb\":[],\"na\":[],\"perm\":[],\"plans\":[]}}"
  else
    # id 1 is authoritatively absent: a hard-deleted recorded inflight row.
    export TEST_QUEUE='{"data":{"all":[{"id":2,"status":"planning"},{"id":3,"status":"seen"}],"fb":[],"na":[],"perm":[],"plans":[]}}'
  fi
  mkdir -p "$TMP/bin"
  cat > "$TMP/bin/curl" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$TEST_QUEUE"
SH
  chmod +x "$TMP/bin/curl"
  PATH="$TMP/bin:$PATH" "$TMP/watcher.sh" >/dev/null
  grep -qx '1' "$TEST_ABANDON"
  grep -qx '2 pending' "$TEST_CALLS"
  grep -qx '3 pending' "$TEST_CALLS"
  grep -qx 'planning 1' "$TEST_STATUS_GUARDS"
  grep -qx 'seen 1' "$TEST_STATUS_GUARDS"
  [[ -z "$(tr -d '[:space:]' < "$STATE/inflight_feedback_ids")" ]]
  [[ -z "$(tr -d '[:space:]' < "$STATE/inflight_ids")" ]]
  [[ ! -s "$STATE/cancellations_handled" ]]
  grep -q "DELETE FROM feedback WHERE id = 1 AND status = 'rejected' AND summary = '__feedback_canceled__'" "$TEST_D1_CALLS"
}
run_case marker
run_case missing
run_case marker blocked

# Dry-run validates the authenticated snapshot, then exits before any queue or
# local-state mutation (including cancellation reconciliation).
: > "$TEST_CALLS"; : > "$TEST_ABANDON"; : > "$TEST_D1_CALLS"; : > "$TEST_STATUS_GUARDS"; printf '1\n' > "$TEST_ACTIVE"
printf '1,2,3\n' > "$STATE/inflight_ids"
printf '1,2,3\n' > "$STATE/inflight_feedback_ids"
: > "$STATE/inflight_new_app_ids"; : > "$STATE/cancellations_handled"; : > "$STATE/cancellations_cleanup_complete"
export TEST_QUEUE='{"data":{"all":[{"id":1,"status":"rejected","summary":"__feedback_canceled__","blocked_reason":"__canceled_from__:seen"},{"id":2,"status":"planning"}],"fb":[],"na":[],"perm":[],"plans":[]}}'
HATCH_HOOK_DRY_RUN=1 PATH="$TMP/bin:$PATH" "$TMP/watcher.sh" >/dev/null
[[ ! -s "$TEST_CALLS" && ! -s "$TEST_ABANDON" ]]
! grep -Eq '^(UPDATE|DELETE|INSERT)' "$TEST_D1_CALLS"
[[ "$(cat "$STATE/inflight_feedback_ids")" == "1,2,3" ]]
[[ ! -s "$STATE/cancellations_cleanup_complete" ]]

# If a sibling advances planning→seen after the snapshot, the exact-count CAS
# loses. Never overwrite it to pending and never finalize/abandon from stale
# evidence; the next authenticated poll will recalculate the scoped cleanup.
: > "$TEST_CALLS"; : > "$TEST_ABANDON"; : > "$TEST_D1_CALLS"; : > "$TEST_STATUS_GUARDS"; printf '1\n' > "$TEST_ACTIVE"
printf '1,2,3\n' > "$STATE/inflight_ids"
printf '1,2,3\n' > "$STATE/inflight_feedback_ids"
: > "$STATE/inflight_new_app_ids"; : > "$STATE/cancellations_handled"; : > "$STATE/cancellations_cleanup_complete"
export TEST_REOPEN_CAS_FAIL=1
export TEST_QUEUE='{"data":{"all":[{"id":1,"status":"rejected","summary":"__feedback_canceled__","blocked_reason":"__canceled_from__:seen"},{"id":2,"status":"planning"},{"id":3,"status":"seen"}],"fb":[],"na":[],"perm":[],"plans":[]}}'
OUT="$(PATH="$TMP/bin:$PATH" "$TMP/watcher.sh")"
export TEST_REOPEN_CAS_FAIL=0
grep -q 'sibling state advanced' <<< "$OUT"
grep -qx '2 pending' "$TEST_CALLS"
grep -qx 'planning 1' "$TEST_STATUS_GUARDS"
[[ ! -s "$TEST_ABANDON" ]]
[[ ! -s "$STATE/cancellations_handled" ]]
[[ ! -s "$STATE/cancellations_cleanup_complete" ]]
! grep -q "DELETE FROM feedback" "$TEST_D1_CALLS"
[[ "$(cat "$STATE/inflight_feedback_ids")" == "1,2,3" ]]

# A parked request with claim ownership but missing isolation is ambiguous:
# preserve everything instead of marking it handled (the exact #107 edge).
: > "$TEST_CALLS"; : > "$TEST_ABANDON"; : > "$TEST_ACTIVE"; : > "$TEST_D1_CALLS"
printf '1,2,3\n' > "$STATE/inflight_ids"
printf '1,2,3\n' > "$STATE/inflight_feedback_ids"
: > "$STATE/inflight_new_app_ids"; : > "$STATE/cancellations_handled"
export TEST_QUEUE='{"data":{"all":[{"id":1,"status":"rejected","summary":"__feedback_canceled__","blocked_reason":"__canceled_from__:needs_permission"},{"id":2,"status":"planning"},{"id":3,"status":"seen"}],"fb":[],"na":[],"perm":[],"plans":[]}}'
OUT="$(PATH="$TMP/bin:$PATH" "$TMP/watcher.sh")"
grep -q 'preserved everything' <<< "$OUT"
[[ ! -s "$STATE/cancellations_handled" ]]
[[ ! -s "$TEST_ABANDON" ]]
! grep -q "DELETE FROM feedback" "$TEST_D1_CALLS"
[[ "$(cat "$STATE/inflight_feedback_ids")" == "1,2,3" ]]

# A seen row with claim ownership but no recorded worktree is equally
# ambiguous: ownership alone does not identify safe filesystem isolation.
: > "$TEST_CALLS"; : > "$TEST_ABANDON"; : > "$TEST_ACTIVE"; : > "$TEST_D1_CALLS"
printf '1,2,3\n' > "$STATE/inflight_ids"
printf '1,2,3\n' > "$STATE/inflight_feedback_ids"
: > "$STATE/inflight_new_app_ids"; : > "$STATE/cancellations_handled"; : > "$STATE/cancellations_cleanup_complete"
export TEST_QUEUE='{"data":{"all":[{"id":1,"status":"rejected","summary":"__feedback_canceled__","blocked_reason":"__canceled_from__:seen"},{"id":2,"status":"planning"},{"id":3,"status":"seen"}],"fb":[],"na":[],"perm":[],"plans":[]}}'
OUT="$(PATH="$TMP/bin:$PATH" "$TMP/watcher.sh")"
grep -q 'preserved everything' <<< "$OUT"
[[ ! -s "$TEST_ABANDON" && ! -s "$STATE/cancellations_handled" ]]
! grep -q "DELETE FROM feedback" "$TEST_D1_CALLS"
[[ "$(cat "$STATE/inflight_feedback_ids")" == "1,2,3" ]]

# Authoritative hard deletion proves the row is gone, but not whether its owned
# unfinished files are safe to discard. Missing isolation must pause exactly
# like the parked/blocked ambiguity cases; an active record is tested above.
: > "$TEST_CALLS"; : > "$TEST_ABANDON"; : > "$TEST_ACTIVE"; : > "$TEST_D1_CALLS"
printf '1,2,3\n' > "$STATE/inflight_ids"
printf '1,2,3\n' > "$STATE/inflight_feedback_ids"
: > "$STATE/inflight_new_app_ids"; : > "$STATE/cancellations_handled"; : > "$STATE/cancellations_cleanup_complete"
export TEST_QUEUE='{"data":{"all":[{"id":2,"status":"planning"},{"id":3,"status":"seen"}],"fb":[],"na":[],"perm":[],"plans":[]}}'
OUT="$(PATH="$TMP/bin:$PATH" "$TMP/watcher.sh")"
grep -q 'preserved everything' <<< "$OUT"
[[ ! -s "$STATE/cancellations_handled" ]]
[[ ! -s "$TEST_ABANDON" ]]
! grep -q "DELETE FROM feedback" "$TEST_D1_CALLS"
[[ "$(cat "$STATE/inflight_feedback_ids")" == "1,2,3" ]]

# A blocked tombstone with no ownership/worktree has nothing isolated to
# abandon. Finalize it without touching unrelated current-claim siblings.
: > "$TEST_CALLS"; : > "$TEST_ABANDON"; : > "$TEST_ACTIVE"; : > "$TEST_D1_CALLS"
printf '2,3\n' > "$STATE/inflight_ids"
printf '2,3\n' > "$STATE/inflight_feedback_ids"
: > "$STATE/inflight_new_app_ids"; : > "$STATE/cancellations_handled"
export TEST_QUEUE='{"data":{"all":[{"id":1,"status":"rejected","summary":"__feedback_canceled__","blocked_reason":"__canceled_from__:blocked"},{"id":2,"status":"planning"},{"id":3,"status":"seen"}],"fb":[],"na":[],"perm":[],"plans":[]}}'
PATH="$TMP/bin:$PATH" "$TMP/watcher.sh" >/dev/null
[[ ! -s "$TEST_ABANDON" ]]
[[ ! -s "$TEST_CALLS" ]]
[[ ! -s "$STATE/cancellations_handled" ]]
grep -q "DELETE FROM feedback WHERE id = 1 AND status = 'rejected' AND summary = '__feedback_canceled__'" "$TEST_D1_CALLS"
[[ "$(cat "$STATE/inflight_feedback_ids")" == "2,3" ]]

# If the purge itself fails after scoped cleanup, the durable per-id completion
# marker must let both needs_permission and claimed-blocked requests retry the
# purge without falling back into the missing-worktree ambiguity guard.
run_purge_retry_case() {
  local origin="$1"
  : > "$TEST_CALLS"; : > "$TEST_ABANDON"; : > "$TEST_D1_CALLS"; printf '1\n' > "$TEST_ACTIVE"
  printf '1,2,3\n' > "$STATE/inflight_ids"
  printf '1,2,3\n' > "$STATE/inflight_feedback_ids"
  : > "$STATE/inflight_new_app_ids"; : > "$STATE/cancellations_handled"; : > "$STATE/cancellations_cleanup_complete"
  export TEST_PURGE_FAIL=1
  export TEST_QUEUE="{\"data\":{\"all\":[{\"id\":1,\"status\":\"rejected\",\"summary\":\"__feedback_canceled__\",\"blocked_reason\":\"__canceled_from__:$origin\"},{\"id\":2,\"status\":\"planning\"},{\"id\":3,\"status\":\"seen\"}],\"fb\":[],\"na\":[],\"perm\":[],\"plans\":[]}}"
  OUT="$(PATH="$TMP/bin:$PATH" "$TMP/watcher.sh")"
  export TEST_PURGE_FAIL=0
  grep -q 'tombstone purge will retry' <<< "$OUT"
  grep -qx '1' "$TEST_ABANDON"
  grep -q "DELETE FROM feedback WHERE id = 1 AND status = 'rejected' AND summary = '__feedback_canceled__'" "$TEST_D1_CALLS"
  [[ ! -s "$STATE/cancellations_handled" ]]
  [[ "$(cat "$STATE/inflight_feedback_ids")" == "1,2,3" ]]
  grep -qx '1:2,3' "$STATE/cancellations_cleanup_complete"

  # The worktree is correctly gone on retry. Only the completion marker may
  # bypass that ambiguity; abandonment/requeue must not run a second time.
  : > "$TEST_ABANDON"; : > "$TEST_CALLS"; : > "$TEST_D1_CALLS"; : > "$TEST_ACTIVE"
  RETRY_OUT="$(PATH="$TMP/bin:$PATH" "$TMP/watcher.sh")"
  ! grep -q 'preserved everything' <<< "$RETRY_OUT"
  grep -q "DELETE FROM feedback WHERE id = 1" "$TEST_D1_CALLS"
  [[ ! -s "$TEST_ABANDON" ]]
  [[ ! -s "$TEST_CALLS" ]]
  [[ ! -s "$STATE/cancellations_handled" ]]
  [[ ! -s "$STATE/cancellations_cleanup_complete" ]]
  [[ -z "$(tr -d '[:space:]' < "$STATE/inflight_feedback_ids")" ]]
  [[ -z "$(tr -d '[:space:]' < "$STATE/inflight_ids")" ]]
}
run_purge_retry_case needs_permission
run_purge_retry_case blocked

# Launcher dry-run must not process a pending launch announcement or create its
# hook state directory. The pending marker is deliberately present before the
# authenticated queue snapshot; wake() exits 91, so this also proves no worker
# was woken.
LAUNCH_WATCHER="$TMP/launcher-watcher.sh"
sed 's/\[\[ "test" == "app-template" \]\]/[[ "app-template" == "app-template" ]]/' "$TMP/watcher.sh" > "$LAUNCH_WATCHER"
chmod +x "$LAUNCH_WATCHER"
rm -rf "$STATE"
mkdir -p "$HOME/hooks/state/new-app-launches"
MARKER="$HOME/hooks/state/new-app-launches/dry-run.pending.json"
printf '{"slug":"dry-run","title":"Dry Run","url":"https://dry-run.invalid"}\n' > "$MARKER"
MARKER_BEFORE="$(sha256sum "$MARKER")"
export TEST_QUEUE='{"data":{"all":[],"fb":[],"na":[],"perm":[],"plans":[]}}'
OUT="$(HATCH_HOOK_DRY_RUN=1 PATH="$TMP/bin:$PATH" "$LAUNCH_WATCHER")"
grep -q 'dry run — authenticated queue snapshot validated' <<< "$OUT"
[[ ! -e "$STATE" ]]
[[ -f "$MARKER" ]]
[[ "$(sha256sum "$MARKER")" == "$MARKER_BEFORE" ]]

# A launcher row already in Working must never disappear behind a pending-only
# queue snapshot. After 12 minutes with no work evidence, the normal cadence
# wakes one ownership-preserving new_app_recovery worker, then observes the
# five-minute cooldown without replacing the typed ownership marker.
rm -f "$MARKER"
mkdir -p "$STATE"
printf 'feedback:|new_app:12\n' > "$STATE/inflight_ids"
printf '12\n' > "$STATE/inflight_new_app_ids"
: > "$STATE/inflight_feedback_ids"
cat > "$TMP/recovery-runtime.sh" <<'SH'
log(){ :; }
silent(){ printf 'silent:%s\n' "$1"; }
wake(){ printf '%s\n' "$1" > "$TEST_WAKE_REASON"; printf '%s\n' "$2" > "$TEST_WAKE_PAYLOAD"; printf 'wake:%s\n' "$1"; }
SH
export HATCH_HOOK_RUNTIME="$TMP/recovery-runtime.sh"
export TEST_WAKE_REASON="$TMP/wake-reason" TEST_WAKE_PAYLOAD="$TMP/wake-payload"
export TEST_D1_ACTIVE_JSON='[{"results":[{"id":12,"status":"seen","last_updated":1}]}]'
RECOVERY_OUT="$(PATH="$TMP/bin:$PATH" "$LAUNCH_WATCHER")"
grep -q '^wake:stalled App Template new-app request' <<< "$RECOVERY_OUT"
grep -q 'new_app_recovery' "$TEST_WAKE_PAYLOAD"
grep -q '"new_app_ids": "12"' "$TEST_WAKE_PAYLOAD"
[[ "$(cat "$STATE/inflight_new_app_ids")" == "12" ]]
[[ "$(cat "$STATE/inflight_ids")" == 'feedback:|new_app:12' ]]
SECOND_OUT="$(PATH="$TMP/bin:$PATH" "$LAUNCH_WATCHER")"
grep -q 'reclaim worker already woken <5min ago' <<< "$SECOND_OUT"
[[ "$(cat "$STATE/inflight_new_app_ids")" == "12" ]]

# Once the authoritative active-row query is empty, the normal cadence clears
# only launcher ownership. A terminal app build must not wedge the next claim.
export TEST_D1_ACTIVE_JSON='[{"results":[]}]'
TERMINAL_OUT="$(PATH="$TMP/bin:$PATH" "$LAUNCH_WATCHER")"
grep -q 'no new feedback' <<< "$TERMINAL_OUT"
[[ ! -s "$STATE/inflight_new_app_ids" ]]
[[ ! -s "$STATE/inflight_ids" ]]
unset TEST_D1_ACTIVE_JSON

printf 'watcher cancellation/requeue regression checks passed; launcher recovery and terminal cleanup checks passed\n'
