#!/usr/bin/env bash
# OPERATOR NOTE (2026-08-17 queue jam): terminal statuses are
# completed/rejected/blocked — never 'done'. Manual builds alongside this
# watcher must either pause the hook (hooks_disable) or claim rows through
# the system (status 'batching'→'seen' + ids into inflight_ids + touch last_build_wake),
# then close exactly like a worker. See AGENTS.md "Manual builds in
# watcher-covered apps — protocol".
# __APP_NAME__ feedback watcher.
#
# Part 1: poll D1 feedback + new-app tables for untriaged requests.
#   New rows → mark 'batching' + wake with their contents. No new rows → silent.
#   Worker then triages: batching → seen (keep) / '' (defer) before building
#
# Part 2 (deterministic build-state watcher, no prompts involved):
#   - writes ~/hooks/state/__HOOK_ID__/status.json every poll: open rows,
#     how long each has been quiet, live-work evidence, working flag.
#   - appends row status TRANSITIONS to activity.log (batching->seen->completed etc.).
#   - wakes a conservative recovery worker when a 'batching' or 'seen' row
#     is quiet >12min with no observable work (no source edits, no repo
#     processes); 5min cooldown
#     between reclaim wakes. Check status.json any time for ground truth.
set -euo pipefail
# shellcheck disable=SC1090 # runtime helper path is injected by Hatch
source "$HATCH_HOOK_RUNTIME"

# Hook shells may start on the system's older Node. Prefer the newest nvm
# install so Wrangler always runs on its supported Node 22+ runtime.
NODE_BIN="$(find "$HOME/.nvm/versions/node" -mindepth 2 -maxdepth 2 -type d -name bin 2>/dev/null | sort -V | tail -n 1 || true)"
[[ -n "$NODE_BIN" ]] && export PATH="$NODE_BIN:$PATH"

REPO="__REPO_PATH__"
WRANGLER="$REPO/node_modules/.bin/wrangler"
if [[ -f "$HOME/hooks/scripts/lib/wrangler-json.sh" ]]; then
  # Watchers use the centrally repaired runtime helper immediately, even while
  # an older app's ordinary feedback repair is still waiting in its own queue.
  source "$HOME/hooks/scripts/lib/wrangler-json.sh"
elif [[ -f "$REPO/scripts/wrangler-json.sh" ]]; then
  source "$REPO/scripts/wrangler-json.sh"
fi
DB="__DATABASE_NAME__"
APP_NAME="__APP_NAME__"
STATE_DIR="$HOME/hooks/state/__HOOK_ID__"
STATUS_FILE="$STATE_DIR/status.json"
ACTIVITY_LOG="$STATE_DIR/activity.log"
LAST_ROWS="$STATE_DIR/last_rows.json"
STALE_MIN=12

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  [[ -f "$REPO/.cf-token" ]] || { silent "missing local Cloudflare token" '{}'; exit 0; }
  CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < "$REPO/.cf-token")"
fi
export CLOUDFLARE_API_TOKEN
# Keep the current proxy environment: this sandbox may require it. Each helper
# retries once without proxies only after a network/timeout failure.

write_typed_inflight() {
  local feedback_ids="${1:-}" new_app_ids="${2:-}"
  if [[ -z "$feedback_ids$new_app_ids" ]]; then : > "$STATE_DIR/inflight_ids"
  else printf 'feedback:%s|new_app:%s\n' "$feedback_ids" "$new_app_ids" > "$STATE_DIR/inflight_ids"
  fi
}

log_watcher_err() {
  local where="$1" err="$2"
  # Fleet Health reads activity.log directly. Never touch builds.log here:
  # its mtime is reserved for genuine builder evidence and drives stall recovery.
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] watcher $where failed — $(echo "$err" | head -n 2 | tr '\n' ' ' | cut -c1-240)" >> "$ACTIVITY_LOG" 2>/dev/null || true
}

# Management-API fallback: current environment first, then one proxy-cleared
# retry only for network failures. Reads return a valid empty D1 JSON shape on
# failure so the snapshot code can continue while the failure remains visible.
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
APP_URL=""
if [[ -f "$REPO/app.config.json" ]]; then
  APP_URL="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("appUrl",""))' "$REPO/app.config.json" 2>/dev/null || echo "")"
