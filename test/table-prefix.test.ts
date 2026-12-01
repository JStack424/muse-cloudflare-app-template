/**
 * Cross-app bleed guard (two-shared-database world).
 *
 * In the consolidated world every worker shares the same physical databases,
 * so the ONLY thing separating App A from App B is that every SQL statement
 * the worker can emit references tables inside its own full-slug prefix.
 * These tests:
 *   1. pin the TABLE_PREFIX validation rules,
 *   2. sweep every action handler with a recording D1 and assert that every
 *      table identifier in every emitted statement starts with the given
 *      prefix — never a bare `feedback`, never another app's name.
 */
import { describe, test, expect, beforeAll } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { actionHandlers } from "../worker/src/index";
import { resolveTablePrefix, requestsDb, tables } from "../worker/src/dbnames";

const PREFIX = "zzz_test_";

class RecordingD1 {
  sqlLog: string[] = [];
  private db: Database;
  constructor(db: Database) { this.db = db; }
  prepare(sql: string) {
    this.sqlLog.push(sql);
    const db = this.db;
    const stmt = {
      params: [] as any[],
      bind(...params: any[]) { this.params = params; return this; },
      async all() {
        const s = db.prepare(sql);
        const results = this.params.length ? s.all(...this.params) : s.all();
        return { results };
      },
      async run() {
        const res = this.params.length ? db.run(sql, this.params as any) : db.run(sql);
        return { success: true, meta: { changes: (res as any).changes ?? 0 } };
      },
    };
    return stmt;
  }
}

let rec: RecordingD1;
const prefixedEnv = () => ({
  DB: rec as any,          // simulates the app-data binding (unused until data tables exist)
  REQUESTS_DB: rec as any, // simulates the requests binding
  TABLE_PREFIX: PREFIX,
  ASSETS: { fetch: async () => new Response("asset-fallback") } as any,
});

beforeAll(() => {
  const db = new Database(":memory:");
  const schema = readFileSync(new URL("../db/schema.sql", import.meta.url).pathname, "utf8")
    .replaceAll("{{TABLE_PREFIX}}", PREFIX);
  db.exec(schema);
  // The launcher schema creates the new-app table inside LAUNCHER-ONLY
  // markers; clones strip it, but the worker keeps the new-app handlers with
  // missing-table tolerance. Provision the table here so the sweep still
  // verifies the handlers' emitted SQL prefixes in clones instead of
  // throwing "no such table" before the assertions run.
  db.exec(`CREATE TABLE IF NOT EXISTS ${PREFIX}new_app_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    app_title TEXT,
    created_at INTEGER NOT NULL,
    status TEXT,
    last_updated INTEGER,
    status_changed_at INTEGER,
    who TEXT,
    blocked_reason TEXT,
    progress TEXT
  )`);
  rec = new RecordingD1(db);
});

describe("TABLE_PREFIX validation", () => {
  test("accepts empty (per-app world) and full-slug prefixes", () => {
    expect(resolveTablePrefix(undefined)).toBe("");
    expect(resolveTablePrefix(null)).toBe("");
    expect(resolveTablePrefix("")).toBe("");
    expect(resolveTablePrefix("  ")).toBe("");
    expect(resolveTablePrefix("ice_cream_boys_")).toBe("ice_cream_boys_");
    expect(resolveTablePrefix("nearby_menus_")).toBe("nearby_menus_");
    expect(resolveTablePrefix("a_")).toBe("a_");
  });

  test("rejects acronyms without trailing underscore, hyphens, caps, dirt", () => {
    for (const bad of ["icb", "ice_cream_boys", "Ice_Cream_Boys_", "ice-cream-boys_",
      "-icb_", "1bad_", "x_very_very_very_very_very_very_very_long_", "a b_", "a;", "a__~_"]) {
      expect(() => resolveTablePrefix(bad)).toThrow();
    }
  });

  test("tables() builds full-slug names, bare in per-app world", () => {
    expect(tables({ TABLE_PREFIX: "ice_cream_boys_" }).feedback).toBe("ice_cream_boys_feedback");
    expect(tables({ TABLE_PREFIX: "ice_cream_boys_" }).newAppRequests).toBe("ice_cream_boys_new_app_requests");
    expect(tables({}).feedback).toBe("feedback");
  });

  test("requestsDb prefers shared binding, falls back, fails loud", () => {
    const a = {} as any, b = {} as any;
    expect(requestsDb({ REQUESTS_DB: a, DB: b })).toBe(a);
    expect(requestsDb({ DB: b })).toBe(b);
    expect(() => requestsDb({})).toThrow();
  });
});

describe("no emitted SQL escapes its prefix", () => {
  test("full handler sweep", async () => {
    const ctx = { who: "owner" };
    // Exercise every SQL-capable handler.
    await actionHandlers.submitFeedback(prefixedEnv(), { text: "prefix bleed probe" }, ctx);
    await actionHandlers.feedbackStatus(prefixedEnv(), {}, ctx);
    const listed = await actionHandlers.feedbackStatus(prefixedEnv(), {}, ctx);
    const id = listed.results[0]?.id;
    expect(id).toBeGreaterThan(0);
    await actionHandlers.editFeedback(prefixedEnv(), { id, text: "edited probe" }, ctx);
    await actionHandlers.cancelFeedback(prefixedEnv(), { id: 999999 }, ctx).catch(() => {});
    await actionHandlers.listChangelog(prefixedEnv(), { limit: 5 }, ctx);
    // Launcher-only handlers may be stripped from clones — sweep them if present.
    if ((actionHandlers as any).submitNewAppRequest) {
      await (actionHandlers as any).submitNewAppRequest(prefixedEnv(), { text: "probe app", app_title: "Probe" }, ctx);
      await (actionHandlers as any).newAppRequestStatus(prefixedEnv(), {}, ctx);
    }

    expect(rec.sqlLog.length).toBeGreaterThanOrEqual(6);

    const identRe = /\b(?:INTO|FROM|UPDATE|JOIN|DELETE\s+FROM)\s+([A-Za-z_][A-Za-z0-9_]*)/g;
    const idents: string[] = [];
    for (const sql of rec.sqlLog) {
      identRe.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = identRe.exec(sql))) idents.push(m[1]!);
    }
    expect(idents.length).toBeGreaterThanOrEqual(6);
    for (const ident of idents.filter(ident => ident !== "queue_rows")) {
      // every persistent table identifier must live inside THIS app's prefix;
      // queue_rows is the local CTE used to page the unified queue.
      expect(ident.startsWith(PREFIX)).toBe(true);
      // belt + suspenders: never the bare shared names
      expect(["feedback", "new_app_requests"]).not.toContain(ident);
    }
  });

  test("prefixed round-trip works end to end", async () => {
    const ctx = { who: "owner" };
    await actionHandlers.submitFeedback(prefixedEnv(), { text: "round trip" }, ctx);
    const rows = await actionHandlers.feedbackStatus(prefixedEnv(), {}, ctx);
    const mine = rows.results.find((r: any) => r.text === "round trip");
    expect(mine).toBeTruthy();
    expect(mine.status).toBe("submitted");
    await actionHandlers.cancelFeedback(prefixedEnv(), { id: mine.id }, ctx);
    const after = await actionHandlers.feedbackStatus(prefixedEnv(), {}, ctx);
    expect(after.results.find((r: any) => r.text === "round trip")).toBeUndefined();
  });
});
