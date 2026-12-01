#!/usr/bin/env bash
# Per-batch git isolation for feedback builders.
#
# begin <id[,id...]>    Create (or return) the chosen batch's worktree.
# path <id[,id...]>     Print its path.
# check <id[,id...]>    Exit 0 only while every row is active and main is unchanged.
# retain <owned-ids> <remaining-ids>  Drop parked members while keeping the worktree.
# metadata <id[,id...]> Print the durable ownership metadata path.
# land <id[,id...]>     After one successful deploy, fast-forward main and record that commit.
# finalize <id[,id...]> Remove ownership after the landed rows reach History.
# abandon <id[,id...]>  Remove the whole owned batch containing any supplied id.
# active                 Print each id with recorded isolated work, one per line.
#
# No command here stashes, resets, cleans, or removes the main worktree.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
CALLER_REPO="$(cd "$SCRIPT_DIR/.." && pwd)"
COMMON_DIR="$(cd "$CALLER_REPO" && git rev-parse --path-format=absolute --git-common-dir)"
STATE_ROOT="$COMMON_DIR/feedback-worktrees"
mkdir -p "$STATE_ROOT"
CANCELED_SUMMARY="__feedback_canceled__"

usage() {
  printf 'usage: %s <begin|path|metadata|check|retain|land|finalize|abandon|active> [feedback-id[,id...]] [remaining-id[,id...]]\n' "${0##*/}" >&2
  exit 2
}

normalize_ids() {
  [[ "${1:-}" =~ ^[1-9][0-9]*(,[1-9][0-9]*)*$ ]] || return 1
  IDS_RAW="$1" python3 - <<'PY'
import os
ids=sorted({int(raw) for raw in os.environ["IDS_RAW"].split(",")})
print(",".join(map(str,ids)))
PY
}
state_for() {
  python3 - "$STATE_ROOT" "$1" "${2:-exact}" <<'PY'
import glob,json,os,sys
root,query,mode=sys.argv[1:]
wanted=[int(x) for x in query.split(",")]
hits=[]
for p in glob.glob(os.path.join(root,"batch-*.json")) + glob.glob(os.path.join(root,"request-*.json")):
    try:
        d=json.load(open(p,encoding="utf-8"))
        ids=d.get("ids") or [d["id"]]
        if (mode=="member" and any(x in ids for x in wanted)) or (mode=="exact" and ids==wanted): hits.append(p)
    except Exception: pass
if len(hits)>1:
    raise SystemExit("ambiguous feedback ownership: "+", ".join(hits))
if hits: print(hits[0])
PY
}
read_field() {
  python3 - "$1" "$2" <<'PY'
import json,sys
with open(sys.argv[1],encoding="utf-8") as f: value=json.load(f).get(sys.argv[2],"")
print(value)
PY
}
read_ids() {
  python3 - "$1" <<'PY'
import json,sys
d=json.load(open(sys.argv[1],encoding="utf-8"))
print(",".join(map(str,d.get("ids") or [d["id"]])))
PY
}
main_repo() {
  git -C "$CALLER_REPO" worktree list --porcelain | awk '/^worktree / { print substr($0,10); exit }'
}

cmd="${1:-}"; shift || true
if [[ "$cmd" == "active" ]]; then
  python3 - "$STATE_ROOT" <<'PY'
import glob,json,os,sys
ids=set()
for p in glob.glob(os.path.join(sys.argv[1],"batch-*.json")) + glob.glob(os.path.join(sys.argv[1],"request-*.json")):
    try:
        d=json.load(open(p,encoding="utf-8"))
        ids.update(d.get("ids") or [d["id"]])
    except Exception: pass
for rid in sorted(ids): print(int(rid))
PY
  exit 0
fi

IDS="$(normalize_ids "${1:-}")" || usage
STATE="$(state_for "$IDS" exact)"

