#!/usr/bin/env python3
"""Deterministic build-state watcher for the ice-cream-boys feedback loop.

Reads env vars, writes status.json, appends status transitions to activity.log,
prints a JSON summary {"stalled": [...ids], "open": N} on stdout.
No prompts involved — pure observation of DB rows, repo mtimes, processes, git.
"""
import json
import os
import re
import time
import datetime


def parse_rows(raw):
    try:
        d = json.loads(raw)
        if isinstance(d, list) and d and isinstance(d[0], dict):
            return d[0].get("results") or []
    except Exception:
        pass
    return []


def main():
    rows = parse_rows(os.environ.get("WATCHER_ROWS", ""))
    last_path = os.environ["WATCH_LAST"]
    status_path = os.environ["WATCH_STATUS"]
    act_path = os.environ["WATCH_ACT"]
    stale_min = int(os.environ.get("WATCH_STALE_MIN", "30"))
    edits = os.environ.get("WATCH_EDITS", "").strip()
    procs = os.environ.get("WATCH_PROCS", "").strip()
    dirty = os.environ.get("WATCH_DIRTY", "").strip()

    now = time.time()
    try:
        with open(last_path) as f:
            last = json.load(f)
    except Exception:
        last = {}

    iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    journal_age_raw = os.environ.get("WATCH_JOURNAL_AGE", "").strip()
    journal_fresh = False
    if journal_age_raw:
        try:
            journal_fresh = int(journal_age_raw) <= stale_min * 60
        except ValueError:
            journal_fresh = False
    working = bool(edits) or bool(procs) or journal_fresh
    evidence = []
    if journal_fresh:
        evidence.append("builds.log heartbeat " + journal_age_raw + "s ago (within " + str(stale_min) + "min)")
    elif journal_age_raw:
        evidence.append("builds.log silent for " + str(round(int(journal_age_raw)/60, 1)) + "min")
    if edits:
        evidence.append("recent source edits: " + edits[:160])
    if procs:
        evidence.append("repo processes: " + procs[:160])
    if dirty:
        evidence.append("uncommitted tree: " + dirty[:120])

    transitions, new_last = [], {}
    for r in rows:
        rid = str(r.get("id"))
        st = r.get("status") or "pending"
        new_last[rid] = st
        prev = last.get(rid)
        if prev is None:
            transitions.append(f"[{iso}] #{rid} first-observed status={st}")
        elif prev != st:
            transitions.append(f"[{iso}] #{rid} {prev} -> {st}")
    if transitions:
        with open(act_path, "a") as f:
            for t in transitions:
                f.write(t + "\n")
    with open(last_path, "w") as f:
        json.dump(new_last, f)

    open_rows, stalled = [], []
    for r in rows:
        st = r.get("status") or "pending"
        if st in ("completed", "rejected", "blocked"):
            continue
        # needs_permission: parked by a worker waiting on a user permission
        # grant. Still shows as open, but it is never "stalled" (its worker
        # exited cleanly by design) and never holds the batch gate below.
        # The hook resumes it on a timer by resetting the row to pending.
        quiet_min_raw = (now * 1000 - (r.get("last_updated") or 0)) / 60000
        # clamp negative (future skew) to 0 to avoid ever-stalled bug
        quiet_min = round(max(0, quiet_min_raw), 1)
        entry = {"id": r.get("id"), "status": st, "who": r.get("who"),
                 "quiet_for_min": quiet_min, "text": r.get("text")}
        open_rows.append(entry)
        # Every quiet active row stays eligible for ordinary exact-batch
        # recovery. No database marker may suppress stale recovery indefinitely.
        if st in ("seen", "batching", "finishing") and quiet_min > stale_min and not working:
            stalled.append(entry)

    # In-flight completion check: ids of the batch the last wake handed out.
    # batching is still open — a fast triage stage that must be resolved to seen/pending by the worker.
    # The build behind them counts as DONE when every one of those ids is
    # completed/rejected/blocked (absent from the recent-rows snapshot = done).
    inflight_raw = os.environ.get("WATCH_INFLIGHT", "").strip()
    inflight_ids = [x for x in re.split(r"[\s,]+", inflight_raw) if x.isdigit()]
    status_by_id = {str(r.get("id")): (r.get("status") or "pending") for r in rows}
    unfinished = [
        i for i in inflight_ids
        if status_by_id.get(i) not in (None, "completed", "rejected", "blocked", "needs_permission")
    ]
    inflight_done = bool(inflight_ids) and not unfinished

    status_doc = {
        "checked_at": iso,
        "app": os.environ.get("WATCH_APP", "unknown"),
        "working": working,
        "evidence": evidence,
        "open_rows": open_rows,
        "stalled_ids": [s["id"] for s in stalled],
        "inflight": {"ids": inflight_ids, "done": inflight_done, "unfinished": unfinished} if inflight_ids else None,
    }
    with open(status_path, "w") as f:
        json.dump(status_doc, f, indent=1)
    print(json.dumps({"stalled": [s["id"] for s in stalled], "open": len(open_rows),
                      "inflight_done": inflight_done, "inflight_ids": inflight_ids}))


if __name__ == "__main__":
    main()
