import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { QUEUE_SECTION_ORDER, sortQueueLanes } from "../client/src/feedback-order";
import { canCancelServerFeedback } from "../client/src/feedback-controls";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const worker = read("worker/src/index.ts");
const watcher = read("templates/feedback-watcher.template.sh");
const prompt = read("templates/feedback-agent-prompt.txt");
const app = read("client/src/App.tsx");
const migration = read("db/feedback-plans-migration.sql");

describe("planning-ahead orchestration contract", () => {
  test("uses a durable app-prefixed plan table and ten-minute hard lease", () => {
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS {{TABLE_PREFIX}}feedback_plans");
    expect(migration).toContain("{{TABLE_PREFIX}}feedback_plans_one_future_idx");
    expect(migration).toContain("state IN ('planning','ready')");
    expect(worker).toContain("now + 600_000");
    expect(worker).toContain("planningStartedAt");
    expect(worker).toContain("plan exceeds 1,000 words");
    expect(prompt).toContain("the clock began when the watcher acquired the lease");
    expect(prompt).toContain("ten-minute hard ceiling");
  });

  test("prioritizes Handoff, then healthy Planning, then immutable Plan ready", () => {
    const handoff = watcher.indexOf("HANDOFF_IDS=");
    const stateMachine = watcher.indexOf("PLANNING-AHEAD STATE MACHINE");
    const healthy = watcher.indexOf("planning lease healthy");
    const ready = watcher.indexOf("plan ready while current build continues");
    const candidates = watcher.indexOf("CANDIDATES=");
    expect(handoff).toBeGreaterThan(-1);
    expect(handoff).toBeLessThan(stateMachine);
    expect(healthy).toBeLessThan(ready);
    expect(ready).toBeLessThan(candidates);
    expect(watcher).toContain('EXPIRED_RETRY" -lt 1');
    expect(watcher).toContain("Planning exceeded the ten-minute hard ceiling.");
  });

  test("keeps planner ownership separate while preserving launcher ownership", () => {
    expect(prompt).toContain("a planner is source-read-only");
    expect(prompt).toContain("Only now does builder ownership exist");
    expect(prompt).toContain("`plan.inflightPlan`");
    expect(worker).toContain("inflightPlan");
    expect(watcher).toContain("write_typed_inflight()");
    expect(watcher).toContain('WATCH_INFLIGHT="$(cat "$STATE_DIR/inflight_feedback_ids"');
    expect(watcher).toContain("launcher new-app in-flight hold + recovery");
    expect(watcher).toContain('write_typed_inflight "" "$NEW_APP_ID"');
    expect(watcher).toContain('"kind":"new_app"');
  });

  test("preserves full text for Planning retries and strips stale owner metadata", () => {
    expect(worker).toContain("CASE WHEN status IN ('planning','plan_ready') THEN text ELSE substr(text,1,80) END AS text");
    expect(watcher).toContain("CASE WHEN status IN ('planning','plan_ready') THEN text ELSE substr(text,1,80) END AS text");
    expect(watcher).toContain('allowed=("id","text","who","app_title","kind","at_utc")');
  });

  test("renders the canonical queue sections and plan details in Queue and History", () => {
    expect(QUEUE_SECTION_ORDER).toEqual(["attention", "progress", "up_next", "later"]);
    const sorted = sortQueueLanes([
      { status: "submitted", createdAt: 1 },
      { status: "plan_ready", createdAt: 2 },
      { status: "in_progress", createdAt: 3 },
      { status: "blocked", createdAt: 4 },
      { status: "planning", createdAt: 5 },
      { status: "needs_permission", createdAt: 6 },
      { status: "handoff", createdAt: 7 },
    ]);
    expect(sorted.map(row => row.status)).toEqual(["blocked", "needs_permission", "in_progress", "handoff", "plan_ready", "planning", "submitted"]);
    for (const label of ["Needs attention", "In progress", "Up next", "Later", "Plan ready", "Planning…", "Plan used"]) expect(app).toContain(label);
    expect(app).toContain("r.plan_summary || r.plan_text");
    expect(canCancelServerFeedback("planning")).toBe(true);
    expect(canCancelServerFeedback("plan_ready")).toBe(true);
    expect(canCancelServerFeedback("in_progress")).toBe(false);
  });

  test("keeps App Template authorization and deploy boundaries", () => {
    expect(worker).not.toContain("requirePipeline(");
    expect(worker).toContain("requireAdmin(ctx)");
    expect(prompt).toContain("deploy only through `./scripts/deploy.sh");
  });

});