fi
if [[ -z "$APP_URL" ]]; then
  APP_URL="https://__APP_SLUG__.__WORKER_SUBDOMAIN__.workers.dev"
fi
ADMIN_KEY="$(cat "$REPO/.admin-key" 2>/dev/null || true)"
QUEUE_RAW=""
if [[ -n "$ADMIN_KEY" ]]; then
  QUEUE_RAW="$(curl -s --max-time 12 -H "x-app-key: $ADMIN_KEY" -H "x-admin-key: $ADMIN_KEY" "$APP_URL/__internal/queue" 2>/dev/null || echo '')"
fi
QUEUE_OK=0
if QUEUE_RAW="$QUEUE_RAW" python3 -c 'import json,os; d=json.loads(os.environ["QUEUE_RAW"]); x=d.get("data"); assert isinstance(x,dict) and all(k in x for k in ("all","fb","na","perm"))' >/dev/null 2>&1; then QUEUE_OK=1; fi
if [[ "$QUEUE_OK" != 1 ]]; then
  # Legacy Workers may predate the admin queue endpoint. Their ordinary
  # authenticated feedbackStatus action still exposes the global open queue,
  # so use it before falling back to slower Cloudflare Management API reads.
  USER_QUEUE_RAW="$(curl -sS --max-time 12 -X POST "$APP_URL/actions" -H 'content-type: application/json' -H "x-app-key: $ADMIN_KEY" -d '{"action":"feedbackStatus","args":{}}' 2>/dev/null || true)"
  if USER_QUEUE_RAW="$USER_QUEUE_RAW" python3 -c 'import json,os; x=json.loads(os.environ["USER_QUEUE_RAW"]).get("data",{}).get("results"); assert isinstance(x,list)' >/dev/null 2>&1; then
    QUEUE_RAW="$(USER_QUEUE_RAW="$USER_QUEUE_RAW" python3 - <<'PY_USER_QUEUE'
import datetime,json,os
rows=json.loads(os.environ["USER_QUEUE_RAW"])["data"]["results"]
status_map={"submitted":"", "in_progress":"seen", "batching":"batching", "needs_permission":"needs_permission", "blocked":"blocked"}
all_rows=[]
for row in rows:
    item=dict(row)
    item["status"]=status_map.get(str(row.get("status") or ""), str(row.get("status") or ""))
    item["last_updated"]=row.get("updated_at") or 0
    item["blocked_reason"]=row.get("reason")
    item["summary"]=None
    all_rows.append(item)
fb=[]
for row in all_rows:
    if row.get("status") not in (None, ""):
        continue
    created=row.get("created_at")
    at_utc=None
    if isinstance(created,(int,float)):
        at_utc=datetime.datetime.fromtimestamp(created/1000,datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    fb.append({"id":row.get("id"),"text":row.get("text"),"who":row.get("who"),"app_title":None,"kind":"feedback","at_utc":at_utc})
perm=[{"id":row.get("id"),"last_updated":row.get("last_updated") or 0} for row in all_rows if row.get("status")=="needs_permission"]
print(json.dumps({"data":{"all":all_rows,"fb":fb,"na":[],"perm":perm}}))
PY_USER_QUEUE
)"
    QUEUE_OK=1
  fi
fi
if [[ "$QUEUE_OK" == 1 ]]; then
  OUT_ALL="$(QUEUE_RAW="$QUEUE_RAW" python3 -c '
import os, json
d=json.loads(os.environ["QUEUE_RAW"])
data=d.get("data", d)
rows=data.get("all", [])
print(json.dumps([{"results": rows}]))
')"
  OUT_FB="$(QUEUE_RAW="$QUEUE_RAW" python3 -c '
import os, json
d=json.loads(os.environ["QUEUE_RAW"])
data=d.get("data", d)
rows=data.get("fb", [])
print(json.dumps([{"results": rows}]))
')"
  OUT_NA="$(QUEUE_RAW="$QUEUE_RAW" python3 -c '
import os, json
d=json.loads(os.environ["QUEUE_RAW"])
data=d.get("data", d)
rows=data.get("na", [])
print(json.dumps([{"results": rows}]))
')"
  PERM_OUT="$(QUEUE_RAW="$QUEUE_RAW" python3 -c '