case "$cmd" in
  begin)
    if [[ -n "$STATE" ]]; then
      path="$(read_field "$STATE" path)"
      [[ -d "$path" ]] || { printf 'recorded batch worktree is missing: %s\n' "$path" >&2; exit 1; }
      printf '%s\n' "$path"
      exit 0
    fi
    OVERLAP_STATE="$(state_for "$IDS" member)"
    [[ -z "$OVERLAP_STATE" ]] || { printf 'one or more ids already belong to another batch: %s\n' "$(read_ids "$OVERLAP_STATE")" >&2; exit 1; }
    LABEL="${IDS//,/-}"
    LOCK="$STATE_ROOT/batch-$LABEL.lock"
    mkdir "$LOCK" 2>/dev/null || { printf 'batch %s isolation is being created elsewhere\n' "$IDS" >&2; exit 1; }
    trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT
    MAIN="$(main_repo)"
    [[ -n "$MAIN" ]] || { printf 'cannot locate main worktree\n' >&2; exit 1; }
    SLUG="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["slug"])' "$MAIN/app.config.json")"
    TOKEN="$(date -u +%Y%m%d%H%M%S)-$$"
    BRANCH="feedback-batch-$LABEL-$TOKEN"
    BASE="$(git -C "$MAIN" rev-parse HEAD)"
    WT_ROOT="$(dirname "$MAIN")/.feedback-worktrees/$SLUG"
    PATH_OUT="$WT_ROOT/batch-$LABEL-$TOKEN"
    STATE="$STATE_ROOT/batch-$LABEL.json"
    mkdir -p "$WT_ROOT"
    git -C "$MAIN" worktree add -b "$BRANCH" "$PATH_OUT" "$BASE" >/dev/null
    if [[ -f "$MAIN/.cf-token" ]]; then ln -s "$MAIN/.cf-token" "$PATH_OUT/.cf-token"; fi
    python3 - "$STATE" "$IDS" "$MAIN" "$PATH_OUT" "$BRANCH" "$BASE" <<'PY'
import json,os,sys,time
p,ids,main,path,branch,base=sys.argv[1:]
tmp=p+".tmp"
with open(tmp,"w",encoding="utf-8") as f:
    json.dump({"ids":[int(x) for x in ids.split(",")],"main":main,"path":path,"branch":branch,"base":base,"created_at":int(time.time())},f)
os.replace(tmp,p)
PY
    printf '%s\n' "$PATH_OUT"
    ;;
  path)
    [[ -n "$STATE" ]] || exit 1
    read_field "$STATE" path
    ;;
  metadata)
    [[ -n "$STATE" ]] || exit 1
    printf '%s\n' "$STATE"
    ;;
  check)
    [[ -n "$STATE" ]] || { printf 'batch %s has no isolated work\n' "$IDS" >&2; exit 10; }
    MAIN="$(read_field "$STATE" main)"
    BASE="$(read_field "$STATE" base)"
    WT="$(read_field "$STATE" path)"
    CURRENT_MAIN="$(git -C "$MAIN" rev-parse HEAD)"
    [[ "$CURRENT_MAIN" == "$BASE" ]] || {
      printf 'main advanced since batch %s began; refusing and preserving both histories\n' "$IDS" >&2
      exit 1
    }
    REQ_DIRTY="$({ git -C "$WT" diff --name-only; git -C "$WT" diff --cached --name-only; git -C "$WT" ls-files --others --exclude-standard; } | sed '/^$/d' | sort -u)"
    [[ -z "$REQ_DIRTY" ]] || {
      printf 'batch %s worktree has uncommitted paths; commit before final deploy:\n%s\n' "$IDS" "$REQ_DIRTY" >&2
      exit 1
    }
    OVERLAP="$({ git -C "$WT" diff --name-only "$BASE..HEAD"; } | sed '/^$/d' | sort -u | comm -12 - <({ git -C "$MAIN" diff --name-only; git -C "$MAIN" diff --cached --name-only; git -C "$MAIN" ls-files --others --exclude-standard; } | sed '/^$/d' | sort -u))"
    [[ -z "$OVERLAP" ]] || {
      printf 'batch %s overlaps dirty main paths; refusing and preserving both histories:\n%s\n' "$IDS" "$OVERLAP" >&2
      exit 1
    }
    APP_URL="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("appUrl",""))' "$MAIN/app.config.json")"
    ADMIN_KEY="${ADMIN_KEY:-$(cat "$MAIN/.admin-key" 2>/dev/null || true)}"
    APP_KEY="${APP_KEY:-$ADMIN_KEY}"
    while IFS= read -r ID; do
      PAYLOAD="$(printf '{"action":"feedbackRequestState","args":{"id":%s}}' "$ID")"
      RESP="$(curl -sS --max-time 15 -X POST "$APP_URL/actions" -H 'content-type: application/json' -H "x-app-key: $APP_KEY" -H "x-admin-key: $ADMIN_KEY" -d "$PAYLOAD" 2>/dev/null || true)"
      STATE_NAME="$(RESP="$RESP" MARKER="$CANCELED_SUMMARY" python3 - <<'PY'
import json,os
try:
    d=json.loads(os.environ["RESP"])["data"]
    if not d.get("exists") or d.get("summary")==os.environ["MARKER"]: print("canceled")
    elif d.get("status") in ("seen","handoff"): print("active")
    else: print("closed")
