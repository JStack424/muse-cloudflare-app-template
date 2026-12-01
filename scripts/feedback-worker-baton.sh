#!/usr/bin/env bash
# Process-tied worker liveness + exact-batch handoff state.
#
# serve <ids>             Long-running sentinel. Start as a tracked background
#                         exec at worker startup; it dies with the worker.
# phase <ids> <phase>     Record the current short phase.
# budget <ids>            Exit 75 when too little worker lifetime remains.
# checkpoint <ids>        Record a committed exact-batch resume handoff.
# prepare-release <ids>   Mark releasing, or record release_ready and exit 75.
# complete <ids>          Clear the baton and stop its exact sentinel.
# status                  Print state plus an authoritative `alive` boolean.
#
# This is not a request lock or database lease. It only records worker
# liveness and a verified git checkpoint so the watcher can resume promptly.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$SCRIPT_DIR/.." && pwd)"
SLUG="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["slug"])' "$REPO/app.config.json")"
HOOK_ID="${FEEDBACK_HOOK_ID:-${SLUG}-feedback}"
STATE_DIR="${FEEDBACK_BATON_STATE_DIR:-$HOME/hooks/state/$HOOK_ID}"
BATON_FILE="$STATE_DIR/worker-baton.json"
LOCK_FILE="$STATE_DIR/worker-baton.lock"
MAX_SECS="${FEEDBACK_WORKER_MAX_SECS:-540}"
RESERVE_SECS="${FEEDBACK_RELEASE_RESERVE_SECS:-240}"
WORKTREE_CMD="${FEEDBACK_WORKTREE_CMD:-$REPO/scripts/feedback-worktree.sh}"
STATUS_CMD="${FEEDBACK_STATUS_CMD:-$REPO/scripts/feedback-status.sh}"

mkdir -p "$STATE_DIR"
[[ "$MAX_SECS" =~ ^[1-9][0-9]*$ && "$RESERVE_SECS" =~ ^[1-9][0-9]*$ && "$MAX_SECS" -gt "$RESERVE_SECS" ]] || {
  printf 'invalid worker lifetime/reserve configuration\n' >&2
  exit 2
}

