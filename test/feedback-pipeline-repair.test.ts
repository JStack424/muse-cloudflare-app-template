import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("feedback worker baton contract", () => {
  test("release checkpoints before its bounded lock without a durable deploy guard", () => {
    const release = read("scripts/feedback-release.sh");
    expect(release).toContain('run_baton prepare-release "$IDS"');
    expect(release).toContain('[[ -x "$MAIN_REPO/scripts/feedback-worker-baton.sh" ]]');
    expect(release).toContain('"$REPO/scripts/feedback-worker-baton.sh" "$@"');
    expect(release).toContain("release-ready checkpoint saved for a fresh worker");
    expect(release).toContain("FEEDBACK_RELEASE_LOCK_WAIT_SECS");
    expect(release).not.toContain("adminAcquireFeedbackDeployGuard");
  });

  test("watcher immediately continues dead or handed-off exact batches", () => {
    const watcher = read("templates/feedback-watcher.template.sh");
    expect(watcher).toContain('BATON_FILE="$STATE_DIR/worker-baton.json"');
    expect(watcher).toContain('"kind":"feedback_baton_recovery"');
    expect(watcher).toContain("worker baton needs immediate continuation");
    expect(watcher).toContain("STALE_MIN=12");
  });

  test("database schema accepts the explicit feedback handoff state", () => {
    const schema = read("db/schema.sql");
    const feedbackSection = schema.slice(
      schema.indexOf("CREATE TABLE IF NOT EXISTS {{TABLE_PREFIX}}feedback"),
      schema.indexOf("CREATE TABLE IF NOT EXISTS {{TABLE_PREFIX}}new_app_requests"),
    );
    expect(feedbackSection).toContain("'handoff'");
    expect(schema).toContain("{{TABLE_PREFIX}}feedback_status_insert");
    expect(schema).toContain("{{TABLE_PREFIX}}feedback_status_update");
    expect(schema.match(/feedback_status_(?:insert|update)[\s\S]*?'handoff'/g)?.length).toBe(2);
  });

  test("baton is process-tied, budgeted, and required by the worker prompt", () => {
    const baton = read("scripts/feedback-worker-baton.sh");
    const prompt = read("templates/feedback-agent-prompt.txt");
    expect(baton).toContain("pid_start_ticks");
    expect(baton).toContain('d["phase"]="release_ready"');
    expect(baton).toContain("FEEDBACK_WORKER_MAX_SECS:-540");
    expect(baton).not.toContain("adminAcquireFeedbackDeployGuard");
    expect(prompt).toContain('feedback-worker-baton.sh serve "$CHOSEN_IDS"');
    expect(prompt).toContain('feedback-worker-baton.sh budget "$CHOSEN_IDS"');
    expect(prompt).toContain("feedback_baton_recovery");
  });
});
