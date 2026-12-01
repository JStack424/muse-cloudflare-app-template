#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRIPT="$ROOT/scripts/feedback-worker-baton.sh"
TMP="$(mktemp -d /tmp/feedback-worker-baton.XXXXXX)"
SENTINEL=""
cleanup(){ [[ -z "$SENTINEL" ]] || kill "$SENTINEL" 2>/dev/null || true; rm -rf "$TMP"; }
trap cleanup EXIT
mkdir -p "$TMP/repo/scripts" "$TMP/state"
cd "$TMP/repo"
git init -q
git config user.email test@example.com
git config user.name Test
printf '{"slug":"test"}\n' > app.config.json
printf base > file.txt
git add . && git commit -qm base
BASE="$(git rev-parse HEAD)"
printf change >> file.txt
git add . && git commit -qm batch
HEAD="$(git rev-parse HEAD)"
cat > "$TMP/ownership.json" <<JSON
{"ids":[11,12],"main":"$TMP/repo","path":"$TMP/repo","branch":"feedback-batch-11-12-test","base":"$HEAD","created_at":1}
JSON
cat > "$TMP/worktree" <<'SH'
#!/usr/bin/env bash
[[ "$1" == metadata && "$2" == 11,12 ]] || exit 2
printf '%s\n' "$TEST_OWNERSHIP"
SH
chmod +x "$TMP/worktree"
cat > "$TMP/feedback-status" <<'SH'
#!/usr/bin/env bash
printf '%s|%s|%s|%s\n' "${FEEDBACK_EXPECT_STATUS:-}" "${FEEDBACK_REQUIRE_CHANGED:-}" "$1" "$2" >> "$TEST_STATUS_LOG"
exit "${TEST_STATUS_RC:-0}"
SH
chmod +x "$TMP/feedback-status"
: > "$TMP/status.log"
COMMON=(env FEEDBACK_BATON_STATE_DIR="$TMP/state" FEEDBACK_WORKTREE_CMD="$TMP/worktree" FEEDBACK_STATUS_CMD="$TMP/feedback-status" TEST_STATUS_LOG="$TMP/status.log" TEST_OWNERSHIP="$TMP/ownership.json" FEEDBACK_WORKER_MAX_SECS=540 FEEDBACK_RELEASE_RESERVE_SECS=240)

# A tracked sentinel publishes exact PID/start-tick liveness.
"${COMMON[@]}" "$SCRIPT" serve 11,12 &
SENTINEL=$!
for _ in $(seq 1 50); do [[ -s "$TMP/state/worker-baton.json" ]] && break; sleep .02; done
STATUS="$("${COMMON[@]}" "$SCRIPT" status)"
STATUS="$STATUS" SENTINEL="$SENTINEL" python3 - <<'PY'
import json,os
x=json.loads(os.environ['STATUS'])
assert x['alive'] is True and x['pid']==int(os.environ['SENTINEL'])
assert x['ids']==[11,12] and x['phase']=='building'
PY
"${COMMON[@]}" "$SCRIPT" phase 11,12 testing
[[ "$(python3 -c 'import json;print(json.load(open("'$TMP/state/worker-baton.json'"))["phase"])')" == testing ]]

# Committed checkpoints carry exact git identity and survive sentinel death.
"${COMMON[@]}" "$SCRIPT" checkpoint 11,12
python3 - "$TMP/state/worker-baton.json" "$HEAD" <<'PY'
import json,sys
x=json.load(open(sys.argv[1])); assert x['phase']=='resume_ready'
assert x['batch_head']==sys.argv[2] and x['main_head']==sys.argv[2]
assert x['ids']==[11,12] and x['worktree']==x['main']
PY
grep -qx 'seen|1|11,12|handoff' "$TMP/status.log"
kill "$SENTINEL"; wait "$SENTINEL" 2>/dev/null || true; SENTINEL=""
STATUS="$("${COMMON[@]}" "$SCRIPT" status)"
STATUS="$STATUS" python3 -c 'import json,os; x=json.loads(os.environ["STATUS"]); assert x["exists"] and not x["alive"] and x["phase"]=="resume_ready"'

# A fresh worker resumes the same baton; it cannot replace a live sentinel.
"${COMMON[@]}" "$SCRIPT" serve 11,12 &
SENTINEL=$!
for _ in $(seq 1 50); do
  [[ "$(python3 -c 'import json;print(json.load(open("'$TMP/state/worker-baton.json'"))["pid"])')" == "$SENTINEL" ]] && break
  sleep .02
done
[[ "$(python3 -c 'import json;print(json.load(open("'$TMP/state/worker-baton.json'"))["phase"])')" == resuming ]]
set +e
"${COMMON[@]}" "$SCRIPT" serve 11,12 >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" -eq 73 ]]

# A fresh worker may release; completing clears and stops the sentinel.
SUMMARIES='{"11":"First shipped","12":"Second shipped"}'
"${COMMON[@]}" FEEDBACK_SUMMARIES_JSON="$SUMMARIES" "$SCRIPT" prepare-release 11,12
[[ "$(python3 -c 'import json;print(json.load(open("'$TMP/state/worker-baton.json'"))["phase"])')" == releasing ]]
"${COMMON[@]}" "$SCRIPT" complete 11,12
for _ in $(seq 1 50); do kill -0 "$SENTINEL" 2>/dev/null || break; sleep .02; done
[[ ! -e "$TMP/state/worker-baton.json" ]]
wait "$SENTINEL" 2>/dev/null || true; SENTINEL=""

# An old worker cannot start release: it saves summaries + exact checkpoint and
# returns retryable 75 without creating any durable request/database state.
OLD=$(( $(date +%s) - 400 ))
"${COMMON[@]}" FEEDBACK_WORKER_STARTED_AT="$OLD" "$SCRIPT" serve 11,12 &
SENTINEL=$!
for _ in $(seq 1 50); do [[ -s "$TMP/state/worker-baton.json" ]] && break; sleep .02; done
set +e
"${COMMON[@]}" FEEDBACK_SUMMARIES_JSON="$SUMMARIES" "$SCRIPT" prepare-release 11,12 >/dev/null 2>&1
rc=$?
set -e
[[ "$rc" -eq 75 ]]
python3 - "$TMP/state/worker-baton.json" "$HEAD" <<'PY'
import json,sys
x=json.load(open(sys.argv[1])); assert x['phase']=='release_ready'
assert x['batch_head']==sys.argv[2] and x['summaries']=={'11':'First shipped','12':'Second shipped'}
PY
[[ "$(grep -c '^seen|1|11,12|handoff$' "$TMP/status.log")" -eq 2 ]]
# A lost row CAS never destroys the verified checkpoint; dead-sentinel recovery
# still has exact metadata even if the row remained Working.
"${COMMON[@]}" TEST_STATUS_RC=10 "$SCRIPT" checkpoint 11,12
[[ "$(python3 -c 'import json;print(json.load(open("'$TMP/state/worker-baton.json'"))["phase"])')" == resume_ready ]]
[[ -s "$TMP/state/worker-baton.json" ]]
kill "$SENTINEL"; wait "$SENTINEL" 2>/dev/null || true; SENTINEL=""

printf 'feedback worker baton checks passed\n'