except Exception: print("unknown")
PY
)"
      case "$STATE_NAME" in
        active) ;;
        canceled|closed) printf 'request %s is %s; stop the whole batch\n' "$ID" "$STATE_NAME" >&2; exit 10 ;;
        *) printf 'could not verify request %s state; preserving isolated work\n' "$ID" >&2; exit 1 ;;
      esac
    done < <(tr ',' '\n' <<< "$IDS")
    ;;
  retain)
    [[ -n "$STATE" ]] || { printf 'batch %s has no isolated work\n' "$IDS" >&2; exit 1; }
    KEEP_IDS="$(normalize_ids "${2:-}")" || usage
    python3 - "$STATE" "$KEEP_IDS" <<'PY'
import json,os,sys
path,raw=sys.argv[1:]
keep=[int(x) for x in raw.split(",")]
with open(path,encoding="utf-8") as f: data=json.load(f)
owned=data.get("ids") or [data["id"]]
if not set(keep).issubset(set(owned)):
    raise SystemExit("remaining ids must be a non-empty subset of the owned batch")
data["ids"]=keep
data.pop("id",None)
tmp=path+".tmp"
with open(tmp,"w",encoding="utf-8") as f: json.dump(data,f)
os.replace(tmp,path)
PY
    ;;
  land)
    [[ -n "$STATE" ]] || { printf 'batch %s has no isolated work\n' "$IDS" >&2; exit 1; }
    MAIN="$(read_field "$STATE" main)"
    WT="$(read_field "$STATE" path)"
    BRANCH="$(read_field "$STATE" branch)"
    BASE="$(read_field "$STATE" base)"
    LANDED_COMMIT="$(read_field "$STATE" landed_commit)"
    if [[ -n "$LANDED_COMMIT" ]]; then
      [[ "$(git -C "$MAIN" rev-parse HEAD)" == "$LANDED_COMMIT" ]] || {
        printf 'main no longer matches landed batch %s; preserving ownership\n' "$IDS" >&2
        exit 1
      }
    else
      TARGET_COMMIT="$(git -C "$WT" rev-parse HEAD)"
      [[ "$TARGET_COMMIT" != "$BASE" ]] || { printf 'batch %s has no commit to land\n' "$IDS" >&2; exit 1; }
      if git -C "$WT" diff --name-only "$BASE..HEAD" | grep -qx 'builds.log'; then
        printf 'batch branch must not own shared builds.log; log from main instead\n' >&2
        exit 1
      fi
      CURRENT_MAIN="$(git -C "$MAIN" rev-parse HEAD)"
      if [[ "$CURRENT_MAIN" == "$BASE" ]]; then
        "$0" check "$IDS"
        git -C "$MAIN" merge --ff-only "$TARGET_COMMIT"
      elif [[ "$CURRENT_MAIN" != "$TARGET_COMMIT" ]]; then
        printf 'main diverged while batch %s was landing; preserving ownership\n' "$IDS" >&2
        exit 1
      fi
      python3 - "$STATE" "$TARGET_COMMIT" <<'PY2'
import json,os,sys,time
p,target=sys.argv[1:]; d=json.load(open(p,encoding="utf-8"))
d["landed_commit"]=target; d["landed_at"]=int(time.time())
tmp=p+".tmp"
with open(tmp,"w",encoding="utf-8") as f: json.dump(d,f); f.flush(); os.fsync(f.fileno())
os.replace(tmp,p); fd=os.open(os.path.dirname(p) or ".",os.O_DIRECTORY); os.fsync(fd); os.close(fd)
PY2
      LANDED_COMMIT="$TARGET_COMMIT"
    fi
    [[ ! -d "$WT" ]] || git -C "$MAIN" worktree remove --force "$WT"
    if git -C "$MAIN" show-ref --verify --quiet "refs/heads/$BRANCH"; then git -C "$MAIN" branch -d "$BRANCH" >/dev/null; fi
    ;;
  finalize)
    [[ -n "$STATE" ]] || exit 0
    LANDED_COMMIT="$(read_field "$STATE" landed_commit)"
    [[ -n "$LANDED_COMMIT" && "$(git -C "$(read_field "$STATE" main)" rev-parse HEAD)" == "$LANDED_COMMIT" ]] || {
      printf 'batch %s is not landed on main\n' "$IDS" >&2
      exit 1
    }
    rm -f "$STATE"
    ;;
  abandon)
    STATE="$(state_for "$IDS" member)"
    [[ -n "$STATE" ]] || exit 0
    MAIN="$(read_field "$STATE" main)"
    WT="$(read_field "$STATE" path)"
    BRANCH="$(read_field "$STATE" branch)"
    if [[ -d "$WT" ]]; then git -C "$MAIN" worktree remove --force "$WT"; fi
    if git -C "$MAIN" show-ref --verify --quiet "refs/heads/$BRANCH"; then git -C "$MAIN" branch -D "$BRANCH" >/dev/null; fi
    rm -f "$STATE"
    ;;
  *) usage ;;
esac
