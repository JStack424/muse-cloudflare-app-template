#!/usr/bin/env bash
# __APP_NAME__ planning-ahead feedback watcher.
# Terminal statuses are completed/rejected; Held uses blocked—never 'done'.
# Handoff recovery always wins. Planning may overlap one active build, but it
# uses a separate ten-minute D1 lease and never writes builder ownership.
# One durable Plan ready batch waits without age expiry. Only a free builder
# lane may atomically claim Plan ready → Working.
#
# Deterministic state duties:
#   - writes ~/hooks/state/__HOOK_ID__/status.json every poll: open rows,
#     how long each has been quiet, live-work evidence, working flag.
#   - appends row status TRANSITIONS to activity.log (planning->seen->completed etc.).
#   - wakes continuation on the next poll when a process-tied worker sentinel
#     dies or leaves an exact resume/release checkpoint.
#   - retains the conservative 12-minute quiet fallback for legacy/missing
#     baton cases; 5min cooldown between fallback wakes.
#     Check status.json any time for ground truth.
set -euo pipefail
# shellcheck source=/dev/null
source "$HATCH_HOOK_RUNTIME"

# Hook shells may start on the system's older Node. Prefer the newest nvm
# install so Wrangler always runs on its supported Node 22+ runtime.
NODE_BIN="$(find "$HOME/.nvm/versions/node" -mindepth 2 -maxdepth 2 -type d -name bin 2>/dev/null | sort -V | tail -n 1 || true)"
[[ -n "$NODE_BIN" ]] && export PATH="$NODE_BIN:$PATH"

REPO="__REPO_PATH__"
WRANGLER="$REPO/node_modules/.bin/wrangler"
if [[ -f "$REPO/scripts/wrangler-json.sh" ]]; then
  # shellcheck disable=SC1091 # app-local helper is rendered at runtime
  source "$REPO/scripts/wrangler-json.sh"
fi
if ! declare -F wrangler_json_capture >/dev/null 2>&1; then
  # Runtime compatibility for older fleet repos; durable updates install the
  # same helper before the next hook render.
  # shellcheck disable=SC1091 # shared runtime helper path is provided by Hatch
  source "$HOME/hooks/scripts/lib/wrangler-json.sh"
fi
DB="__DATABASE_NAME__"
APP_NAME="__APP_NAME__"
STATE_DIR="$HOME/hooks/state/__HOOK_ID__"
STATUS_FILE="$STATE_DIR/status.json"
ACTIVITY_LOG="$STATE_DIR/activity.log"
LAST_ROWS="$STATE_DIR/last_rows.json"
BATON_FILE="$STATE_DIR/worker-baton.json"
LAST_BATON_WAKE="$STATE_DIR/last_baton_wake"
STALE_MIN=12

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  [[ -f "$REPO/.cf-token" ]] || { silent "missing local Cloudflare token" '{}'; exit 0; }
  CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < "$REPO/.cf-token")"
fi
export CLOUDFLARE_API_TOKEN
ADMIN_KEY="${ADMIN_KEY:-}"
if [[ -z "$ADMIN_KEY" && -f "$REPO/.admin-key" ]]; then ADMIN_KEY="$(<"$REPO/.admin-key")"; fi
[[ -n "$ADMIN_KEY" ]] || { silent "admin credential unavailable — no state mutated" "{}"; exit 0; }
# Keep the current proxy environment: this sandbox may require it. Each helper
# retries once without proxies only after a network/timeout failure.

write_typed_inflight() {
  local feedback_ids="${1:-}" new_app_ids="${2:-}"
  if [[ -z "$feedback_ids$new_app_ids" ]]; then
    : > "$STATE_DIR/inflight_ids"
  else
    printf 'feedback:%s|new_app:%s\n' "$feedback_ids" "$new_app_ids" > "$STATE_DIR/inflight_ids"
  fi
}

log_watcher_err() {
  local where="$1" err="$2"
  # Fleet Health reads activity.log directly. Never touch builds.log here:
  # its mtime is reserved for genuine builder evidence and stall recovery.
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] watcher $where failed — $(echo "$err" | head -n 2 | tr '\n' ' ' | cut -c1-240)" >> "$ACTIVITY_LOG" 2>/dev/null || true
}

# Management-API fallback uses the shared capture contract: current proxy
# environment first, one proxy-cleared retry only for genuine network failure,
# bounded execution, and stdout/stderr kept separate.
d1_json() {
  local label="$1" sql="$2"
  (cd "$REPO" && wrangler_json_capture "$label" "$WRANGLER" d1 execute "$DB" --remote --json --command "$sql"
    if [[ "$WRANGLER_JSON_RC" -ne 0 ]]; then
      log_watcher_err "$label" "${WRANGLER_JSON_ERR:-$WRANGLER_JSON_OUT}"
      printf '%s' '[{"results":[],"read_error":true}]'
      exit 0
    fi
    if ! WRANGLER_JSON_OUT="$WRANGLER_JSON_OUT" python3 -c 'import json,os; json.loads(os.environ["WRANGLER_JSON_OUT"])' >/dev/null 2>&1; then
      log_watcher_err "$label" "invalid Wrangler JSON stdout${WRANGLER_JSON_ERR:+; stderr: $WRANGLER_JSON_ERR}"
      printf '%s' '[{"results":[],"read_error":true}]'
      exit 0
    fi
    printf '%s' "$WRANGLER_JSON_OUT")
}

d1_write() {
  local label="$1" sql="$2"
  (cd "$REPO" && wrangler_json_capture "$label" "$WRANGLER" d1 execute "$DB" --remote --json --command "$sql"
    if [[ "$WRANGLER_JSON_RC" -ne 0 ]]; then
      log_watcher_err "$label" "${WRANGLER_JSON_ERR:-$WRANGLER_JSON_OUT}"
      exit "$WRANGLER_JSON_RC"
    fi
    if ! WRANGLER_JSON_OUT="$WRANGLER_JSON_OUT" python3 -c 'import json,os; json.loads(os.environ["WRANGLER_JSON_OUT"])' >/dev/null 2>&1; then
      log_watcher_err "$label" "invalid Wrangler JSON stdout${WRANGLER_JSON_ERR:+; stderr: $WRANGLER_JSON_ERR}"
      exit 1
    fi
    printf '%s' "$WRANGLER_JSON_OUT")
}

# ---- single batched queue fetch (replaces 4 wrangler calls 75% savings) ---------
# Read exact local ownership before the snapshot. Only positive unique IDs are
# sent, capped to the builder/plan maximum; malformed ownership fails closed.
OWNED_IDS_RAW="$(cat "$STATE_DIR/inflight_feedback_ids" 2>/dev/null || true)"
if ! OWNED_IDS="$(OWNED_IDS_RAW="$OWNED_IDS_RAW" python3 -c 'import os,re,sys; raw=os.environ.get("OWNED_IDS_RAW","").strip(); parts=[] if not raw else [part.strip() for part in raw.split(",")]; sys.exit(1) if len(parts)>10 or any(not re.fullmatch(r"[1-9][0-9]*",part) for part in parts) else None; print(",".join(dict.fromkeys(parts)),end="")')"; then
  silent "invalid exact feedback ownership — preserving state and making no claims" '{"queue_ok": 0}'
  exit 0
fi
APP_URL=""
if [[ -f "$REPO/app.config.json" ]]; then
  APP_URL="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("appUrl",""))' "$REPO/app.config.json" 2>/dev/null || echo "")"
fi
if [[ -z "$APP_URL" ]]; then
  APP_URL="https://__APP_SLUG__.__WORKER_SUBDOMAIN__.workers.dev"
fi
QUEUE_RAW="$(curl -s --max-time 12 -H "x-app-key: $ADMIN_KEY" -H "x-admin-key: $ADMIN_KEY" "$APP_URL/__internal/queue?owned=$OWNED_IDS" 2>/dev/null || echo '')"
QUEUE_OK=0
if QUEUE_RAW="$QUEUE_RAW" python3 -c 'import json,os; d=json.loads(os.environ["QUEUE_RAW"]); x=d.get("data"); assert isinstance(x,dict) and all(k in x for k in ("all","fb","na","perm","plans"))' >/dev/null 2>&1; then QUEUE_OK=1; fi
if [[ "$QUEUE_OK" == 1 ]]; then
  OUT_ALL="$(QUEUE_RAW="$QUEUE_RAW" python3 -c '
import os, json
data=json.loads(os.environ["QUEUE_RAW"]).get("data", {})
print(json.dumps([{"results": data.get("all", [])}]))
')"
  OUT_FB="$(QUEUE_RAW="$QUEUE_RAW" python3 -c '