import os, json
d=json.loads(os.environ["QUEUE_RAW"])
data=d.get("data", d)
rows=data.get("perm", [])
print(json.dumps([{"results": rows}]))
')"
else
  if [[ "$HATCH_HOOK_DRY_RUN" == "1" ]]; then
    silent "dry run — authenticated queue snapshot unavailable; no state mutated" '{"queue_ok": 0}'
    exit 0
  fi
  OUT_ALL="$(d1_json "queue all" "SELECT id, status, last_updated, who, summary, blocked_reason, substr(text,1,80) AS text FROM __FEEDBACK_TABLE__ WHERE status IN ('batching','seen','needs_permission') OR summary = '__feedback_canceled__' OR id IN (SELECT id FROM __FEEDBACK_TABLE__ ORDER BY id DESC LIMIT 50) ORDER BY id DESC")"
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

# Bounded orphan retention: once per day ask the authenticated Worker to remove
# private upload objects older than 30 days that no feedback row references.
LAST_ATTACHMENT_CLEANUP="$STATE_DIR/last_attachment_cleanup"
NOW_CLEANUP="$(date +%s)"
LAST_CLEANUP="$(cat "$LAST_ATTACHMENT_CLEANUP" 2>/dev/null || echo 0)"
if [[ -n "$ADMIN_KEY" ]] && (( NOW_CLEANUP - LAST_CLEANUP > 86400 )); then
  ATTACHMENT_CURSOR_FILE="$STATE_DIR/attachment_cleanup_cursor"
  ATTACHMENT_CURSOR="$(cat "$ATTACHMENT_CURSOR_FILE" 2>/dev/null || true)"
  attachment_cleanup_call() {
    local cursor="$1" payload out_file err_file rc
    payload="$(ATTACHMENT_CURSOR="$cursor" python3 -c 'import json,os; cursor=os.environ.get("ATTACHMENT_CURSOR",""); print(json.dumps({"action":"adminCleanupFeedbackAttachments","args":({"cursor":cursor} if cursor else {})}))')"
    out_file="$(mktemp "${TMPDIR:-/tmp}/attachment-cleanup-out.XXXXXX")"
    err_file="$(mktemp "${TMPDIR:-/tmp}/attachment-cleanup-err.XXXXXX")"
    set +e
    curl -sS --max-time 20 -X POST "$APP_URL/actions" -H 'content-type: application/json' -H "x-app-key: $ADMIN_KEY" -H "x-admin-key: $ADMIN_KEY" -d "$payload" >"$out_file" 2>"$err_file"
    rc=$?
    set -e
    CLEANUP_RAW="$(cat "$out_file")"; CLEANUP_ERR="$(cat "$err_file")"; CLEANUP_RC="$rc"
    rm -f "$out_file" "$err_file"
    if [[ -n "$CLEANUP_ERR" ]]; then printf '%s\n' "$CLEANUP_ERR" >&2; fi
    return 0
  }
  attachment_cleanup_ok() {
    [[ "$CLEANUP_RC" -eq 0 ]] && CLEANUP_RAW="$CLEANUP_RAW" python3 -c 'import json,os; assert json.loads(os.environ["CLEANUP_RAW"]).get("data",{}).get("ok") is True' >/dev/null 2>&1
  }
  attachment_cleanup_call "$ATTACHMENT_CURSOR"
  if ! attachment_cleanup_ok && [[ -n "$ATTACHMENT_CURSOR" ]] && printf '%s %s' "$CLEANUP_RAW" "$CLEANUP_ERR" | grep -qiE '10023|invalid continuation token'; then
    # R2 cursors are opaque and may expire. Forget only the stale cursor, then
    # retry this daily page once from the beginning; preserve all other state.
    rm -f "$ATTACHMENT_CURSOR_FILE"
    ATTACHMENT_CURSOR=""
    attachment_cleanup_call ""
  fi
  if attachment_cleanup_ok; then
    printf '%s\n' "$NOW_CLEANUP" > "$LAST_ATTACHMENT_CLEANUP"
    CLEANUP_CURSOR="$(CLEANUP_RAW="$CLEANUP_RAW" python3 -c 'import json,os; print(json.loads(os.environ["CLEANUP_RAW"])["data"].get("cursor", ""))')"
    printf '%s' "$CLEANUP_CURSOR" > "$ATTACHMENT_CURSOR_FILE"
  else
    log_watcher_err "attachment retention" "${CLEANUP_ERR:-$CLEANUP_RAW}"
  fi
  unset -f attachment_cleanup_call attachment_cleanup_ok