normalize_ids() {
  [[ "${1:-}" =~ ^[1-9][0-9]*(,[1-9][0-9]*)*$ ]] || return 1
  IDS_RAW="$1" python3 - <<'PY'
import os
print(",".join(map(str, sorted({int(x) for x in os.environ["IDS_RAW"].split(",")}))))
PY
}
proc_start_ticks() {
  [[ -r "/proc/$1/stat" ]] || return 1
  awk '{print $22}' "/proc/$1/stat"
}
state_value() {
  python3 - "$BATON_FILE" "$1" <<'PY'
import json,sys
try: print(json.load(open(sys.argv[1],encoding="utf-8")).get(sys.argv[2],""))
except Exception: print("")
PY
}
state_alive() {
  local pid ticks current
  pid="$(state_value pid)"; ticks="$(state_value pid_start_ticks)"
  [[ "$pid" =~ ^[1-9][0-9]*$ && "$ticks" =~ ^[1-9][0-9]*$ ]] || return 1
  current="$(proc_start_ticks "$pid" 2>/dev/null || true)"
  [[ -n "$current" && "$current" == "$ticks" ]]
}
validate_exact_ids() {
  local ids="$1" recorded
  [[ -f "$BATON_FILE" ]] || { printf 'worker baton is missing\n' >&2; return 76; }
  recorded="$(python3 - "$BATON_FILE" <<'PY'
import json,sys
try: print(",".join(map(str,json.load(open(sys.argv[1],encoding="utf-8"))["ids"])))
except Exception: print("")
PY
)"
  [[ "$recorded" == "$ids" ]] || { printf 'worker baton owns %s, not %s\n' "$recorded" "$ids" >&2; return 76; }
}
atomic_update() {
  local mode="$1" ids="${2:-}" phase="${3:-}" summaries="${4:-}"
  MODE="$mode" IDS="$ids" PHASE="$phase" SUMMARIES="$summaries" BATON="$BATON_FILE" \
    python3 - <<'PY'
import json,os,time
p=os.environ["BATON"]
try: d=json.load(open(p,encoding="utf-8"))
except Exception: d={}
ids=[int(x) for x in os.environ.get("IDS","").split(",") if x]
if ids and d.get("ids") != ids:
    raise SystemExit("baton ids changed")
mode=os.environ["MODE"]
if mode=="phase":
    d["phase"]=os.environ["PHASE"]
    d["updated_at"]=int(time.time())
elif mode=="checkpoint":
    d.update(json.loads(os.environ["PHASE"]))
    d["phase"]="resume_ready"
    d["updated_at"]=int(time.time())
elif mode=="release_ready":
    d.update(json.loads(os.environ["PHASE"]))
    d["summaries"]=json.loads(os.environ["SUMMARIES"])
    d["phase"]="release_ready"
    d["updated_at"]=int(time.time())
elif mode=="releasing":
    d["phase"]="releasing"
    d["updated_at"]=int(time.time())
else: raise SystemExit("unknown update")
tmp=p+".tmp"
with open(tmp,"w",encoding="utf-8") as f:
    json.dump(d,f,separators=(",",":")); f.flush(); os.fsync(f.fileno())
os.replace(tmp,p)
fd=os.open(os.path.dirname(p) or ".",os.O_DIRECTORY); os.fsync(fd); os.close(fd)
PY
}
checkpoint_json() {
  local ids="$1" metadata main worktree branch base batch_head main_head
  metadata="$("$WORKTREE_CMD" metadata "$ids")" || { printf 'batch %s has no ownership metadata\n' "$ids" >&2; return 10; }
  read -r main worktree branch base < <(python3 - "$metadata" <<'PY'
import json,sys
x=json.load(open(sys.argv[1],encoding="utf-8"))
print(x.get("main",""),x.get("path",""),x.get("branch",""),x.get("base",""))
PY
)
  [[ -d "$main" && -d "$worktree" && -n "$branch" && -n "$base" ]] || { printf 'batch metadata is incomplete\n' >&2; return 10; }
  [[ -z "$(git -C "$worktree" status --porcelain)" ]] || { printf 'worktree must be committed before handoff\n' >&2; return 1; }
  batch_head="$(git -C "$worktree" rev-parse HEAD)"
  main_head="$(git -C "$main" rev-parse HEAD)"
  [[ "$main_head" == "$base" || "$main_head" == "$(python3 - "$metadata" <<'PY'
import json,sys
print(json.load(open(sys.argv[1],encoding="utf-8")).get("landed_commit",""))
PY
)" ]] || { printf 'main changed since batch began\n' >&2; return 1; }
  MAIN="$main" WORKTREE="$worktree" BRANCH="$branch" BASE="$base" BATCH_HEAD="$batch_head" MAIN_HEAD="$main_head" \
    python3 -c 'import json,os; print(json.dumps({"main":os.environ["MAIN"],"worktree":os.environ["WORKTREE"],"branch":os.environ["BRANCH"],"base":os.environ["BASE"],"batch_head":os.environ["BATCH_HEAD"],"main_head":os.environ["MAIN_HEAD"]},separators=(",",":")))'
}

mark_handoff() {
  local ids="$1"
  # The verified baton is already durable before this exact compare-and-swap.
  # If D1 is unavailable or ownership changed, preserve the baton unchanged:
  # the dead-sentinel fallback can still recover a row left in Working.
  if ! FEEDBACK_EXPECT_STATUS=seen FEEDBACK_REQUIRE_CHANGED=1 \
      "$STATUS_CMD" "$ids" handoff >/dev/null; then
    printf 'handoff status compare-and-swap failed for batch %s; baton preserved for dead-sentinel recovery\n' "$ids" >&2
    return 0
  fi
}

cmd="${1:-}"; shift || true
case "$cmd" in
  serve)
    IDS="$(normalize_ids "${1:-}")" || { printf 'serve requires feedback ids\n' >&2; exit 2; }
    exec 9>"$LOCK_FILE"; flock 9
    if [[ -f "$BATON_FILE" ]] && state_alive; then
      printf 'another worker sentinel is already alive\n' >&2
      exit 73
    fi
    PID="$$"; TICKS="$(proc_start_ticks "$$")"; NOW="${FEEDBACK_WORKER_STARTED_AT:-$(date +%s)}"
    [[ "$NOW" =~ ^[1-9][0-9]*$ ]] || { printf 'invalid FEEDBACK_WORKER_STARTED_AT\n' >&2; exit 2; }
    PID="$PID" TICKS="$TICKS" NOW="$NOW" IDS="$IDS" BATON="$BATON_FILE" RUN_ID="${FEEDBACK_WORKER_RUN_ID:-worker-$NOW-$$}" python3 - <<'PY'
import json,os,time
p=os.environ["BATON"]
try: old=json.load(open(p,encoding="utf-8"))
except Exception: old={}
ids=[int(x) for x in os.environ["IDS"].split(",")]
if old and old.get("ids") not in (None,ids): raise SystemExit("existing baton owns another batch")
keep={k:old[k] for k in ("main","worktree","branch","base","batch_head","main_head","summaries") if k in old}
d={"schema":1,"ids":ids,"run_id":os.environ["RUN_ID"],"pid":int(os.environ["PID"]),"pid_start_ticks":int(os.environ["TICKS"]),"worker_started_at":int(os.environ["NOW"]),"updated_at":int(time.time()),"phase":"resuming" if old.get("phase") in ("resume_ready","release_ready","releasing") else "building",**keep}
tmp=p+".tmp"
with open(tmp,"w",encoding="utf-8") as f:
    json.dump(d,f,separators=(",",":")); f.flush(); os.fsync(f.fileno())
