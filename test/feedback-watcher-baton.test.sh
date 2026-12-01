#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d /tmp/feedback-watcher-baton.XXXXXX)"
SENTINEL=""
cleanup(){ [[ -z "$SENTINEL" ]] || kill "$SENTINEL" 2>/dev/null || true; rm -rf "$TMP"; }
trap cleanup EXIT
HOME="$TMP/home"; export HOME
REPO="$TMP/repo"; STATE="$HOME/hooks/state/test-feedback"
mkdir -p "$REPO/scripts" "$REPO/node_modules/.bin" "$REPO/client/src" "$REPO/worker/src" "$REPO/db" "$REPO/test" "$STATE" "$HOME/hooks/scripts/lib"
git -C "$REPO" init -q
cp "$ROOT/scripts/wrangler-json.sh" "$REPO/scripts/wrangler-json.sh"
cp "$ROOT/scripts/feedback-candidate-selector.py" "$REPO/scripts/feedback-candidate-selector.py"
printf token > "$REPO/.cf-token"; printf admin > "$REPO/.admin-key"
printf '{"slug":"test","appUrl":"https://test.invalid"}\n' > "$REPO/app.config.json"
printf x > "$REPO/client/src/x.ts"; printf x > "$REPO/worker/src/x.ts"; : > "$REPO/builds.log"
printf '%s\n' "$(date +%s)" > "$STATE/last_attachment_cleanup"
cat > "$TMP/runtime.sh" <<'SH'
log(){ printf 'log:%s\n' "$1"; }
silent(){ printf 'silent:%s\n' "$1"; }
wake(){ printf 'wake:%s|%s\n' "$1" "$2"; }
SH
cat > "$HOME/hooks/scripts/lib/icb-watcher.py" <<'PY'
import json,os
rows=json.loads(os.environ['WATCHER_ROWS'])[0].get('results',[])
status={'open_rows':rows,'working':bool(rows),'stalled':[],'inflight_done':False}
with open(os.environ['WATCH_STATUS'],'w') as f: json.dump(status,f)
print(json.dumps(status))
PY
cat > "$REPO/node_modules/.bin/wrangler" <<'SH'
#!/usr/bin/env bash
printf '[{"results":[]}]\n'
SH
cat > "$REPO/scripts/feedback-worktree.sh" <<'SH'
#!/usr/bin/env bash
case "$1" in
  active) exit 0 ;;
  metadata) printf '%s\n' "$TEST_METADATA" ;;
  *) exit 2 ;;
esac
SH
cat > "$REPO/scripts/feedback-status.sh" <<'SH'
#!/usr/bin/env bash
exit 0
SH
chmod +x "$REPO/node_modules/.bin/wrangler" "$REPO/scripts/"*.sh
python3 - "$ROOT/templates/feedback-watcher.template.sh" "$TMP/watcher.sh" "$REPO" <<'PY'
import sys
s=open(sys.argv[1]).read()
for a,b in {"__REPO_PATH__":sys.argv[3],"__DATABASE_NAME__":"db","__APP_NAME__":"Test","__APP_SLUG__":"test","__HOOK_ID__":"test-feedback","__FEEDBACK_TABLE__":"feedback","__NEW_APP_TABLE__":"new_app_requests","__APP_TITLE__":"Test"}.items(): s=s.replace(a,b)
open(sys.argv[2],"w").write(s)
PY
chmod +x "$TMP/watcher.sh"
mkdir -p "$TMP/bin"
cat > "$TMP/bin/curl" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$TEST_QUEUE"
SH
chmod +x "$TMP/bin/curl"
git -C "$REPO" add .
git -C "$REPO" -c user.name=test -c user.email=test@example.invalid commit -qm init
export TEST_REPO="$REPO" TEST_BASE="$(git -C "$REPO" rev-parse HEAD)" TEST_BRANCH="$(git -C "$REPO" branch --show-current)" TEST_METADATA="$TMP/ownership.json"
python3 - <<'PY'
import json,os
json.dump({"ids":[11],"main":os.environ["TEST_REPO"],"path":os.environ["TEST_REPO"],"branch":os.environ["TEST_BRANCH"],"base":os.environ["TEST_BASE"]},open(os.environ["TEST_METADATA"],"w"))
PY
export HATCH_HOOK_RUNTIME="$TMP/runtime.sh" HATCH_HOOK_DRY_RUN=0
export TEST_QUEUE='{"data":{"all":[{"id":11,"status":"seen","last_updated":1,"who":"owner"}],"fb":[],"na":[],"perm":[],"plans":[]}}'
printf '11\n' > "$STATE/inflight_ids"; printf '11\n' > "$STATE/inflight_feedback_ids"; : > "$STATE/inflight_new_app_ids"