import os, json
data=json.loads(os.environ["QUEUE_RAW"]).get("data", {})
print(json.dumps([{"results": data.get("fb", [])}]))
')"
  OUT_NA="$(QUEUE_RAW="$QUEUE_RAW" python3 -c '
import os, json
data=json.loads(os.environ["QUEUE_RAW"]).get("data", {})
print(json.dumps([{"results": data.get("na", [])}]))
')"
  PERM_OUT="$(QUEUE_RAW="$QUEUE_RAW" python3 -c '
import os, json
data=json.loads(os.environ["QUEUE_RAW"]).get("data", {})
print(json.dumps([{"results": data.get("perm", [])}]))
')"
  PLAN_OUT="$(QUEUE_RAW="$QUEUE_RAW" python3 -c '
import os,json
data=json.loads(os.environ["QUEUE_RAW"]).get("data",{})
print(json.dumps(data.get("plans",[]),separators=(",",":")))
')"
else
  if [[ "$HATCH_HOOK_DRY_RUN" == "1" ]]; then
    silent "dry run — authenticated queue snapshot unavailable; no state mutated" '{"queue_ok": 0}'
    exit 0
  fi
  OWNED_SQL="0"
  [[ -n "$OWNED_IDS" ]] && OWNED_SQL="id IN ($OWNED_IDS)"
  OUT_ALL="$(d1_json "queue all" "SELECT id, status, last_updated, who, summary, blocked_reason, plan_id, CASE WHEN status IN ('planning','plan_ready') THEN text ELSE substr(text,1,80) END AS text FROM __FEEDBACK_TABLE__ WHERE status IN ('planning','plan_ready','seen','handoff','needs_permission') OR summary = '__feedback_canceled__' OR $OWNED_SQL ORDER BY id DESC")"
fi
if [[ "$QUEUE_OK" != 1 ]] && printf '%s' "$OUT_ALL" | grep -q '"read_error"'; then
  silent "queue read failed — preserving ownership and making no claims" '{"queue_ok": 0}'
  exit 0
fi
if [[ "$HATCH_HOOK_DRY_RUN" == "1" ]]; then
  silent "dry run — authenticated queue snapshot validated; no state mutated" '{"queue_ok": 1}'
  exit 0
fi

# Everything below this point may mutate local or remote state. Dry runs exit
# above after validating the same authenticated queue snapshot used by a live
# poll, before creating directories, reading launch markers, waking agents, or
# reconciling queue rows.
mkdir -p "$STATE_DIR"

# Bounded orphan retention. A successful full scan runs at most daily; partial
# pages continue on a five-minute cadence. Invalid R2 cursors (10023) are
# cleared and retried once from the beginning instead of poisoning every poll.
LAST_ATTACHMENT_CLEANUP="$STATE_DIR/last_attachment_cleanup"
LAST_ATTACHMENT_ATTEMPT="$STATE_DIR/last_attachment_cleanup_attempt"
ATTACHMENT_CURSOR_FILE="$STATE_DIR/attachment_cleanup_cursor"
NOW_CLEANUP="$(date +%s)"
LAST_CLEANUP="$(cat "$LAST_ATTACHMENT_CLEANUP" 2>/dev/null || echo 0)"
LAST_CLEANUP_ATTEMPT="$(cat "$LAST_ATTACHMENT_ATTEMPT" 2>/dev/null || echo 0)"
[[ "$LAST_CLEANUP" =~ ^[0-9]+$ ]] || LAST_CLEANUP=0
[[ "$LAST_CLEANUP_ATTEMPT" =~ ^[0-9]+$ ]] || LAST_CLEANUP_ATTEMPT=0

attachment_cleanup_request() {
  local cursor="$1" payload out_file err_file
  payload="$(ATTACHMENT_CURSOR="$cursor" python3 -c 'import json,os; print(json.dumps({"action":"adminCleanupFeedbackAttachments","args":{"cursor":os.environ.get("ATTACHMENT_CURSOR","")}}))')"
  out_file="$(mktemp)"; err_file="$(mktemp)"
  set +e
  curl -sS --max-time 20 -X POST "$APP_URL/actions" -H 'content-type: application/json' \
    -H "x-app-key: $ADMIN_KEY" -H "x-admin-key: $ADMIN_KEY" -d "$payload" >"$out_file" 2>"$err_file"
  CLEANUP_RC=$?
  set -e
  CLEANUP_RAW="$(cat "$out_file")"; CLEANUP_ERR="$(cat "$err_file")"
  rm -f "$out_file" "$err_file"
}

attachment_cleanup_succeeded() {
  [[ "$CLEANUP_RC" -eq 0 ]] && CLEANUP_RAW="$CLEANUP_RAW" python3 -c 'import json,os; d=json.loads(os.environ["CLEANUP_RAW"]).get("data",{}); cursor=d.get("cursor",""); truncated=d.get("truncated"); assert d.get("ok") is True; assert isinstance(cursor,str); assert truncated is False or (truncated is True and bool(cursor))' >/dev/null 2>&1
}

if (( NOW_CLEANUP - LAST_CLEANUP >= 86400 && NOW_CLEANUP - LAST_CLEANUP_ATTEMPT >= 300 )); then
  printf '%s\n' "$NOW_CLEANUP" > "$LAST_ATTACHMENT_ATTEMPT"
  ATTACHMENT_CURSOR="$(cat "$ATTACHMENT_CURSOR_FILE" 2>/dev/null || true)"
  attachment_cleanup_request "$ATTACHMENT_CURSOR"
  if ! attachment_cleanup_succeeded && [[ -n "$ATTACHMENT_CURSOR" ]] && \
      printf '%s\n%s' "$CLEANUP_RAW" "$CLEANUP_ERR" | grep -qiE '10023|invalid[^[:alnum:]]+cursor'; then
    rm -f "$ATTACHMENT_CURSOR_FILE"
    log "attachment retention cursor expired — restarting bounded scan" '{}'
    attachment_cleanup_request ""
  fi
  if attachment_cleanup_succeeded; then
    CLEANUP_CURSOR="$(CLEANUP_RAW="$CLEANUP_RAW" python3 -c 'import json,os; print(json.loads(os.environ["CLEANUP_RAW"])["data"].get("cursor",""))')"
    if [[ -n "$CLEANUP_CURSOR" ]]; then
      printf '%s' "$CLEANUP_CURSOR" > "$ATTACHMENT_CURSOR_FILE"
      log "attachment retention page completed" '{}'
    else
      rm -f "$ATTACHMENT_CURSOR_FILE"
      printf '%s\n' "$NOW_CLEANUP" > "$LAST_ATTACHMENT_CLEANUP"
      log "attachment retention daily scan completed" '{}'
    fi
  else
    log_watcher_err "attachment retention" "${CLEANUP_ERR:-$CLEANUP_RAW}"
  fi
fi

# Part 0 (deterministic launch announcements — launcher only).
LAUNCH_DIR="$HOME/hooks/state/new-app-launches"
# Render-time constant: only the launcher clone is allowed to announce launches.
# shellcheck disable=SC2050
if [[ "__APP_SLUG__" == "app-template" ]] && compgen -G "$LAUNCH_DIR/*.pending.json" > /dev/null 2>&1; then
  LAUNCH_COUNT="$(find "$LAUNCH_DIR" -maxdepth 1 -type f -name '*.pending.json' -printf '.' | wc -c | tr -d ' ')"
  LAUNCH_PAYLOAD=$(LAUNCH_DIR="$LAUNCH_DIR" python3 -c '
import json, os, glob
items = []
for p in sorted(glob.glob(os.path.join(os.environ["LAUNCH_DIR"], "*.pending.json"))):
    try:
        d = json.load(open(p))
    except Exception:
        d = {}
    items.append({"slug": d.get("slug"), "title": d.get("title"), "url": d.get("url"),
                  "launched_at_ms": d.get("launched_at_ms"), "marker": p, "kind": "new_app_launch"})
print(json.dumps({"app": "launcher", "kind": "new_app_launch", "items": items}))
')
  log "new app launch markers pending" "{\"count\": $LAUNCH_COUNT}"
  wake "new app(s) just went live — announce the link(s) now" "$LAUNCH_PAYLOAD"
  exit 0
fi

# Expand OUT_ALL only for owned feedback ids absent from the authenticated
# snapshot. Active rows and the newest 50 are already present, so the normal
# cadence does not spend an extra Wrangler call.
INFLIGHT_IDS_RAW="$(cat "$STATE_DIR/inflight_feedback_ids" 2>/dev/null || echo "")"
if [[ -n "$INFLIGHT_IDS_RAW" ]]; then
  INFLIGHT_FILTER="$(OUT_ALL="$OUT_ALL" OWNED="$INFLIGHT_IDS_RAW" python3 - <<'PY_INFLIGHT'
import json,os,re
owned={int(x) for x in re.split(r'[\s,]+',os.environ.get('OWNED','')) if x.isdigit()}
try: present={int(r['id']) for r in json.loads(os.environ['OUT_ALL'])[0].get('results',[])}
except Exception: present=set()
print(','.join(str(i) for i in sorted(owned-present)))
PY_INFLIGHT
)"
  if [[ -n "$INFLIGHT_FILTER" ]]; then
    INFLIGHT_EXTRA="$(d1_json "queue inflight" "SELECT id, status, last_updated, who, summary, blocked_reason, substr(text,1,80) AS text FROM __FEEDBACK_TABLE__ WHERE id IN ($INFLIGHT_FILTER)")"
    OUT_ALL="$(OUT_ALL="$OUT_ALL" EXTRA="$INFLIGHT_EXTRA" python3 -c '