os.replace(tmp,p)
PY
    flock -u 9
    stop_sentinel(){ local children; children="$(jobs -pr)"; [[ -z "$children" ]] || kill $children 2>/dev/null || true; exit 0; }
    trap stop_sentinel TERM INT HUP
    while :; do sleep 30 & wait $!; done
    ;;
  phase)
    IDS="$(normalize_ids "${1:-}")" || exit 2; PHASE="${2:-}"
    [[ "$PHASE" =~ ^(building|testing|releasing|resuming)$ ]] || { printf 'invalid baton phase\n' >&2; exit 2; }
    exec 9>"$LOCK_FILE"; flock 9; validate_exact_ids "$IDS"; atomic_update phase "$IDS" "$PHASE"
    ;;
  budget)
    IDS="$(normalize_ids "${1:-}")" || exit 2
    exec 9>"$LOCK_FILE"; flock 9; validate_exact_ids "$IDS"
    START="$(state_value worker_started_at)"; NOW="$(date +%s)"
    [[ "$START" =~ ^[1-9][0-9]*$ ]] || exit 76
    if (( NOW - START >= MAX_SECS - RESERVE_SECS )); then
      printf 'worker release budget exhausted (%ss elapsed; %ss reserved)\n' "$((NOW-START))" "$RESERVE_SECS" >&2
      exit 75
    fi
    ;;
  checkpoint)
    IDS="$(normalize_ids "${1:-}")" || exit 2
    exec 9>"$LOCK_FILE"; flock 9; validate_exact_ids "$IDS"
    CHECKPOINT="$(checkpoint_json "$IDS")"; atomic_update checkpoint "$IDS" "$CHECKPOINT"; mark_handoff "$IDS"
    ;;
  prepare-release)
    IDS="$(normalize_ids "${1:-}")" || exit 2
    SUMMARIES="${FEEDBACK_SUMMARIES_JSON:-}"
    [[ -n "$SUMMARIES" ]] || { printf 'FEEDBACK_SUMMARIES_JSON is required\n' >&2; exit 2; }
    IDS="$IDS" SUMMARIES="$SUMMARIES" python3 - <<'PY' >/dev/null
import json,os
ids={str(int(x)) for x in os.environ["IDS"].split(",")}; x=json.loads(os.environ["SUMMARIES"])
assert isinstance(x,dict) and set(x)==ids and all(isinstance(v,str) and 0<len(v.strip())<=120 for v in x.values())
PY
    exec 9>"$LOCK_FILE"; flock 9; validate_exact_ids "$IDS"
    START="$(state_value worker_started_at)"; NOW="$(date +%s)"
    [[ "$START" =~ ^[1-9][0-9]*$ ]] || exit 76
    if (( NOW - START >= MAX_SECS - RESERVE_SECS )); then
      CHECKPOINT="$(checkpoint_json "$IDS")"
      atomic_update release_ready "$IDS" "$CHECKPOINT" "$SUMMARIES"
      mark_handoff "$IDS"
      printf 'release handoff recorded for batch %s\n' "$IDS" >&2
      exit 75
    fi
    atomic_update releasing "$IDS"
    ;;
  complete)
    IDS="$(normalize_ids "${1:-}")" || exit 2
    exec 9>"$LOCK_FILE"; flock 9
    [[ -f "$BATON_FILE" ]] || exit 0
    validate_exact_ids "$IDS"
    PID="$(state_value pid)"; TICKS="$(state_value pid_start_ticks)"
    rm -f "$BATON_FILE"
    if [[ "$PID" =~ ^[1-9][0-9]*$ && "$(proc_start_ticks "$PID" 2>/dev/null || true)" == "$TICKS" && "$PID" != "$$" ]]; then
      kill -TERM "$PID" 2>/dev/null || true
    fi
    ;;
  status)
    if [[ ! -f "$BATON_FILE" ]]; then printf '{"exists":false,"alive":false}\n'; exit 0; fi
    ALIVE=false; state_alive && ALIVE=true
    ALIVE="$ALIVE" BATON="$BATON_FILE" python3 - <<'PY'
import json,os
try: d=json.load(open(os.environ["BATON"],encoding="utf-8"))
except Exception: d={"invalid":True}
d["exists"]=True; d["alive"]=os.environ["ALIVE"]=="true"
print(json.dumps(d,separators=(",",":")))
PY
    ;;
  *)
    printf 'usage: %s <serve|phase|budget|checkpoint|prepare-release|complete|status> ...\n' "${0##*/}" >&2
    exit 2
    ;;
esac