fi

# Part 0 (deterministic launch announcements — launcher only).
LAUNCH_DIR="$HOME/hooks/state/new-app-launches"
# shellcheck disable=SC2050 # render-time app slug intentionally becomes a constant
if [[ "__APP_SLUG__" == "app-template" ]] && compgen -G "$LAUNCH_DIR/*.pending.json" > /dev/null 2>&1; then
  LAUNCH_COUNT=$(ls "$LAUNCH_DIR"/*.pending.json | wc -l | tr -d ' ')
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

# Expand OUT_ALL only for owned ids absent from the authenticated snapshot.
# Active rows and the newest 50 are already present, so the usual poll needs no
# extra Wrangler call. A rare older completed id still gets an explicit lookup.
INFLIGHT_IDS_RAW="$(cat "$STATE_DIR/inflight_feedback_ids" 2>/dev/null || echo "")"
if [[ -n "$INFLIGHT_IDS_RAW" ]]; then
  INFLIGHT_FILTER="$(OUT_ALL="$OUT_ALL" OWNED="$INFLIGHT_IDS_RAW" python3 - <<'PY_INFLIGHT'
import json,os
owned={int(x) for x in os.environ.get('OWNED','').split(',') if x.isdigit()}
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
# worktree and reopen unrelated batching candidates. Never infer cancellation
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
    if [[ "$CANCEL_ORIGIN" == "batching" ]] && [[ "$HAS_OWNERSHIP" != 1 && "$HAS_WORKTREE" != 1 ]]; then
      # Triage should not have edited code yet, but with neither claim ownership
      # nor isolation recorded we still refuse to guess.
      PAUSE_AMBIGUOUS=1
    elif [[ "$CANCEL_ORIGIN" =~ ^(seen|needs_permission|missing)$ ]] && [[ "$HAS_WORKTREE" != 1 ]]; then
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
    # that shared isolation and reopen every surviving batching/seen sibling.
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
    batching=[str(r["id"]) for r in rows if int(r.get("id",-1)) in siblings and r.get("status")=="batching"]
    seen=[str(r["id"]) for r in rows if int(r.get("id",-1)) in siblings and r.get("status")=="seen"]
    print(",".join(batching)+"|"+",".join(seen)+"|"+",".join(map(str,siblings)))
')"
    REOPEN_BATCHING="${REOPEN_GROUPS%%|*}"
    REOPEN_REST="${REOPEN_GROUPS#*|}"
    REOPEN_SEEN="${REOPEN_REST%%|*}"
    REOPEN_IDS="${REOPEN_REST#*|}"
    if [[ -n "$REOPEN_BATCHING" ]] && ! (cd "$REPO" && APP_KEY=$ADMIN_KEY FEEDBACK_EXPECT_STATUS=batching FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$REOPEN_BATCHING" pending >/dev/null); then
      log_watcher_err "cancel reopen" "batching compare-and-swap lost for ids $REOPEN_BATCHING"
      silent "cancellation recorded; sibling state advanced, preserving batch cleanup for retry" "{\"id\": $CANCEL_ID}"
      exit 0
    fi
    if [[ -n "$REOPEN_SEEN" ]] && ! (cd "$REPO" && APP_KEY=$ADMIN_KEY FEEDBACK_EXPECT_STATUS=seen FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$REOPEN_SEEN" pending >/dev/null); then
      log_watcher_err "cancel reopen" "seen compare-and-swap lost for ids $REOPEN_SEEN"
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
    log "canceled active request abandoned in isolation" "{\"id\": $CANCEL_ID, \"reopened_batching\": \"$REOPEN_IDS\", \"had_worktree\": $HAS_WORKTREE}"
  done <<< "$CANCEL_ROWS"
  # Snapshot/status inputs predate the scoped writes above. End this tick; the
  # next deterministic poll sees the reopened queue without stale state.
  silent "active cancellation reconciled; queue unblocked for next poll" '{}'
  exit 0
fi

# If QUEUE_RAW failed we still need OUT_FB/OUT_NA
if [[ "$QUEUE_OK" != 1 ]]; then
  OUT_FB="$(d1_json "queue feedback" "SELECT id, text, who, NULL as app_title, 'feedback' as kind, datetime(created_at/1000,'unixepoch') AS at_utc FROM __FEEDBACK_TABLE__ WHERE status IS NULL OR status = '' ORDER BY id ASC LIMIT 10")"
  if [[ "__APP_SLUG__" == "app-template" ]]; then
    OUT_NA="$(d1_json "queue new-app" "SELECT id, text, who, app_title, 'new_app' as kind, datetime(created_at/1000,'unixepoch') AS at_utc FROM __NEW_APP_TABLE__ WHERE status IS NULL OR status = '' ORDER BY id ASC LIMIT 10")"
  else
    OUT_NA='[{"results":[]}]'
  fi
fi

# ---- deterministic work evidence (ground truth only, no self-reported builder list) ----------
BATCH_PATHS="$(python3 - "$REPO" <<'PY_WT'
import glob,json,os,subprocess,sys
repo=sys.argv[1]
try: common=subprocess.check_output(["git","-C",repo,"rev-parse","--path-format=absolute","--git-common-dir"],text=True).strip()
except Exception: raise SystemExit
for p in glob.glob(os.path.join(common,"feedback-worktrees","batch-*.json")):
 try:
  path=json.load(open(p)).get("path")
  if path and os.path.isdir(path): print(path)
 except Exception: pass
PY_WT
)"
RECENT_EDITS="$(find "$REPO/client/src" "$REPO/worker/src" "$REPO/db" "$REPO/test" -type f -mmin -12 2>/dev/null | head -5 | tr '\n' ' ')"
while IFS= read -r BATCH_PATH; do
  [[ -n "$BATCH_PATH" ]] || continue
  RECENT_EDITS+="$(find "$BATCH_PATH/client/src" "$BATCH_PATH/worker/src" "$BATCH_PATH/db" "$BATCH_PATH/test" -type f -mmin -12 2>/dev/null | head -5 | tr '\n' ' ')"
done <<< "$BATCH_PATHS"
REPO_PROCS="$(ps -eo args 2>/dev/null | grep -F "$REPO" | grep -v grep | head -5 | tr '\n' '|' || true)"
while IFS= read -r BATCH_PATH; do
  [[ -n "$BATCH_PATH" ]] || continue
  REPO_PROCS+="$(ps -eo args 2>/dev/null | grep -F "$BATCH_PATH" | grep -v grep | head -5 | tr '\n' '|' || true)"
done <<< "$BATCH_PATHS"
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

# ---- needs_permission resume tick ------------------------------------------
PERM_RETRY_MIN=10
PERM_MAX_TRIES=6
PERM_NOW_S=$(date +%s)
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
    if (cd "$REPO" && APP_KEY=$ADMIN_KEY FEEDBACK_EXPECT_STATUS=needs_permission FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$PERM_ID" pending >/dev/null); then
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
    # Reclaim never invents or overwrites ownership. The existing typed files
    # and batch worktree metadata remain authoritative for recovery.
    log "stalled active rows with no builder alive" "{\"ids\": \"$STALLED_IDS\"}"
    wake "stalled __APP_NAME__ feedback (silent >12min, no builder alive): run the dedicated recovery contract for feedback ids $STALLED_IDS" \
      "{\"app\": \"$APP_NAME\", \"kind\": \"feedback_recovery\", \"feedback_ids\": \"$STALLED_IDS\", \"reason\": \"stalled-active-recovery\", \"instructions\": \"Read typed ownership and batch worktree metadata; verify production/main/worktree consistency; never overwrite ownership, stash, reset, clean, or claim unrelated rows; resume the owned batch when safe, otherwise preserve it and report the exact blocker.\"}"
    exit 0
  else
    silent "stalled ids $STALLED_IDS, reclaim worker already woken <5min ago" '{}'
    exit 0
  fi
fi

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

# ---- STATUS-BASED IN-FLIGHT HOLD (added 2026-08-19) -------------
# If ANY row is 'seen' (Working), never claim/wake here. The final upload uses
# a hidden atomic guard while every chosen row continues to display Working.
ACTIVE_BUILD_COUNT="$(STATUS_PATH="$STATE_DIR/status.json" python3 -c 'import json,os; print(sum(1 for r in json.load(open(os.environ["STATUS_PATH"])).get("open_rows",[]) if r.get("status")=="seen"))' 2>/dev/null || echo 0)"
if [[ "$ACTIVE_BUILD_COUNT" -gt 0 ]]; then
  silent "holding — $ACTIVE_BUILD_COUNT request(s) Working; no new claim until finished" "{\"active\": $ACTIVE_BUILD_COUNT}"
  exit 0
fi

# Merge and count in python — handles errors / empty / missing table gracefully
MERGED="$(OUT_FB="$OUT_FB" OUT_NA="$OUT_NA" python3 -c '
import json, os
fb_rows=[]
na_rows=[]
for env_key in ["OUT_FB","OUT_NA"]:
    raw=os.environ.get(env_key,"")
    try:
        data=json.loads(raw)
        if isinstance(data,list) and data:
            first=data[0]
            if isinstance(first,dict) and "results" in first:
                rows=first["results"] or []
            elif isinstance(first,dict) and "error" in first:
                rows=[]
            else:
                rows=[]
        else:
            rows=[]
    except Exception:
        rows=[]
    if env_key=="OUT_FB":
        fb_rows=rows
    else:
        na_rows=rows
all_rows=fb_rows+na_rows
try:
    all_rows_sorted=sorted(all_rows, key=lambda r: r.get("id",0))
except Exception:
    all_rows_sorted=all_rows
print(json.dumps(all_rows_sorted))
')"

# Keep the claim and wake payload identical and bounded. Never claim a row the
# worker cannot see in the wake. Requests are oldest-first across typed lanes.
MERGED="$(MERGED="$MERGED" python3 - <<'PY_BOUNDED'
import json,os
rows=json.loads(os.environ["MERGED"])
rows=sorted(rows,key=lambda r:(str(r.get("at_utc") or ""),str(r.get("kind") or "feedback"),int(r.get("id") or 0)))
selected=[]
for row in rows:
    candidate=selected+[row]
    payload={"app":"__APP_SLUG__","items":candidate}
    if len(json.dumps(payload).encode()) > 7600 or len(candidate) > 10: break
    selected=candidate
print(json.dumps(selected))
PY_BOUNDED
)"
COUNT="$(MERGED="$MERGED" python3 -c 'import json,os; rows=json.loads(os.environ["MERGED"]); print(len(rows))')"

if [ "$COUNT" = "0" ]; then
  silent "no new feedback" '{"watcher": "status.json updated"}'
  exit 0
fi

# Hold while in-flight work is still running — deterministic, no builder list lie.
INFLIGHT_FB_RAW="$(tr -s '[:space:],' ',' < "$STATE_DIR/inflight_feedback_ids" 2>/dev/null | sed 's/^,//; s/,$//' || true)"
INFLIGHT_NA_RAW="$(tr -s '[:space:],' ',' < "$STATE_DIR/inflight_new_app_ids" 2>/dev/null | sed 's/^,//; s/,$//' || true)"
INFLIGHT_RAW="feedback:${INFLIGHT_FB_RAW}|new_app:${INFLIGHT_NA_RAW}"
if [[ -n "$INFLIGHT_NA_RAW" || ( -n "$INFLIGHT_FB_RAW" && "$INFLIGHT_DONE" != "1" ) ]]; then
  silent "queued behind in-flight build" "{\"queued\": ${COUNT}, \"inflight\": \"${INFLIGHT_RAW}\", \"working\": \"${WORKING_FLAG}\"}"
  exit 0
fi
# Also hold if we have any direct evidence of work (edits/procs/journal fresh) even without inflight marker
if [[ "$WORKING_FLAG" == "True" || "$WORKING_FLAG" == "true" ]]; then
  # only hold if there are actually open seen rows — otherwise allow new picks
  if echo "$OUT_ALL" | grep -q '"status": "seen"' 2>/dev/null || echo "$OUT_ALL" | grep -q '"status": "batching"' 2>/dev/null || echo "$OUT_ALL" | grep -q '"seen"' 2>/dev/null || echo "$OUT_ALL" | grep -q '"batching"' 2>/dev/null; then
    silent "queued behind working evidence" "{\"queued\": ${COUNT}, \"working\": \"${WORKING_FLAG}\"}"
    exit 0
  fi
fi

PAYLOAD=$(MERGED="$MERGED" python3 -c '
import json, os
rows=json.loads(os.environ["MERGED"])
# The worker re-reads authoritative batching rows before triage. Keep wake data
# deliberately small and control-character-proof instead of duplicating the
# full user text through the hook runtime.
items=[{"id":r["id"],"kind":r.get("kind","feedback")} for r in rows]
print(json.dumps({"app": "__APP_SLUG__", "items": items}))
')

# Claim the exact candidate ids as batching BEFORE wake. Feedback uses the
# live Worker-bound helper first; launcher rows use D1 because they live in a
# separate launcher-only table. Never wake on a failed claim.
FB_IDS="$(MERGED="$MERGED" python3 -c 'import json,os; print(",".join(str(r["id"]) for r in json.loads(os.environ["MERGED"]) if r.get("kind","feedback")=="feedback"))')"
NA_IDS="$(MERGED="$MERGED" python3 -c 'import json,os; print(",".join(str(r["id"]) for r in json.loads(os.environ["MERGED"]) if r.get("kind")=="new_app"))')"
CLAIM_OK=1
if [[ -n "$FB_IDS" ]] && ! (cd "$REPO" && APP_KEY=$ADMIN_KEY FEEDBACK_EXPECT_STATUS=pending FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$FB_IDS" batching >/dev/null); then
  log_watcher_err "claim feedback" "feedback-status.sh failed for ids $FB_IDS"
  CLAIM_OK=0
fi
if [[ "$CLAIM_OK" == 1 && -n "$NA_IDS" ]]; then
  NOW_MS=$(( $(date +%s) * 1000 ))
  NA_COUNT="$(tr ',' '\n' <<< "$NA_IDS" | sort -u | wc -l | tr -d ' ')"
  if ! NA_OUT="$(d1_write "claim new-app" "UPDATE __NEW_APP_TABLE__ SET status='batching', last_updated=${NOW_MS} WHERE id IN (${NA_IDS}) AND (status IS NULL OR status='') AND (SELECT COUNT(*) FROM __NEW_APP_TABLE__ WHERE id IN (${NA_IDS}) AND (status IS NULL OR status=''))=${NA_COUNT}")"; then
    CLAIM_OK=0
  else
    NA_CHANGED="$(NA_OUT="$NA_OUT" python3 - <<'PY_CHANGES'
import json,os
try:
 d=json.loads(os.environ["NA_OUT"]); d=d[0] if isinstance(d,list) else d
 print(int((d.get("meta") or {}).get("changes",-1)))
except Exception: print(-1)
PY_CHANGES
)"
    [[ "$NA_CHANGED" == "$NA_COUNT" ]] || CLAIM_OK=0
  fi
  if [[ "$CLAIM_OK" != 1 && -n "$FB_IDS" ]] && ! (cd "$REPO" && APP_KEY=$ADMIN_KEY FEEDBACK_EXPECT_STATUS=batching FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$FB_IDS" pending >/dev/null); then
    log_watcher_err "rollback feedback claim" "feedback-status.sh CAS failed for ids $FB_IDS"
  fi
fi
if [[ "$CLAIM_OK" != 1 ]]; then
  silent "claim failed — queue left/reopened for retry" "{\"feedback_ids\": \"$FB_IDS\", \"new_app_ids\": \"$NA_IDS\"}"
  exit 0
fi
echo "$NOW_S" > "$STATE_DIR/last_build_wake"
echo "$NOW_S" > "$STATE_DIR/last_evidence"
printf '%s\n' "$FB_IDS" > "$STATE_DIR/inflight_feedback_ids"
printf '%s\n' "$NA_IDS" > "$STATE_DIR/inflight_new_app_ids"
write_typed_inflight "$FB_IDS" "$NA_IDS"

HAS_NEW_APP=$(MERGED="$MERGED" python3 -c '
import json, os
rows=json.loads(os.environ["MERGED"])
has=any(r.get("kind")=="new_app" for r in rows)
print("1" if has else "0")
')
if [ "$HAS_NEW_APP" = "1" ]; then
  wake "${COUNT} new request(s) from __APP_TITLE__ (includes new-app)" "$PAYLOAD"
else
  wake "${COUNT} new feedback note(s) from __APP_TITLE__" "$PAYLOAD"
fi