import json, os
try:
    a=json.loads(os.environ["OUT_ALL"])[0].get("results",[])
except Exception:
    a=[]
try:
    b=json.loads(os.environ["EXTRA"])[0].get("results",[])
except Exception:
    b=[]
seen=set()
merged=[]
for r in a+b:
    rid=r.get("id")
    if rid in seen: continue
    seen.add(rid)
    merged.append(r)
print(json.dumps([{"results": merged}]))
')"
  fi
fi

# ---- scoped active-cancellation reconciliation -----------------------------
# cancelFeedback soft-deletes active rows as rejected + a private summary
# marker. That durable marker lets this watcher remove ONLY a request-owned
# worktree and reopen unrelated planning candidates. Never infer cancellation
# from an empty/failed queue read, and never mutate the main worktree.
CANCELED_MARKER="__feedback_canceled__"
# `cancellations_handled` existed in an early implementation. It is now only
# pruned for migration; successful cleanup leaves no durable ledger entry.
HANDLED_CANCELS="$STATE_DIR/cancellations_handled"
CLEANED_CANCELS="$STATE_DIR/cancellations_cleanup_complete"
CANCEL_ROWS="$(OUT_ALL="$OUT_ALL" MARKER="$CANCELED_MARKER" python3 -c '
import json, os
try: rows=json.loads(os.environ["OUT_ALL"])[0].get("results",[])
except Exception: rows=[]
for r in rows:
    if r.get("status")=="rejected" and r.get("summary")==os.environ["MARKER"]:
        reason=str(r.get("blocked_reason") or "")
        origin=reason.split(":",1)[1] if reason.startswith("__canceled_from__:") else "unknown"
        print(f"{int(r[chr(105)+chr(100)])}:{origin}")
')"
# A hard delete of a recorded feedback inflight id is also a cancellation.
# Trust absence only from the authenticated Worker snapshot (never from the
# error-masking D1 fallback). The snapshot includes every active row, not just
# the latest 50.
if [[ "$QUEUE_OK" == 1 ]]; then
  MISSING_OWNED="$(OUT_ALL="$OUT_ALL" OWNED="$(cat "$STATE_DIR/inflight_feedback_ids" 2>/dev/null || echo "")" python3 - <<'PY_MISSING'
import json, os
try: present={int(r["id"]) for r in json.loads(os.environ["OUT_ALL"])[0].get("results",[])}
except Exception: present=set()
print("\n".join(f"{i}:missing" for i in sorted({int(x) for x in os.environ.get("OWNED","").split(",") if x.isdigit()}-present)))
PY_MISSING
)"
  CANCEL_ROWS="$(printf '%s\n%s' "$CANCEL_ROWS" "$MISSING_OWNED" | sed '/^$/d' | sort -u)"
fi
if [[ -n "$CANCEL_ROWS" ]]; then
  while IFS=: read -r CANCEL_ID CANCEL_ORIGIN; do
    [[ -n "$CANCEL_ID" ]] || continue
    OWNED_FILE="$STATE_DIR/inflight_feedback_ids"

    # A prior poll may have finished scoped cleanup but failed to purge the
    # database marker (or crashed just after purging it). That local commit
    # record bypasses ownership ambiguity and retries only the idempotent purge.
    CLEANED_RECORD="$(grep "^$CANCEL_ID:" "$CLEANED_CANCELS" 2>/dev/null | tail -n 1 || true)"
    if [[ -n "$CLEANED_RECORD" ]]; then
      CLEANED_REOPEN="${CLEANED_RECORD#*:}"
      if ! d1_write "cancel tombstone purge retry" "DELETE FROM __FEEDBACK_TABLE__ WHERE id = $CANCEL_ID AND status = 'rejected' AND summary = '$CANCELED_MARKER'" >/dev/null; then
        silent "cancellation cleanup completed; tombstone purge will retry" "{\"id\": $CANCEL_ID}"
        exit 0
      fi
      OWNED_IDS="$(cat "$OWNED_FILE" 2>/dev/null || echo "")"
      REMAINING_FB="$(OWNED="$OWNED_IDS" CANCELED="$CANCEL_ID" REOPEN="$CLEANED_REOPEN" python3 -c '
import os
remove={os.environ["CANCELED"]}|{x for x in os.environ.get("REOPEN","").split(",") if x}
print(",".join(x for x in os.environ.get("OWNED","").split(",") if x and x not in remove))
')"
      printf '%s\n' "$REMAINING_FB" > "$OWNED_FILE"
      OWNED_NA="$(cat "$STATE_DIR/inflight_new_app_ids" 2>/dev/null || echo "")"
      write_typed_inflight "$REMAINING_FB" "$OWNED_NA"
      grep -vx "$CANCEL_ID" "$HANDLED_CANCELS" > "$HANDLED_CANCELS.tmp" 2>/dev/null || true
      mv "$HANDLED_CANCELS.tmp" "$HANDLED_CANCELS"
      grep -v "^$CANCEL_ID:" "$CLEANED_CANCELS" > "$CLEANED_CANCELS.tmp" 2>/dev/null || true
      mv "$CLEANED_CANCELS.tmp" "$CLEANED_CANCELS"
      log "canceled request tombstone purged after completed cleanup" "{\"id\": $CANCEL_ID}"
      continue
    fi

    OWNED_IDS="$(cat "$OWNED_FILE" 2>/dev/null || echo "")"
    HAS_OWNERSHIP=0
    if printf ',%s,' "$OWNED_IDS" | grep -q ",$CANCEL_ID,"; then HAS_OWNERSHIP=1; fi
    HAS_WORKTREE=0
    if "$REPO/scripts/feedback-worktree.sh" active 2>/dev/null | grep -qx "$CANCEL_ID"; then HAS_WORKTREE=1; fi

    PAUSE_AMBIGUOUS=0
    if [[ "$CANCEL_ORIGIN" =~ ^(planning|plan_ready)$ ]]; then
      # Planner ownership is intentionally separate from the builder lane and
      # never creates a worktree. cancelFeedback already salvaged the durable
      # plan, so an unowned planning tombstone is safe to purge below.
      :
    elif [[ "$CANCEL_ORIGIN" =~ ^(seen|handoff|needs_permission|missing)$ ]] && [[ "$HAS_WORKTREE" != 1 ]]; then
      # Working/parked/hard-deleted owned rows may have unfinished edits. An
      # authenticated missing-row snapshot proves cancellation, not ownership.
      PAUSE_AMBIGUOUS=1
    elif [[ "$CANCEL_ORIGIN" == "blocked" ]] && [[ "$HAS_OWNERSHIP" == 1 && "$HAS_WORKTREE" != 1 ]]; then
      # A blocked row still associated with a claim may own unfinished work;
      # preserve it if the exact worktree record has gone missing.
      PAUSE_AMBIGUOUS=1
    elif [[ "$CANCEL_ORIGIN" == "unknown" ]] && [[ "$HAS_WORKTREE" != 1 ]]; then
      PAUSE_AMBIGUOUS=1
    fi
    if [[ "$PAUSE_AMBIGUOUS" == 1 ]]; then
      log "active cancellation paused — ownership/isolation missing" "{\"id\": $CANCEL_ID, \"origin\": \"$CANCEL_ORIGIN\"}"
      silent "canceled request #$CANCEL_ID has no unambiguous isolation record; preserved everything" "{\"id\": $CANCEL_ID}"
      exit 0
    fi

    # One worktree owns the whole chosen batch. If any member cancels, abandon
    # that shared isolation and reopen every surviving planning/seen/handoff sibling.
    # A bounded release lock never makes cancellation permanently ineligible.
    # Never touch new-app ids.
    REOPEN_GROUPS="$(OUT_ALL="$OUT_ALL" OWNED="$OWNED_IDS" CANCELED="$CANCEL_ID" python3 -c '
