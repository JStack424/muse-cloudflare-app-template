import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";

const schema = readFileSync(new URL("../db/schema.sql", import.meta.url).pathname, "utf8");
const migration = readFileSync(new URL("../db/feedback-queue-index-migration.sql", import.meta.url).pathname, "utf8");
const canceledMigration = readFileSync(new URL("../db/feedback-canceled-index-migration.sql", import.meta.url).pathname, "utf8");

describe("feedback queue status index", () => {
  test("new clones receive the correctly prefixed index and schema replay is safe", () => {
    const db = new Database(":memory:");
    const rendered = schema.replaceAll("{{TABLE_PREFIX}}", "future_clone_");
    db.exec(rendered);
    db.exec(rendered);
    const indexes = db.query("PRAGMA index_list('future_clone_feedback')").all() as Array<{name:string}>;
    expect(indexes.map((x) => x.name)).toContain("future_clone_feedback_queue_idx");
    const cols = db.query("PRAGMA index_info('future_clone_feedback_queue_idx')").all() as Array<{name:string}>;
    expect(cols.map((x) => x.name)).toEqual(["status", "id"]);
  });

  test("schema installs the sparse cancellation index and indexed branches avoid table scans", () => {
    const db = new Database(":memory:");
    db.exec(schema.replaceAll("{{TABLE_PREFIX}}", "snapshot_"));
    const insert = db.prepare("INSERT INTO snapshot_feedback (text,created_at,status,last_updated,summary) VALUES (?,?,'completed',?,?)");
    for (let i = 0; i < 1000; i++) insert.run(`row ${i}`, i, i, i === 2 ? "__feedback_canceled__" : null);
    db.exec("UPDATE snapshot_feedback SET status='seen' WHERE id IN (4,8)");
    const activePlan = db.query("EXPLAIN QUERY PLAN SELECT id,status FROM snapshot_feedback WHERE status IN ('planning','plan_ready','seen','handoff','needs_permission') ORDER BY id DESC").all() as Array<{detail:string}>;
    const canceledPlan = db.query("EXPLAIN QUERY PLAN SELECT id,status FROM snapshot_feedback WHERE summary='__feedback_canceled__' ORDER BY id DESC").all() as Array<{detail:string}>;
    expect(activePlan.map((x) => x.detail).join(" ")).toContain("snapshot_feedback_queue_idx");
    expect(canceledPlan.map((x) => x.detail).join(" ")).toContain("snapshot_feedback_canceled_idx");
  });

  test("durable migration is prefix-rendered and idempotent", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE app_template_feedback (id INTEGER PRIMARY KEY, status TEXT, summary TEXT)");
    const rendered = migration.replaceAll("{{TABLE_PREFIX}}", "app_template_");
    db.exec(rendered);
    db.exec(rendered);
    const cols = db.query("PRAGMA index_info('app_template_feedback_queue_idx')").all() as Array<{name:string}>;
    expect(cols.map((x) => x.name)).toEqual(["status", "id"]);
    expect(migration).not.toContain("LAUNCHER-ONLY");
    db.exec(canceledMigration.replaceAll("{{TABLE_PREFIX}}", "app_template_"));
    db.exec(canceledMigration.replaceAll("{{TABLE_PREFIX}}", "app_template_"));
    const canceled = db.query("SELECT name, sql FROM sqlite_master WHERE type='index' AND name='app_template_feedback_canceled_idx'").get() as {name:string;sql:string};
    expect(canceled.name).toBe("app_template_feedback_canceled_idx");
    expect(canceled.sql).toContain("WHERE summary='__feedback_canceled__'");
    expect(canceledMigration).not.toContain("LAUNCHER-ONLY");
  });
});
