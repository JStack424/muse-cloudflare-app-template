import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { sortQueueLanes, splitQueueSections } from "../client/src/feedback-order";

const read = (path: string) => readFileSync(resolve(import.meta.dir, "..", path), "utf8");

describe("feedback hardening contract", () => {
  test("globally sorts mixed feedback, launcher, and outbox lanes", () => {
    const items = [
      { id: "outbox", status: "outbox", createdAt: 1 },
      { id: "held", status: "blocked", createdAt: 2 },
      { id: "launcher-submitted", status: "submitted", createdAt: 4 },
      { id: "feedback-working", status: "in_progress", createdAt: 9 },
      { id: "feedback-evaluating", status: "batching", createdAt: 3 },
      { id: "permission", status: "needs_permission", createdAt: 5 },
      { id: "feedback-submitted", status: "submitted", createdAt: 2 },
    ];
    expect(sortQueueLanes(items).map(item => item.id)).toEqual([
      "held", "permission", "feedback-working", "feedback-evaluating", "outbox", "feedback-submitted", "launcher-submitted",
    ]);
    const app = read("client/src/App.tsx");
    expect(app).toContain("queueCards.map(card =>");
    expect(app).not.toContain("style={{ order:");
  });

  test("separates Held and Needs permission above every normal queue lane", () => {
    const items = [
      { id: "outbox", status: "outbox", createdAt: 1, stableKey: "outbox:1" },
      { id: "working", status: "in_progress", createdAt: 2, stableKey: "feedback:2" },
      { id: "permission-newer-update", status: "needs_permission", createdAt: 4, stableKey: "feedback:4" },
      { id: "held-oldest", status: "blocked", createdAt: 3, stableKey: "new_app:3" },
      { id: "submitted", status: "submitted", createdAt: 5, stableKey: "feedback:5" },
    ];
    const { attention, normal } = splitQueueSections(items);
    expect(attention.map(item => item.id)).toEqual(["held-oldest", "permission-newer-update"]);
    expect(normal.map(item => item.id)).toEqual(["working", "outbox", "submitted"]);
    expect(new Set([...attention, ...normal].map(item => item.id)).size).toBe(items.length);

    const app = read("client/src/App.tsx");
    expect(app).toContain("Needs attention");
    expect(app).toContain('kind: "section"');
    expect(app).toContain('r.status === "blocked" || r.status === "needs_permission"');
  });

  test("composer has fixed chrome, visible context, and History completion invalidation", () => {
    const app = read("client/src/App.tsx");
    expect(app).toContain("data-composer-modal");
    expect(app).toContain("data-modal-header");
    expect(app).toContain("data-modal-scroll-body");
    expect(app).toContain("data-modal-footer");
    expect(app).toContain("Context that will be sent");
    expect(app).toContain('invalidateQueries({ queryKey: ["changelog"]');
  });

  test("stacked dialogs expose and trap only the topmost modal", () => {
    const modal = read("client/src/modal-shell.tsx");
    expect(modal).toContain('aria-modal={topmost ? "true" : undefined}');
    expect(modal).toContain('aria-hidden={topmost ? undefined : "true"}');
    expect(modal).toContain('event.key === "Escape"');
    expect(modal).toContain('event.key !== "Tab"');
    expect(modal).toContain("previousFocus.current?.focus");
  });

  test("watcher bounds before planning, keeps typed ownership, and reads scoped worktrees", () => {
    const watcher = read("templates/feedback-watcher.template.sh");
    const bounded = watcher.indexOf("Build one bounded candidate window");
    const claim = watcher.indexOf('./scripts/feedback-plan.sh acquire "$CANDIDATE_IDS"');
    expect(bounded).toBeGreaterThan(0);
    expect(claim).toBeGreaterThan(bounded);
    expect(watcher).toContain("[:10]");
    expect(watcher).toContain("FEEDBACK_EXPECT_STATUS=needs_permission FEEDBACK_REQUIRE_CHANGED=1");
    expect(watcher).toContain('feedback-worktree.sh" active');
    expect(watcher).toContain('"read_error":true');
    expect(watcher).toContain("inflight_feedback_ids");
    expect(watcher).toContain("inflight_new_app_ids");
    expect(watcher).toContain("write_typed_inflight()");
    expect(watcher).toContain('write_typed_inflight "" "$NEW_APP_ID"');
    expect(watcher).toContain("RETURNING id");
    expect(watcher).toContain('print(len(d.get("results",[])))');
    expect(watcher).toContain("feedback_recovery");
    expect(watcher).toContain("cleared terminal launcher ownership");
    expect(watcher).toContain(': > "$STATE_DIR/inflight_new_app_ids"');
    const prompt = read("templates/feedback-agent-prompt.txt");
    expect(prompt).toContain("~/hooks/state/__HOOK_ID__/inflight_feedback_ids");
    expect(prompt).toContain("Never create these runtime ownership files in the git repo");
    expect(watcher).toContain('source "$REPO/scripts/wrangler-json.sh"');
    expect(watcher).toContain('source "$HOME/hooks/scripts/lib/wrangler-json.sh"');
    expect(watcher).not.toMatch(/wrangler[^\n]*--json[^\n]*2>&1/);
    expect(watcher).not.toContain('echo "$STALLED_IDS" > "$STATE_DIR/inflight_ids"');
    expect(watcher).toContain("owned-present");
    expect(watcher).not.toContain('>> "$REPO/builds.log"');
    expect(watcher).not.toContain('silent "missing local builder credential"');
    expect(watcher).not.toContain("APP_KEY=changeme");
    expect(watcher).not.toContain("x-app-key: changeme");
    expect(watcher).toContain('log_watcher_err "planner acquire" "$ACQUIRED"');
    for (const script of [
      "scripts/feedback-plan.sh",
      "scripts/feedback-status.sh",
      "scripts/feedback-progress.sh",
      "scripts/feedback-release.sh",
      "scripts/feedback-worktree.sh",
      "scripts/feedback-worker-baton.sh",
    ]) {
      expect(read(script)).not.toMatch(/APP_KEY=.*changeme|APP_KEY:-changeme/);
    }
    expect(read("scripts/feedback-plan.sh")).toContain('APP_KEY="${APP_KEY:-$ADMIN_KEY}"');
    expect(watcher).toContain("PLANNING-AHEAD STATE MACHINE");
    expect(watcher).toContain('WATCH_INFLIGHT="$(cat "$STATE_DIR/inflight_feedback_ids"');
    expect(watcher).not.toContain('echo "$QUEUE_RAW" | python3');
    expect(watcher).toContain('QUEUE_RAW="$QUEUE_RAW" python3');
  });

  test("launcher helpers use guarded atomic writes", () => {
    const progress = read("scripts/new-app-progress.sh");
    const status = read("scripts/new-app-status.sh");
    expect(progress).toContain("json_insert");
    expect(progress).toContain("status IN ('batching','seen')");
    expect(progress).not.toContain("SELECT progress");
    expect(status).toContain("NEW_APP_EXPECT_STATUS");
    expect(status).toContain("NEW_APP_REQUIRE_CHANGED");
    expect(status).toContain("SELECT COUNT(*)");
    expect(progress).toContain("wrangler_json_capture");
    expect(status).toContain("wrangler_json_capture");
    const wranglerJson = read("scripts/wrangler-json.sh");
    expect(wranglerJson).toContain('export PATH="$LATEST_NODE_BIN:$PATH"');
    expect(wranglerJson).toContain('env -u http_proxy -u https_proxy');
    expect(wranglerJson).toContain("Proxy environment variables detected. We'll use your proxy for fetch requests.");
    expect(wranglerJson).toContain("filter_proxy_notice");
    expect(progress).not.toMatch(/wrangler[^\n]*--json[^\n]*2>&1/);
    expect(status).not.toMatch(/wrangler[^\n]*--json[^\n]*2>&1/);
  });

  test("new-app stripping matches standalone markers, not marker text inside tests", () => {
    const newApp = read("scripts/new-app.sh");
    expect(newApp).toContain("marker_re = re.compile(r'^\\s*(?://|--|/\\*|\\{/\\*)");
    expect(newApp).toContain("marker_re.match(line)");
    expect(newApp).not.toContain("has_start = 'LAUNCHER-ONLY-START' in line");
    expect(newApp).toContain("--exclude=inflight_new_app_ids");
    expect(newApp).toContain(': > "$DEST/builds.log"');
  });

  test("expired attachment cursors are cleared and retried once", () => {
    const watcher = read("templates/feedback-watcher.template.sh");
    expect(watcher).toContain("10023|invalid[^[:alnum:]]+cursor");
    expect(watcher).toContain('rm -f "$ATTACHMENT_CURSOR_FILE"');
    expect(watcher).toContain('attachment_cleanup_request ""');
    expect(watcher).toContain('"adminCleanupFeedbackAttachments"');
    expect(watcher.indexOf('attachment_cleanup_request ""')).toBeLessThan(watcher.indexOf('> "$LAST_ATTACHMENT_CLEANUP"'));
  });

  test("attachments use authenticated downloads and bounded orphan retention", () => {
    const worker = read("worker/src/index.ts");
    const api = read("client/src/api.ts");
    expect(worker).toContain('url.pathname.startsWith("/feedback-attachments/")');
    expect(worker).toContain("adminCleanupFeedbackAttachments");
    expect(worker).toContain("30 * 24 * 60 * 60 * 1000");
    expect(api).toContain("downloadFeedbackAttachment");
    expect(api).toContain('headers["x-app-key"]');
  });
});