write_baton(){
  local phase="$1" pid="$2" ticks="$3"
  PHASE="$phase" PID="$pid" TICKS="$ticks" BATON="$STATE/worker-baton.json" python3 - <<'PY'
import json,os
json.dump({'schema':1,'ids':[11],'phase':os.environ['PHASE'],'pid':int(os.environ['PID']),'pid_start_ticks':int(os.environ['TICKS']),'worker_started_at':1,'main':os.environ['TEST_REPO'],'worktree':os.environ['TEST_REPO'],'branch':os.environ['TEST_BRANCH'],'base':os.environ['TEST_BASE'],'batch_head':os.environ['TEST_BASE'],'main_head':os.environ['TEST_BASE']},open(os.environ['BATON'],'w'))
PY
}

# A dead build sentinel bypasses the 12-minute stale timer on this very poll.
write_baton building 999999 1
OUT="$(PATH="$TMP/bin:$PATH" "$TMP/watcher.sh")"
grep -q '^wake:Test feedback worker ended during building: resume exact batch 11 now|' <<< "$OUT"
grep -q '"kind":"feedback_baton_recovery"' <<< "$OUT"
grep -q '"feedback_ids":"11"' <<< "$OUT"
grep -q '"phase":"building"' <<< "$OUT"

# An explicit handoff is highest priority and uses the same immediate path only
# when baton, typed ownership, and D1 row IDs match exactly.
export TEST_QUEUE='{"data":{"all":[{"id":11,"status":"handoff","last_updated":1,"who":"owner"}],"fb":[],"na":[],"perm":[],"plans":[]}}'
printf '0\n' > "$STATE/last_baton_wake"
write_baton release_ready 999999 1
OUT="$(PATH="$TMP/bin:$PATH" "$TMP/watcher.sh")"
grep -q '^wake:Test feedback saved release_ready handoff: resume exact batch 11 now|' <<< "$OUT"
grep -q '"kind":"feedback_handoff_recovery"' <<< "$OUT"
grep -q '"feedback_ids":"11"' <<< "$OUT"
grep -q '"phase":"release_ready"' <<< "$OUT"

# Exact PID + process-start tick briefly holds a genuinely live handoff.
sleep 30 & SENTINEL=$!
TICKS="$(awk '{print $22}' "/proc/$SENTINEL/stat")"
printf '0\n' > "$STATE/last_baton_wake"
write_baton release_ready "$SENTINEL" "$TICKS"
OUT="$(PATH="$TMP/bin:$PATH" "$TMP/watcher.sh")"
if grep -q '^wake:' <<< "$OUT"; then exit 1; fi
grep -q '^silent:handoff 11 waiting for current worker sentinel to exit' <<< "$OUT"
kill "$SENTINEL"; wait "$SENTINEL" 2>/dev/null || true; SENTINEL=""

# Once no baton member is active, only obsolete liveness state is removed.
export TEST_QUEUE='{"data":{"all":[],"fb":[],"na":[],"perm":[],"plans":[]}}'
: > "$STATE/inflight_ids"; : > "$STATE/inflight_feedback_ids"
printf '0\n' > "$STATE/last_baton_wake"
write_baton building 999999 1
OUT="$(PATH="$TMP/bin:$PATH" "$TMP/watcher.sh")"
[[ ! -e "$STATE/worker-baton.json" ]]
if grep -q '^wake:' <<< "$OUT"; then exit 1; fi
grep -q '^silent:no new feedback' <<< "$OUT"

printf 'feedback watcher baton checks passed\n'