import json, os
owned={int(x) for x in os.environ.get("OWNED","").split(",") if x.isdigit()}
canceled=int(os.environ["CANCELED"])
try: rows=json.loads(os.environ["OUT_ALL"])[0].get("results",[])
except Exception: rows=[]
if canceled not in owned:
    print("||")
else:
    siblings=sorted(owned-{canceled})
    planning=[str(r["id"]) for r in rows if int(r.get("id",-1)) in siblings and r.get("status")=="planning"]
    seen=[str(r["id"]) for r in rows if int(r.get("id",-1)) in siblings and r.get("status")=="seen"]
    handoff=[str(r["id"]) for r in rows if int(r.get("id",-1)) in siblings and r.get("status")=="handoff"]
    print(",".join(planning)+"|"+",".join(seen)+"|"+",".join(handoff)+"|"+",".join(map(str,siblings)))
')"
    REOPEN_BATCHING="${REOPEN_GROUPS%%|*}"
    REOPEN_REST="${REOPEN_GROUPS#*|}"
    REOPEN_SEEN="${REOPEN_REST%%|*}"
    REOPEN_REST="${REOPEN_REST#*|}"
    REOPEN_HANDOFF="${REOPEN_REST%%|*}"
    REOPEN_IDS="${REOPEN_REST#*|}"
    if [[ -n "$REOPEN_BATCHING" ]] && ! (cd "$REPO" && FEEDBACK_EXPECT_STATUS=planning FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$REOPEN_BATCHING" pending >/dev/null); then
      log_watcher_err "cancel reopen" "planning compare-and-swap lost for ids $REOPEN_BATCHING"
      silent "cancellation recorded; sibling state advanced, preserving batch cleanup for retry" "{\"id\": $CANCEL_ID}"
      exit 0
    fi
    if [[ -n "$REOPEN_SEEN" ]] && ! (cd "$REPO" && FEEDBACK_EXPECT_STATUS=seen FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$REOPEN_SEEN" pending >/dev/null); then
      log_watcher_err "cancel reopen" "seen compare-and-swap lost for ids $REOPEN_SEEN"
      silent "cancellation recorded; sibling state advanced, preserving batch cleanup for retry" "{\"id\": $CANCEL_ID}"
      exit 0
    fi
    if [[ -n "$REOPEN_HANDOFF" ]] && ! (cd "$REPO" && FEEDBACK_EXPECT_STATUS=handoff FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$REOPEN_HANDOFF" pending >/dev/null); then
      log_watcher_err "cancel reopen" "handoff compare-and-swap lost for ids $REOPEN_HANDOFF"
      silent "cancellation recorded; sibling state advanced, preserving batch cleanup for retry" "{\"id\": $CANCEL_ID}"
      exit 0
    fi

    # Only after sibling CAS succeeds is it safe to destructively abandon the
    # canceled request's exact recorded worktree. This ordering leaves every
    # isolation intact when a sibling advances between snapshot and write.
    if [[ "$HAS_WORKTREE" == 1 ]]; then
      if ! "$REPO/scripts/feedback-worktree.sh" abandon "$CANCEL_ID"; then
        log_watcher_err "cancel cleanup" "could not abandon isolated worktree for id $CANCEL_ID"
        silent "cancellation cleanup failed safely; isolated work preserved for review" "{\"id\": $CANCEL_ID}"
        exit 0
      fi
    fi

    # The tombstone is a cleanup transaction marker, not history. Delete it
    # only after request-owned isolation is gone and sibling requeue succeeded.
    # On any purge failure, keep both the marker and local ownership records so
    # a later poll retries safely; ambiguous/failure paths above never reach here.
    printf '%s:%s\n' "$CANCEL_ID" "$REOPEN_IDS" >> "$CLEANED_CANCELS"
    if ! d1_write "cancel tombstone purge" "DELETE FROM __FEEDBACK_TABLE__ WHERE id = $CANCEL_ID AND status = 'rejected' AND summary = '$CANCELED_MARKER'" >/dev/null; then
      silent "cancellation cleanup completed; tombstone purge will retry" "{\"id\": $CANCEL_ID}"
      exit 0
    fi

    REMAINING_FB="$(OWNED="$OWNED_IDS" CANCELED="$CANCEL_ID" REOPEN="$REOPEN_IDS" python3 -c '
import os
remove={os.environ["CANCELED"]}|{x for x in os.environ.get("REOPEN","").split(",") if x}
print(",".join(x for x in os.environ.get("OWNED","").split(",") if x and x not in remove))
')"
    printf '%s\n' "$REMAINING_FB" > "$OWNED_FILE"
    OWNED_NA="$(cat "$STATE_DIR/inflight_new_app_ids" 2>/dev/null || echo "")"
    write_typed_inflight "$REMAINING_FB" "$OWNED_NA"
    grep -vx "$CANCEL_ID" "$HANDLED_CANCELS" > "$HANDLED_CANCELS.tmp" 2>/dev/null || true
    mv "$HANDLED_CANCELS.tmp" "$HANDLED_CANCELS"
    grep -v "^$CANCEL_ID:" "$CLEANED_CANCELS" > "$CLEANED_CANCELS.tmp" 2>/dev/null || true
    mv "$CLEANED_CANCELS.tmp" "$CLEANED_CANCELS"
    log "canceled active request abandoned in isolation" "{\"id\": $CANCEL_ID, \"reopened_planning\": \"$REOPEN_IDS\", \"had_worktree\": $HAS_WORKTREE}"
  done <<< "$CANCEL_ROWS"
  # Snapshot/status inputs predate the scoped writes above. End this tick; the
  # next deterministic poll sees the reopened queue without stale state.
  silent "active cancellation reconciled; queue unblocked for next poll" '{}'
  exit 0
fi

# If QUEUE_RAW failed we still need OUT_FB/OUT_NA
if [[ "$QUEUE_OK" != 1 ]]; then
  OUT_FB="$(d1_json "queue feedback" "SELECT id, text, who, NULL as app_title, 'feedback' as kind, datetime(created_at/1000,'unixepoch') AS at_utc FROM __FEEDBACK_TABLE__ WHERE status IS NULL OR status = '' ORDER BY id ASC LIMIT 10")"
  OUT_NA="$(d1_json "queue new-app" "SELECT id, text, who, app_title, 'new_app' as kind, datetime(created_at/1000,'unixepoch') AS at_utc FROM __NEW_APP_TABLE__ WHERE status IS NULL OR status = '' ORDER BY id ASC LIMIT 10")"
  PLAN_OUT="$(d1_json "queue plans" "SELECT id,state,lease_expires_at,request_ids,inflight_ids,base_commit,summary,retry_count,parent_plan_id,created_at,ready_at FROM __FEEDBACK_TABLE___plans WHERE state IN ('planning','ready') ORDER BY id ASC" | python3 -c 'import json,sys; print(json.dumps(json.load(sys.stdin)[0].get("results",[])))')"
fi

# ---- deterministic work evidence (ground truth only, no self-reported builder list) ----------
RECENT_EDITS="$(find "$REPO/client/src" "$REPO/worker/src" "$REPO/db" "$REPO/test" -type f -mmin -12 2>/dev/null | head -5 | tr '\n' ' ')"
# Full command text is the evidence payload, so pgrep cannot replace this.
# shellcheck disable=SC2009
REPO_PROCS="$(ps -eo args 2>/dev/null | grep -F "$REPO" | grep -v grep | head -5 | tr '\n' '|' || true)"
GIT_DIRTY="$(cd "$REPO" && git status --porcelain -- . ':(exclude)builds.log' 2>/dev/null | head -5 | tr '\n' ' ' || true)"

JOURNAL_AGE="$(REPO_PATH="$REPO" python3 -c "import os,time;print(int(time.time()-os.path.getmtime(os.environ['REPO_PATH']+'/builds.log')))" 2>/dev/null || echo "")"
WATCHER_SUMMARY="$(WATCHER_ROWS="$OUT_ALL" WATCH_LAST="$LAST_ROWS" WATCH_STATUS="$STATUS_FILE" \
  WATCH_ACT="$ACTIVITY_LOG" WATCH_STALE_MIN="$STALE_MIN" \
  WATCH_JOURNAL_AGE="$JOURNAL_AGE" \
  WATCH_EDITS="$RECENT_EDITS" WATCH_PROCS="$REPO_PROCS" WATCH_DIRTY="$GIT_DIRTY" \
  WATCH_INFLIGHT="$(cat "$STATE_DIR/inflight_feedback_ids" 2>/dev/null || echo "")" \
  WATCH_APP="$APP_NAME" \
  python3 "$HOME/hooks/scripts/lib/icb-watcher.py")"

INFLIGHT_DONE="$(SUMMARY="$WATCHER_SUMMARY" python3 -c 'import json,os; print("1" if json.loads(os.environ["SUMMARY"]).get("inflight_done") else "0")' 2>/dev/null || echo 0)"
WORKING_FLAG="$(SUMMARY="$WATCHER_SUMMARY" python3 -c 'import json,os; d=json.loads(os.environ["SUMMARY"]); print(str(d.get("working", False)))' 2>/dev/null || echo False)"

# ---- process-tied worker baton ---------------------------------------------
# A tracked sentinel is killed by the runtime with its event-hook worker. Its
# exact PID + /proc start tick makes liveness authoritative without a durable
# database lease. A dead sentinel or clean resume/release checkpoint wakes on
# the next poll instead of waiting for the ordinary 12-minute quiet fallback.
validate_handoff_checkpoint() {
  local ids="$1" metadata values main worktree branch base batch_head main_head
  metadata="$("$REPO/scripts/feedback-worktree.sh" metadata "$ids" 2>/dev/null)" || return 1
  values="$(BATON="$BATON_FILE" OWNERSHIP="$metadata" EXPECTED_REPO="$REPO" python3 - <<'PY_VALIDATE'
import json,os
b=json.load(open(os.environ["BATON"],encoding="utf-8")); o=json.load(open(os.environ["OWNERSHIP"],encoding="utf-8"))
ids=[int(x) for x in b["ids"]]; owned=[int(x) for x in (o.get("ids") or [o.get("id")])]
assert ids==owned and ids
assert b.get("main")==os.environ["EXPECTED_REPO"]==o.get("main")
for bk,ok in (("worktree","path"),("branch","branch"),("base","base")): assert b.get(bk) and b.get(bk)==o.get(ok)
assert b.get("batch_head") and b.get("main_head") and b.get("main_head")==b.get("base")
print("|".join(str(b[k]) for k in ("main","worktree","branch","base","batch_head","main_head")))
PY_VALIDATE
)" || return 1
  IFS='|' read -r main worktree branch base batch_head main_head <<< "$values"
  [[ -d "$main" && -d "$worktree" ]] || return 1
  [[ "$(git -C "$main" rev-parse HEAD 2>/dev/null)" == "$main_head" ]] || return 1
  [[ "$(git -C "$worktree" rev-parse HEAD 2>/dev/null)" == "$batch_head" ]] || return 1
  [[ "$(git -C "$worktree" branch --show-current 2>/dev/null)" == "$branch" ]] || return 1
  [[ -z "$(git -C "$worktree" status --porcelain 2>/dev/null)" ]] || return 1
  [[ "$main_head" == "$base" ]] || return 1
}

HANDOFF_IDS="$(ROWS="$OUT_ALL" python3 -c 'import json,os; rows=json.loads(os.environ["ROWS"])[0].get("results",[]); print(",".join(str(r["id"]) for r in sorted(rows,key=lambda x:int(x["id"])) if r.get("status")=="handoff"))' 2>/dev/null || true)"
if [[ -s "$BATON_FILE" ]]; then
  BATON_STATE="$(BATON="$BATON_FILE" ROWS="$OUT_ALL" python3 - <<'PY_BATON'
import json,os
try:
    d=json.load(open(os.environ["BATON"],encoding="utf-8"))
    ids=[int(x) for x in d["ids"]]
    assert ids and all(x>0 for x in ids)
    pid=int(d["pid"]); ticks=str(int(d["pid_start_ticks"])); phase=str(d["phase"])
    assert phase in ("building","testing","releasing","resuming","resume_ready","release_ready")
    rows=json.loads(os.environ["ROWS"])[0].get("results",[])
    status_by_id={int(r["id"]):r.get("status") for r in rows}
    active={rid for rid,status in status_by_id.items() if status in ("planning","seen","handoff")}
    handoff={rid for rid,status in status_by_id.items() if status=="handoff"}
    proc_ticks=""
    try:
        with open(f"/proc/{pid}/stat",encoding="utf-8") as f: proc_ticks=f.read().split()[21]
    except Exception: pass
    out={"valid":True,"ids":ids,"ids_csv":",".join(map(str,ids)),"phase":phase,
         "handoff_phase":str(d.get("handoff_phase") or ""),
         "alive":bool(proc_ticks and proc_ticks==ticks),"active":bool(active.intersection(ids)),
         "handoff_ids_csv":",".join(map(str,sorted(handoff))),"exact_handoff":set(ids)==handoff,
         "checkpoint":{k:d.get(k) for k in ("main","worktree","branch","base","batch_head","main_head","summaries") if k in d}}
except Exception as e:
    out={"valid":False,"error":str(e)[:160]}
print(json.dumps(out,separators=(",",":")))
PY_BATON
)"
  BATON_VALID="$(BATON_STATE="$BATON_STATE" python3 -c 'import json,os; print(1 if json.loads(os.environ["BATON_STATE"]).get("valid") else 0)' 2>/dev/null || echo 0)"
  if [[ "$BATON_VALID" != 1 ]]; then
    log_watcher_err "worker baton" "invalid baton JSON; preserving it for ordinary recovery"
  else
    BATON_ACTIVE="$(BATON_STATE="$BATON_STATE" python3 -c 'import json,os; print(1 if json.loads(os.environ["BATON_STATE"])["active"] else 0)')"
    BATON_ALIVE="$(BATON_STATE="$BATON_STATE" python3 -c 'import json,os; print(1 if json.loads(os.environ["BATON_STATE"])["alive"] else 0)')"
    BATON_IDS="$(BATON_STATE="$BATON_STATE" python3 -c 'import json,os; print(json.loads(os.environ["BATON_STATE"])["ids_csv"])')"
    BATON_PHASE="$(BATON_STATE="$BATON_STATE" python3 -c 'import json,os; print(json.loads(os.environ["BATON_STATE"])["phase"])')"
    BATON_HANDOFF_PHASE="$(BATON_STATE="$BATON_STATE" python3 -c 'import json,os; print(json.loads(os.environ["BATON_STATE"]).get("handoff_phase", ""))')"
    BATON_EXACT_HANDOFF="$(BATON_STATE="$BATON_STATE" python3 -c 'import json,os; print(1 if json.loads(os.environ["BATON_STATE"]).get("exact_handoff") else 0)')"
    if [[ -n "$HANDOFF_IDS" ]]; then
      # Handoff is its own visible lane. Never fall through to Working or normal
      # pending claims: only this exact recorded batch may continue it.
      if [[ "$BATON_EXACT_HANDOFF" != 1 || ! "$BATON_PHASE" =~ ^(resume_ready|release_ready|resuming)$ ]]; then
        log_watcher_err "handoff recovery" "handoff rows $HANDOFF_IDS do not exactly match a resumable baton"
        silent "handoff $HANDOFF_IDS preserved — exact baton validation is required" "{\"handoff\": \"$HANDOFF_IDS\"}"
        exit 0
      fi
      if ! validate_handoff_checkpoint "$BATON_IDS"; then
        log_watcher_err "handoff recovery" "baton/worktree/main validation failed for exact ids $BATON_IDS"
        silent "handoff $BATON_IDS preserved — recovery identity validation failed" "{\"handoff\": \"$BATON_IDS\"}"
        exit 0
      fi
      if [[ "$BATON_ALIVE" == 1 ]]; then
        silent "handoff $BATON_IDS waiting for current worker sentinel to exit" "{\"handoff\": \"$BATON_IDS\"}"
        exit 0
      fi
      NOW_BATON="$(date +%s)"
      LAST_BATON="$(cat "$LAST_BATON_WAKE" 2>/dev/null || echo 0)"
      [[ "$LAST_BATON" =~ ^[0-9]+$ ]] || LAST_BATON=0
      if (( NOW_BATON - LAST_BATON > 60 )); then
        printf '%s\n' "$NOW_BATON" > "$LAST_BATON_WAKE"
        printf '%s\n' "$NOW_BATON" > "$STATE_DIR/last_build_wake"
        printf '%s\n' "$NOW_BATON" > "$STATE_DIR/last_evidence"
        READY_PHASE="$BATON_PHASE"; [[ "$READY_PHASE" != resuming || -z "$BATON_HANDOFF_PHASE" ]] || READY_PHASE="$BATON_HANDOFF_PHASE"
        log "exact handoff needs immediate continuation" "{\"ids\": \"$BATON_IDS\", \"phase\": \"$READY_PHASE\"}"
        wake "__APP_NAME__ feedback saved $READY_PHASE handoff: resume exact batch $BATON_IDS now" \
          "$(BATON_STATE="$BATON_STATE" APP="$APP_NAME" READY_PHASE="$READY_PHASE" python3 -c 'import json,os; d=json.loads(os.environ["BATON_STATE"]); print(json.dumps({"app":os.environ["APP"],"kind":"feedback_handoff_recovery","feedback_ids":d["ids_csv"],"phase":os.environ["READY_PHASE"],"checkpoint":d.get("checkpoint",{})},separators=(",",":")))')"
        exit 0
      fi
      silent "handoff $BATON_IDS already continued <60s ago" '{}'
      exit 0
    elif [[ "$BATON_ACTIVE" != 1 ]]; then
      # Completed/canceled rows make this liveness record obsolete. Ownership
      # cleanup remains the authority for any worktree; only the baton is pruned.
      rm -f "$BATON_FILE"
      log "cleared obsolete worker baton" "{\"ids\": \"$BATON_IDS\"}"
    elif [[ "$BATON_ALIVE" != 1 ]]; then
      # Fallback for an unfinished worker that died before it could checkpoint
      # seen -> handoff. This preserves the prior immediate dead-sentinel path.
      NOW_BATON="$(date +%s)"
      LAST_BATON="$(cat "$LAST_BATON_WAKE" 2>/dev/null || echo 0)"
      [[ "$LAST_BATON" =~ ^[0-9]+$ ]] || LAST_BATON=0
      if (( NOW_BATON - LAST_BATON > 60 )); then
        printf '%s\n' "$NOW_BATON" > "$LAST_BATON_WAKE"
        printf '%s\n' "$NOW_BATON" > "$STATE_DIR/last_build_wake"
        printf '%s\n' "$NOW_BATON" > "$STATE_DIR/last_evidence"
        log "worker baton needs immediate continuation" "{\"ids\": \"$BATON_IDS\", \"phase\": \"$BATON_PHASE\"}"
        wake "__APP_NAME__ feedback worker ended during $BATON_PHASE: resume exact batch $BATON_IDS now" \
          "$(BATON_STATE="$BATON_STATE" APP="$APP_NAME" python3 -c 'import json,os; d=json.loads(os.environ["BATON_STATE"]); print(json.dumps({"app":os.environ["APP"],"kind":"feedback_baton_recovery","feedback_ids":d["ids_csv"],"phase":d["phase"],"checkpoint":d.get("checkpoint",{})},separators=(",",":")))')"
        exit 0
      fi
      silent "worker baton for $BATON_IDS already continued <60s ago" '{}'
      exit 0
    fi
  fi
fi
if [[ -n "$HANDOFF_IDS" ]]; then
  log_watcher_err "handoff recovery" "handoff rows $HANDOFF_IDS have no valid exact recovery baton"
  silent "handoff $HANDOFF_IDS preserved — waiting for valid exact recovery metadata" "{\"handoff\": \"$HANDOFF_IDS\"}"
  exit 0
fi

# ---- needs_permission resume tick ------------------------------------------
PERM_RETRY_MIN=10
PERM_MAX_TRIES=6
PERM_NOW_S="$(date +%s)"
export PERM_NOW_S PERM_RETRY_MIN
if [[ "$QUEUE_OK" != 1 ]]; then
  PERM_OUT="$(d1_json "queue permission" "SELECT id, last_updated FROM __FEEDBACK_TABLE__ WHERE status = 'needs_permission'")"
fi
PERM_RETRY_IDS="$(PERM_IN="$PERM_OUT" python3 -c "
import json,os,sys
try: rows=json.loads(os.environ['PERM_IN'])[0]['results']
except Exception: rows=[]
now_s=int(os.environ['PERM_NOW_S']); lim=int(os.environ['PERM_RETRY_MIN'])
print(' '.join(str(r['id']) for r in rows
             if (now_s-(r.get('last_updated') or 0)//1000)//60 >= lim))" 2>/dev/null || true)"
for PERM_ID in ${PERM_RETRY_IDS}; do
  PERM_TRIES=0; [ -f "$STATE_DIR/perm_tries_${PERM_ID}" ] && PERM_TRIES=$(cat "$STATE_DIR/perm_tries_${PERM_ID}" 2>/dev/null || echo 0)
  if [ "$PERM_TRIES" -lt "$PERM_MAX_TRIES" ]; then
    if (cd "$REPO" && FEEDBACK_EXPECT_STATUS=needs_permission FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$PERM_ID" pending >/dev/null); then
      echo $((PERM_TRIES + 1)) > "$STATE_DIR/perm_tries_${PERM_ID}"
      echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] #${PERM_ID} needs_permission -> retried (try $((PERM_TRIES + 1))/${PERM_MAX_TRIES})" >> "$STATE_DIR/activity.log"
      echo "  (needs_permission resume: #${PERM_ID} back to pending, try $((PERM_TRIES + 1))/${PERM_MAX_TRIES})"
    else
      log_watcher_err "needs_permission retry" "feedback-status.sh failed for id $PERM_ID"
    fi
  fi
done

# ---- build serialization gate ----------------------------------------------
NOW_S=$(date +%s)
if [[ -n "$RECENT_EDITS" || -n "$REPO_PROCS" ]]; then
  echo "$NOW_S" > "$STATE_DIR/last_evidence"
fi

# Dirty trees are evidence only — NEVER stash/reset from a watcher.
# The old salvage rule repeatedly hid live builder edits.
if [[ -n "$GIT_DIRTY" ]]; then
  if [[ "$WORKING_FLAG" == "False" || "$WORKING_FLAG" == "false" ]]; then
    LAST_DIRTY_TOUCH="$STATE_DIR/last_dirty_log"
    LAST_LOG=$(cat "$LAST_DIRTY_TOUCH" 2>/dev/null || echo 0)
    if (( NOW_S - LAST_LOG > 600 )); then
      echo "$NOW_S" > "$LAST_DIRTY_TOUCH"
      DIRTY_LIST="$(cd "$REPO" && git status --porcelain 2>/dev/null | head -5 | cut -c1-80 | tr '\n' ';')"
      log "dirty tree present (no builder, working=false) — left untouched" "{\"dirty\": \"${DIRTY_LIST}\"}"
    fi
  fi
fi

STALLED_IDS="$(SUMMARY="$WATCHER_SUMMARY" python3 -c 'import json,os; print(",".join(str(i) for i in json.loads(os.environ["SUMMARY"]).get("stalled",[])))')"

if [[ -n "$STALLED_IDS" && "$HATCH_HOOK_DRY_RUN" != "1" ]]; then
  NOW_S=$(date +%s)
  LAST_WAKE=$(cat "$STATE_DIR/last_stall_wake" 2>/dev/null || echo 0)
  if (( NOW_S - LAST_WAKE > 300 )); then
    echo "$NOW_S" > "$STATE_DIR/last_stall_wake"
    echo "$NOW_S" > "$STATE_DIR/last_build_wake"
    echo "$NOW_S" > "$STATE_DIR/last_evidence"
    # Recovery reads typed ownership written at claim time. Never replace it
    # from a stale snapshot; ambiguity must fail closed in the worker.
    log "stalled active rows with no builder alive" "{\"ids\": \"$STALLED_IDS\"}"
    wake "stalled __APP_NAME__ feedback (silent >12min, no builder alive): run the dedicated recovery contract for feedback ids $STALLED_IDS" \
      "{\"app\": \"$APP_NAME\", \"kind\": \"feedback_recovery\", \"feedback_ids\": \"$STALLED_IDS\", \"reason\": \"stalled-active-recovery\", \"instructions\": \"Read typed ownership and batch worktree metadata; verify production/main/worktree consistency; never overwrite ownership, stash, reset, clean, or claim unrelated rows; resume the owned batch when safe, otherwise preserve it and report the exact blocker.\"}"
    exit 0
  else
    silent "stalled ids $STALLED_IDS, reclaim worker already woken <5min ago" '{}'
    exit 0
  fi
fi

# ---- STATUS-BASED IN-FLIGHT HOLD (added 2026-08-19) -------------
# ---- launcher new-app in-flight hold + recovery ----------------------------
# The Worker queue snapshot's `na` lane contains only pending launcher rows, so
# read active launcher rows directly. Without this gate, a new-app worker that
# exits mid-bootstrap can remain Working forever while ordinary polls say
# "no new feedback". Preserve typed ownership and wake only after the same
# 12-minute silence threshold and 5-minute reclaim cooldown as feedback rows.
# shellcheck disable=SC2050 # render-time app slug intentionally becomes a constant
if [[ "__APP_SLUG__" == "app-template" ]]; then
  NEW_APP_ACTIVE_OUT="$(d1_json "queue active new-app" "SELECT id, status, last_updated FROM __NEW_APP_TABLE__ WHERE status IN ('batching','seen') ORDER BY id ASC")"
  if printf '%s' "$NEW_APP_ACTIVE_OUT" | grep -q '"read_error"'; then
    silent "new-app active-state read failed — preserving ownership and making no claims" '{"queue_ok": 0}'
    exit 0
  fi
  NEW_APP_ACTIVE_COUNT="$(NEW_APP_ACTIVE_OUT="$NEW_APP_ACTIVE_OUT" python3 -c 'import json,os; print(len(json.loads(os.environ["NEW_APP_ACTIVE_OUT"])[0].get("results",[])))' 2>/dev/null || echo 0)"
  NEW_APP_STALLED_IDS="$(NEW_APP_ACTIVE_OUT="$NEW_APP_ACTIVE_OUT" NOW_MS="$(( $(date +%s) * 1000 ))" STALE_MIN="$STALE_MIN" python3 -c '
import json,os
try: rows=json.loads(os.environ["NEW_APP_ACTIVE_OUT"])[0].get("results",[])
except Exception: rows=[]
cutoff=int(os.environ["NOW_MS"])-int(os.environ["STALE_MIN"])*60*1000
print(",".join(str(r["id"]) for r in rows if int(r.get("last_updated") or 0) <= cutoff))
' 2>/dev/null || true)"
  if [[ "$NEW_APP_ACTIVE_COUNT" -gt 0 ]]; then
    if [[ -n "$NEW_APP_STALLED_IDS" && "$WORKING_FLAG" != "True" && "$WORKING_FLAG" != "true" ]]; then
      NOW_S=$(date +%s)
      LAST_WAKE=$(cat "$STATE_DIR/last_new_app_stall_wake" 2>/dev/null || echo 0)
      if (( NOW_S - LAST_WAKE > 300 )); then
        echo "$NOW_S" > "$STATE_DIR/last_new_app_stall_wake"
        echo "$NOW_S" > "$STATE_DIR/last_build_wake"
        echo "$NOW_S" > "$STATE_DIR/last_evidence"
        log "stalled launcher rows with no builder alive" "{\"ids\": \"$NEW_APP_STALLED_IDS\"}"
        wake "stalled App Template new-app request (silent >12min, no builder alive): recover ids $NEW_APP_STALLED_IDS without replacing ownership" \
          "{\"app\": \"$APP_NAME\", \"kind\": \"new_app_recovery\", \"new_app_ids\": \"$NEW_APP_STALLED_IDS\", \"reason\": \"stalled-active-recovery\", \"instructions\": \"Read inflight_new_app_ids and the existing generated repo; verify the payload ids, D1 status, production, and filesystem state; resume only the exact owned launcher request, never claim another row or replace ownership, and report an explicit blocker if state is ambiguous.\"}"
        exit 0
      else
        silent "stalled new-app ids $NEW_APP_STALLED_IDS, reclaim worker already woken <5min ago" '{}'
        exit 0
      fi
    fi
    silent "holding — $NEW_APP_ACTIVE_COUNT new-app request(s) Working; no new claim until finished" "{\"active_new_app\": $NEW_APP_ACTIVE_COUNT}"
    exit 0
  fi

  # A successful exact-CAS completion (or terminal rejection/block) leaves no
  # active launcher row. Clear only launcher ownership after that authoritative
  # read so a stale typed marker cannot wedge the next request. Feedback
  # ownership is independent and must be preserved.
  TERMINAL_LAUNCHER_OWNERSHIP="$(cat "$STATE_DIR/inflight_new_app_ids" 2>/dev/null || true)"
  if [[ -n "$TERMINAL_LAUNCHER_OWNERSHIP" && "$HATCH_HOOK_DRY_RUN" != "1" ]]; then
    OWNED_FEEDBACK="$(cat "$STATE_DIR/inflight_feedback_ids" 2>/dev/null || true)"
    : > "$STATE_DIR/inflight_new_app_ids"
    write_typed_inflight "$OWNED_FEEDBACK" ""
    rm -f "$STATE_DIR/last_new_app_stall_wake"
    log "cleared terminal launcher ownership" "{\"ids\": \"$TERMINAL_LAUNCHER_OWNERSHIP\"}"
  fi
fi

# ---- PLANNING-AHEAD STATE MACHINE -----------------------------------------
# Handoff and ordinary stale-Working recovery have already run above. The
# planner lane never writes builder inflight/baton/worktree files.
ACTIVE_BUILD_IDS="$(ROWS="$OUT_ALL" python3 -c 'import json,os; rows=json.loads(os.environ["ROWS"])[0].get("results",[]); print(",".join(str(r["id"]) for r in sorted(rows,key=lambda x:int(x["id"])) if r.get("status")=="seen"))' 2>/dev/null || true)"
PLAN_STATE="$(PLANS="$PLAN_OUT" NOW_MS="$(( $(date +%s) * 1000 ))" python3 - <<'PY_PLAN_STATE'
import json,os
try: plans=json.loads(os.environ.get("PLANS","[]"))
except Exception: plans=[]
now=int(os.environ["NOW_MS"])
planning=next((p for p in plans if p.get("state")=="planning"),None)
ready=next((p for p in plans if p.get("state")=="ready"),None)
out={"planning_id":int(planning["id"]) if planning else 0,
     "planning_healthy":bool(planning and int(planning.get("lease_expires_at") or 0)>now),
     "planning_retry":int(planning.get("retry_count") or 0) if planning else 0,
     "planning_ids":planning.get("request_ids","[]") if planning else "[]",
     "ready_id":int(ready["id"]) if ready else 0,
     "ready_ids":ready.get("request_ids","[]") if ready else "[]"}
print(json.dumps(out,separators=(",",":")))
PY_PLAN_STATE
)"
PLANNING_ID="$(STATE="$PLAN_STATE" python3 -c 'import json,os; print(json.loads(os.environ["STATE"])["planning_id"])')"
PLANNING_HEALTHY="$(STATE="$PLAN_STATE" python3 -c 'import json,os; print(1 if json.loads(os.environ["STATE"])["planning_healthy"] else 0)')"
READY_ID="$(STATE="$PLAN_STATE" python3 -c 'import json,os; print(json.loads(os.environ["STATE"])["ready_id"])')"

if [[ "$HATCH_HOOK_DRY_RUN" == "1" ]]; then
  silent "planning-ahead dry-run: state inspected, no mutation or wake" "{\"working\":\"$ACTIVE_BUILD_IDS\",\"planning_id\":$PLANNING_ID,\"planning_healthy\":$PLANNING_HEALTHY,\"ready_id\":$READY_ID}"
  exit 0
fi

wake_plan() {
  local mode="$1" plan_json="$2" items_json="$3"
  local payload
  payload="$(MODE="$mode" PLAN="$plan_json" ITEMS="$items_json" APP="$APP_NAME" python3 - <<'PY_WAKE_PAYLOAD'
import json,os
max_bytes=7600
p=json.loads(os.environ["PLAN"]); items=json.loads(os.environ["ITEMS"])
allowed=("id","text","who","app_title","kind","at_utc")
def render(limit):
 out=[]
 for row in items:
  # Snapshot status/plan metadata may describe the just-expired owner. A wake
  # carries only immutable request context plus the newly acquired plan object.
  item={k:row.get(k) for k in allowed if k in row}
  if isinstance(item.get("text"),str) and len(item["text"])>limit: item["text"]=item["text"][:limit]+"…"
  out.append(item)
 return json.dumps({"app":os.environ["APP"],"kind":"feedback_planning_ahead","wake_mode":os.environ["MODE"],"plan":p,"items":out},separators=(",",":"))
lo,hi=0,max((len(str(x.get("text") or "")) for x in items),default=0)
while lo<hi:
 mid=(lo+hi+1)//2
 if len(render(mid).encode())<=max_bytes: lo=mid
 else: hi=mid-1
payload=render(lo)
if len(payload.encode())>max_bytes:
 payload=json.dumps({"app":os.environ["APP"],"kind":"feedback_planning_ahead","wake_mode":os.environ["MODE"],"plan":p,"items":[{"id":x.get("id")} for x in items],"truncated":True},separators=(",",":"))
print(payload)
PY_WAKE_PAYLOAD
)"
  log "planning-ahead wake" "{\"mode\":\"$mode\",\"plan_id\":$(PLAN="$plan_json" python3 -c 'import json,os; print(json.loads(os.environ["PLAN"])["planId"])')}"
  wake "__APP_NAME__ feedback: $mode" "$payload"
}

# A planning lease has a hard ten-minute ceiling. Planners should publish by
# about five minutes, but recovery waits for the actual lease deadline even if
# ordinary file/process evidence is fresh; planner activity cannot stall forever.
if [[ "$PLANNING_ID" -gt 0 && "$PLANNING_HEALTHY" != 1 ]]; then
  EXPIRED_IDS="$(STATE="$PLAN_STATE" python3 -c 'import json,os; print(",".join(map(str,json.loads(json.loads(os.environ["STATE"])["planning_ids"]))))')"
  EXPIRED_RETRY="$(STATE="$PLAN_STATE" python3 -c 'import json,os; print(json.loads(os.environ["STATE"])["planning_retry"])')"
  if ! (cd "$REPO" && ./scripts/feedback-plan.sh fail "$PLANNING_ID" "Planning exceeded the ten-minute hard ceiling." true >/dev/null); then
    silent "expired planning lease could not be reclaimed safely" "{\"plan_id\":$PLANNING_ID}"
    exit 0
  fi
  if [[ -n "$EXPIRED_IDS" && ( -z "$ACTIVE_BUILD_IDS" || "$EXPIRED_RETRY" -lt 1 ) ]]; then
    MODE="plan_and_build"; [[ -z "$ACTIVE_BUILD_IDS" ]] || MODE="plan_only"
    if ACQUIRED="$(cd "$REPO" && ./scripts/feedback-plan.sh acquire "$EXPIRED_IDS" "$MODE" "$ACTIVE_BUILD_IDS" "$PLANNING_ID" 2>/dev/null)"; then
      ITEMS="$(ROWS="$OUT_ALL" IDS="$EXPIRED_IDS" python3 -c 'import json,os; ids={int(x) for x in os.environ["IDS"].split(",")}; rows=json.loads(os.environ["ROWS"])[0].get("results",[]); print(json.dumps([r for r in rows if int(r["id"]) in ids],separators=(",",":")))')"
      wake_plan "$MODE" "$ACQUIRED" "$ITEMS"
      exit 0
    fi
  fi
  # No retry while a build remains active after the one allowed attempt.
  [[ -n "$ACTIVE_BUILD_IDS" ]] && { silent "preplanning retry exhausted; active build continues" '{}'; exit 0; }
fi

# A healthy planner owns the next batch. With no build active we wait rather
# than launching a second planner/builder; at ten minutes recovery above wins.
if [[ "$PLANNING_HEALTHY" == 1 ]]; then
  silent "planning lease healthy — no duplicate planner or builder" "{\"plan_id\":$PLANNING_ID}"
  exit 0
fi

# Ready plans never expire by age. Active build/handoff owns the release lane;
# once free, the oldest ready plan always outranks new urgent submissions.
if [[ "$READY_ID" -gt 0 ]]; then
  if [[ -n "$ACTIVE_BUILD_IDS" ]]; then
    silent "plan ready while current build continues" "{\"plan_id\":$READY_ID,\"active\":\"$ACTIVE_BUILD_IDS\"}"
    exit 0
  fi
  READY_ITEMS="$(STATE="$PLAN_STATE" ROWS="$OUT_ALL" python3 -c 'import json,os; st=json.loads(os.environ["STATE"]); ids={int(x) for x in json.loads(st["ready_ids"])}; rows=json.loads(os.environ["ROWS"])[0].get("results",[]); print(json.dumps([r for r in rows if int(r["id"]) in ids],separators=(",",":")))')"
  READY_PLAN="$(PLAN_ID="$READY_ID" python3 -c 'import json,os; print(json.dumps({"planId":int(os.environ["PLAN_ID"])}))')"
  wake_plan build_from_plan "$READY_PLAN" "$READY_ITEMS"
  exit 0
fi

# Launcher requests remain a separate large-work lane rather than becoming
# feedback plans. When the builder lane and future-plan lane are both free,
# atomically claim one oldest launcher request and wake its bespoke workflow.
if [[ "__APP_SLUG__" == "app-template" && -z "$ACTIVE_BUILD_IDS" ]]; then
  NEW_APP_ITEM="$(OUT_NA="$OUT_NA" python3 - <<'PY_NEW_APP_ITEM'
import json,os
try: rows=json.loads(os.environ["OUT_NA"])[0].get("results",[])
except Exception: rows=[]
print(json.dumps(rows[:1],separators=(",",":")))
PY_NEW_APP_ITEM
)"
  NEW_APP_ID="$(ROWS="$NEW_APP_ITEM" python3 -c 'import json,os; r=json.loads(os.environ["ROWS"]); print(r[0]["id"] if r else "")')"
  if [[ -n "$NEW_APP_ID" ]]; then
    NOW_MS=$(( $(date +%s) * 1000 ))
    # Count rows returned by the outer UPDATE, not D1 meta.changes: status-clock
    # triggers add their own write and can make one successful claim report 2.
    if NA_OUT="$(d1_write "claim new-app" "UPDATE __NEW_APP_TABLE__ SET status='batching', last_updated=${NOW_MS} WHERE id=${NEW_APP_ID} AND (status IS NULL OR status='') RETURNING id")" && \
       [[ "$(NA_OUT="$NA_OUT" python3 -c 'import json,os; d=json.loads(os.environ["NA_OUT"]); d=d[0] if isinstance(d,list) else d; print(len(d.get("results",[])))')" == 1 ]]; then
      printf '%s\n' "$NEW_APP_ID" > "$STATE_DIR/inflight_new_app_ids"
      write_typed_inflight "" "$NEW_APP_ID"
      NOW_S=$(date +%s); echo "$NOW_S" > "$STATE_DIR/last_build_wake"; echo "$NOW_S" > "$STATE_DIR/last_evidence"
      NEW_APP_PAYLOAD="$(APP="$APP_NAME" ITEMS="$NEW_APP_ITEM" python3 -c 'import json,os; print(json.dumps({"app":os.environ["APP"],"kind":"new_app","items":json.loads(os.environ["ITEMS"])},separators=(",",":")))')"
      log "launcher new-app wake" "{\"id\":$NEW_APP_ID}"
      wake "new app request from __APP_TITLE__" "$NEW_APP_PAYLOAD"
      exit 0
    fi
    silent "launcher claim changed — next poll will reconcile" "{\"id\":$NEW_APP_ID}"
    exit 0
  fi
fi

# Build one bounded candidate window. Leading-word URGENT requests are selected
# before ordinary FIFO only during planning; they never displace Plan ready.
CANDIDATES="$(OUT_FB="$OUT_FB" python3 - <<'PY_CANDIDATES'
import json,os,re
try: rows=json.loads(os.environ["OUT_FB"])[0].get("results",[])
except Exception: rows=[]
urgent=[r for r in rows if re.match(r"^\s*urgent\b",str(r.get("text") or ""),re.I)]
chosen=(urgent if urgent else rows)[:10]
print(json.dumps(chosen,separators=(",",":")))
PY_CANDIDATES
)"
CANDIDATE_IDS="$(ROWS="$CANDIDATES" python3 -c 'import json,os; print(",".join(str(r["id"]) for r in json.loads(os.environ["ROWS"])))')"
if [[ -z "$CANDIDATE_IDS" ]]; then
  if [[ -n "$ACTIVE_BUILD_IDS" ]]; then silent "current build active; nothing eligible to preplan" '{}'; else silent "no new feedback" '{"watcher":"status.json updated"}'; fi
  exit 0
fi

MODE="plan_and_build"; [[ -z "$ACTIVE_BUILD_IDS" ]] || MODE="plan_only"
if ! ACQUIRED="$(cd "$REPO" && ./scripts/feedback-plan.sh acquire "$CANDIDATE_IDS" "$MODE" "$ACTIVE_BUILD_IDS" 2>&1)"; then
  log_watcher_err "planner acquire" "$ACQUIRED"
  silent "planner acquire failed — check activity log" "{\"ids\":\"$CANDIDATE_IDS\"}"
  exit 0
fi
# Crucially, no inflight/baton files are written here. Builder ownership starts
# only after build_from_plan atomically claims Plan ready → Working.
wake_plan "$MODE" "$ACQUIRED" "$CANDIDATES"
