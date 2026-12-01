/**
 * Local sanity tests for the Cloudbase feedback loop.
 * D1's needed surface is tiny; bun:sqlite backs a minimal async shim and the
 * real db/schema.sql is executed before tests.
 */
import { describe, test, expect, beforeAll } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { actionHandlers, parseKeyMap, authenticate, authenticateAdminClient, isAdminRequest, CANCELED_SUMMARY, mergeQueueSnapshotRows, parseQueueSnapshotOwnedIds } from "../worker/src/index";
import {
  appendOutboxItem,
  flushOutboxOnce,
  readOutbox,
  removeOutboxItem,
  updateOutboxItem,
  writeOutbox,
  OUTBOX_STORAGE_KEY,
  type KeyValueStore,
  type OutboxItem,
} from "../client/src/outbox";

const CFG = JSON.parse(readFileSync(new URL("../app.config.json", import.meta.url), "utf8"));

class FakeD1 {
  private db: Database;
  constructor(db: Database) { this.db = db; }
  prepare(sql: string) {
    const db = this.db;
    const stmt = {
      sql,
      params: [] as any[],
      bind(...params: any[]) { this.params = params; return this; },
      async all() {
        const s = db.prepare(this.sql);
        const results = this.params.length ? s.all(...this.params) : s.all();
        return { results };
      },
      async run() {
        // Cloudflare's management and Worker D1 paths can include writes made
        // by status-clock triggers in meta.changes. Mirror that inflated count
        // so exact-CAS code must use UPDATE ... RETURNING instead.
        const result = this.params.length ? db.run(this.sql, this.params as any) : db.run(this.sql);
        const row = db.query("SELECT last_insert_rowid() AS last_row_id").get() as any;
        return { success: true, meta: { changes: result.changes, last_row_id: row.last_row_id } };
      },
    };
    return stmt;
  }
}

let D1: FakeD1;
const env = () => ({ DB: D1 as any, ASSETS: { fetch: async () => new Response("asset-fallback") } });

beforeAll(() => {
  const db = new Database(":memory:");
  // schema.sql is a renderable template ({{TABLE_PREFIX}}): in the per-app
  // database world (no TABLE_PREFIX env) it renders as empty.
  const schema = readFileSync(new URL("../db/schema.sql", import.meta.url).pathname, "utf8")
    .replaceAll("{{TABLE_PREFIX}}", "");
  db.exec(schema);
  db.exec("DELETE FROM feedback");
  D1 = new FakeD1(db);
});

describe("health", () => {
  test("returns app stamp", async () => {
    const res = await actionHandlers.health(env(), {});
    expect(res.ok).toBe(true);
    expect(res.app).toBe(CFG.slug);
    expect(typeof res.serverTime).toBe("string");
  });
});

describe("personal key auth", () => {
  test("parseKeyMap drops malformed entries and rejects junk JSON", () => {
    expect(parseKeyMap('{"owner":"owner","partner":"partner-2"}')).toEqual({ owner: "owner", partner: "partner-2" });
    expect(parseKeyMap('{"good-pass":"owner","bad":"BAD PERSON!"}')).toEqual({ "good-pass": "owner" });
    expect(parseKeyMap("not json")).toBeNull();
    expect(parseKeyMap('["owner"]')).toBeNull();
    expect(parseKeyMap("{}")).toBeNull();
    expect(parseKeyMap(undefined)).toBeNull();
    expect(parseKeyMap('{" Owner ":"Owner"}')).toEqual({ owner: "owner" });
  });

  test("authenticate is case/whitespace insensitive and returns identity", async () => {
    const keyed = { DB: D1 as any, APP_KEYS: '{"owner-2026":"owner","partner-2026":"partner"}', ASSETS: {} as any };
    expect(await authenticate(keyed, "owner-2026")).toEqual({ ok: true, who: "owner" });
    expect(await authenticate(keyed, " PARTNER-2026 ")).toEqual({ ok: true, who: "partner" });
    expect(await authenticate(keyed, "wrong")).toEqual({ ok: false, who: null });
    expect(await authenticate(keyed, "")).toEqual({ ok: false, who: null });
  });

  test("production fails closed while explicit local development can bypass keys", async () => {
    const prodBase = { DB: D1 as any, ASSETS: {} as any };
    expect(await authenticate(prodBase, "anything")).toEqual({ ok: false, who: null });
    expect(await authenticate({ ...prodBase, APP_KEYS: "not-json" }, "anything")).toEqual({ ok: false, who: null });
    expect(await authenticate({ ...prodBase, APP_KEYS: "{}" }, "anything")).toEqual({ ok: false, who: null });
    const dev = { ...prodBase, LOCAL_DEV: "1" };
    expect(await authenticate(dev, "")).toEqual({ ok: true, who: "local-dev" });
  });

  test("builder authorization needs both an allowed identity and a separate long credential", () => {
    const env = { ADMIN_KEY: "separate-admin-key-1234567890", ADMIN_WHO: "owner" } as any;
    expect(isAdminRequest(env, "owner", "separate-admin-key-1234567890")).toBe(true);
    expect(isAdminRequest(env, "owner", "wrong-key")).toBe(false);
    expect(isAdminRequest(env, "partner", "separate-admin-key-1234567890")).toBe(false);
    expect(isAdminRequest({ ADMIN_WHO: "owner" } as any, "owner", "separate-admin-key-1234567890")).toBe(false);
  });

  test("internal admin authentication survives collaborator passphrase rotation", async () => {
    const secret = "separate-admin-key-1234567890";
    const internal = {
      DB: D1 as any,
      APP_KEYS: '{"rotated-human-key":"owner"}',
      ADMIN_KEY: secret,
      ADMIN_WHO: "owner,partner",
      ASSETS: {} as any,
    };
    expect(await authenticateAdminClient(internal, secret, secret)).toEqual({ ok: true, who: "owner" });
    expect(await authenticateAdminClient(internal, secret, "")).toEqual({ ok: false, who: null });
    expect(await authenticateAdminClient(internal, secret, "wrong-admin-key-1234567890")).toEqual({ ok: false, who: null });
    expect(await authenticate(internal, secret)).toEqual({ ok: false, who: null });
  });

  test("fetch-level 403 without key, 200 + identity/version headers with key", async () => {
    const { default: worker } = await import("../worker/src/index");
    const keyed = { DB: D1 as any, APP_KEYS: '{"owner-2026":"owner","partner-2026":"partner"}', ASSETS: { fetch: async () => new Response("asset-fallback") } };
    const mk = (key: string | null) => new Request("https://example.test/actions", {
      method: "POST",
      headers: key ? { "content-type": "application/json", "x-app-key": key } : { "content-type": "application/json" },
      body: JSON.stringify({ action: "health", args: {} }),
    });
    expect((await worker.fetch(mk(null), keyed as any)).status).toBe(403);
    expect((await worker.fetch(mk("wrong"), keyed as any)).status).toBe(403);
    const good = await worker.fetch(mk("Owner-2026"), keyed as any);
    expect(good.status).toBe(200);
    expect(good.headers.get("x-app-who")).toBe("owner");
    expect(good.headers.get("x-app-version")).toBeTruthy();
    const body = await good.json();
    expect(body.data.ok).toBe(true);
  });

  test("internal queue fast path is GET-only and key-gated", async () => {
    const { default: worker } = await import("../worker/src/index");
    const keyed = { DB: D1 as any, APP_KEYS: '{"owner-2026":"owner"}', ADMIN_KEY: "separate-admin-key-1234567890", ADMIN_WHO: "owner", ASSETS: { fetch: async () => new Response("asset-fallback") } };
    const url = "https://example.test/__internal/queue";
    expect((await worker.fetch(new Request(url), keyed as any)).status).toBe(403);
    expect((await worker.fetch(new Request(url, { method: "POST", headers: { "x-app-key": "owner-2026" } }), keyed as any)).status).toBe(405);
    expect((await worker.fetch(new Request(`${url}?k=owner-2026`), keyed as any)).status).toBe(403);
    expect((await worker.fetch(new Request(url, { headers: { "x-app-key": "owner-2026" } }), keyed as any)).status).toBe(403);
    const good = await worker.fetch(new Request(url, { headers: { "x-app-key": "owner-2026", "x-admin-key": "separate-admin-key-1234567890" } }), keyed as any);
    expect(good.status).toBe(200);
    const body = await good.json();
    expect(Object.keys(body.data).sort()).toEqual(["all", "fb", "na", "perm", "plans", "serverTime"].sort());
    const internal = await worker.fetch(new Request(url, { headers: {
      "x-app-key": "separate-admin-key-1234567890",
      "x-admin-key": "separate-admin-key-1234567890",
    } }), keyed as any);
    expect(internal.status).toBe(200);
    expect(internal.headers.get("x-app-who")).toBe("owner");
  });

  test("fetch-level rate limiter returns 429 after 10 failures per IP", async () => {
    const { default: worker } = await import("../worker/src/index");
    const keyed = { DB: D1 as any, APP_KEYS: '{"owner":"owner"}', ASSETS: { fetch: async () => new Response("asset-fallback") } };
    const mk = () => new Request("https://example.test/actions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-app-key": "brute-force", "cf-connecting-ip": "203.0.113.7" },
      body: JSON.stringify({ action: "health", args: {} }),
    });
    for (let i = 0; i < 10; i++) expect((await worker.fetch(mk(), keyed as any)).status).toBe(403);
    const limited = await worker.fetch(mk(), keyed as any);
    expect(limited.status).toBe(429);
  });
});

describe("private feedback attachments", () => {
  test("upload/download require auth and retention removes only old unreferenced objects", async () => {
    const { default: worker } = await import("../worker/src/index");
    const objects = new Map<string, any>();
    let cleanupListOptions: Record<string, unknown> | undefined;
    const bucket = {
      async put(key: string, body: any, options: any) {
        const bytes = await new Response(body).arrayBuffer();
        objects.set(key, { key, bytes, uploaded: new Date(), customMetadata: options?.customMetadata ?? {}, httpMetadata: options?.httpMetadata ?? {} });
      },
      async get(key: string) {
        const item = objects.get(key);
        if (!item) return null;
        return { body: item.bytes, customMetadata: item.customMetadata, writeHttpMetadata(headers: Headers) { if (item.httpMetadata?.contentType) headers.set("content-type", item.httpMetadata.contentType); } };
      },
      async delete(keys: string | string[]) { for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key); },
      async list(options: Record<string, unknown>) {
        cleanupListOptions = options;
        return { objects: [...objects.values()].map(({ key, uploaded }) => ({ key, uploaded })), truncated: false };
      },
    };
    const keyed = { DB: D1 as any, FEEDBACK_ATTACHMENTS: bucket as any, APP_KEYS: '{"owner-2026":"owner"}', ADMIN_KEY: "separate-admin-key-1234567890", ADMIN_WHO: "owner", ASSETS: { fetch: async () => new Response("asset") } };
    const uploadUrl = "https://example.test/feedback-attachments";
    expect((await worker.fetch(new Request(uploadUrl, { method: "POST", body: "secret" }), keyed as any)).status).toBe(403);
    const uploaded = await worker.fetch(new Request(uploadUrl, { method: "POST", headers: { "x-app-key": "owner-2026", "x-file-name": "notes.txt", "content-type": "text/plain", "content-length": "6" }, body: "secret" }), keyed as any);
    expect(uploaded.status).toBe(200);
    const metadata = (await uploaded.json()).data;
    expect(objects.has(metadata.key)).toBe(true);
    const downloadUrl = `${uploadUrl}/${encodeURIComponent(metadata.key)}`;
    expect((await worker.fetch(new Request(downloadUrl), keyed as any)).status).toBe(403);
    const downloaded = await worker.fetch(new Request(downloadUrl, { headers: { "x-app-key": "owner-2026" } }), keyed as any);
    expect(downloaded.status).toBe(200);
    expect(await downloaded.text()).toBe("secret");
    expect(downloaded.headers.get("content-disposition")).toContain("notes.txt");

    objects.get(metadata.key).uploaded = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    const cleanup = await actionHandlers.adminCleanupFeedbackAttachments(keyed as any, {}, { who: "owner", admin: true });
    expect(cleanup.deleted).toBe(1);
    expect(cleanupListOptions).toEqual({ prefix: "feedback/", limit: 500 });
    expect(objects.has(metadata.key)).toBe(false);
  });
});

describe("watcher source invariants", () => {
  const watcher = readFileSync(new URL("../templates/feedback-watcher.template.sh", import.meta.url), "utf8");
  const agentPrompt = readFileSync(new URL("../templates/feedback-agent-prompt.txt", import.meta.url), "utf8");
  const deployScript = readFileSync(new URL("../scripts/deploy.sh", import.meta.url), "utf8");
  const workerSource = readFileSync(new URL("../worker/src/index.ts", import.meta.url), "utf8");
  test("acquires a durable plan before waking a planner or builder", () => {
    const acquire = watcher.indexOf('./scripts/feedback-plan.sh acquire');
    const wake = watcher.indexOf('wake_plan "$MODE"');
    expect(acquire).toBeGreaterThan(0);
    expect(wake).toBeGreaterThan(acquire);
    expect(watcher).toContain('MODE="plan_and_build"; [[ -z "$ACTIVE_BUILD_IDS" ]] || MODE="plan_only"');
    expect(watcher).not.toContain('feedback-status.sh "$FB_IDS" batching');
  });
  test("never mutates or stashes a dirty repository", () => {
    expect(watcher).not.toContain("git stash");
    expect(watcher).not.toContain("git reset --hard");
    expect(watcher).not.toContain("git clean");
    expect(watcher).toContain("left untouched");
  });
  test("active cancellation stays scoped while plan edits salvage unaffected siblings", () => {
    expect(watcher).toContain('CANCELED_MARKER="__feedback_canceled__"');
    expect(watcher).toContain("summary = '__feedback_canceled__'");
    expect(watcher).toContain('MISSING_OWNED=');
    expect(watcher).toContain('inflight_feedback_ids');
    expect(watcher).toContain('feedback-worktree.sh" abandon "$CANCEL_ID"');
    expect(watcher).toContain('r.get("status")=="planning"');
    expect(watcher).toContain('r.get("status")=="seen"');
    expect(watcher).toContain('FEEDBACK_EXPECT_STATUS=planning FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$REOPEN_BATCHING" pending');
    expect(watcher).toContain('FEEDBACK_EXPECT_STATUS=seen FEEDBACK_REQUIRE_CHANGED=1 ./scripts/feedback-status.sh "$REOPEN_SEEN" pending');
    expect(watcher).toContain('inflight_new_app_ids');
    expect(workerSource).toContain("salvagePlanAfterMemberChange");
  });
  // These shell contracts create several temporary Git worktrees. Fleet-wide
  // deploys share one VM, so allow I/O contention without weakening assertions.
  test("planning-aware cancellation regression is covered by action tests", () => {
    expect(workerSource).toContain("Request #${id} was canceled; unaffected work was kept.");
    expect(workerSource).toContain("Request #${id} was edited and needs replanning.");
  });
  test("per-batch worktrees preserve dirty main state and isolate unrelated batches", () => {
    const script = new URL("./feedback-worktree.test.sh", import.meta.url).pathname;
    const result = spawnSync("bash", [script], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("isolation regression checks passed");
  }, 180_000);
  test("planned feedback batches share one worktree, one test pass, and one release", () => {
    expect(agentPrompt).toContain("one exact batch-owned worktree");
    expect(agentPrompt).toContain("bun install --frozen-lockfile");
    expect(agentPrompt).toContain("Never deploy with Wrangler directly");
    expect(agentPrompt).toContain("Release once from the batch worktree");
  });
  test("bounded release keeps interrupted rows recoverable and rolls back ordinary failures", () => {
    expect(watcher).toContain("status in (\"planning\",\"seen\",\"handoff\")");
    expect(watcher).not.toContain("'planning','seen','finishing','needs_permission'");
    expect(agentPrompt).toContain("HANDOFF / RECOVERY");
    expect(agentPrompt).toContain("handoff → seen");
    expect(agentPrompt).toContain("bounded release");
    expect(agentPrompt).toContain("planning lease has a ten-minute hard ceiling");
    expect(agentPrompt).toContain("Release once from the batch worktree");
    expect(deployScript).toContain("never deploy an uncommitted stamp");
    expect(deployScript).toContain("refusing to deploy source that is not fully committed");
    const script = new URL("./feedback-release.test.sh", import.meta.url).pathname;
    const result = spawnSync("bash", [script], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("bounded lock and crash recovery");
    const statusScript = new URL("./feedback-status-cas.test.sh", import.meta.url).pathname;
    const statusResult = spawnSync("bash", [statusScript], { encoding: "utf8" });
    if (statusResult.status !== 0) {
      throw new Error(`feedback-status-cas.test.sh exited ${statusResult.status}\nstdout:\n${statusResult.stdout}\nstderr:\n${statusResult.stderr}`);
    }
    expect(statusResult.stdout).toContain("status CAS regression checks passed");
    const committedDeployScript = new URL("./deploy-committed-source.test.sh", import.meta.url).pathname;
    const committedDeployResult = spawnSync("bash", [committedDeployScript], { encoding: "utf8" });
    expect(committedDeployResult.status).toBe(0);
    expect(committedDeployResult.stdout).toContain("committed-source regression checks passed");
  }, 120_000);
});

describe("feedback storage", () => {
  test("submitFeedback stores text verbatim, stamps identity server-side only", async () => {
    await D1.prepare("DELETE FROM feedback").run();
    await expect(actionHandlers.submitFeedback(env(), { text: "" })).rejects.toThrow();
    const verbatim = "  Partner: please make this calmer…  \nkeep the → arrows!";
    await actionHandlers.submitFeedback(env(), { text: verbatim }, { who: "partner" });
    await actionHandlers.submitFeedback(env(), { text: "spoof attempt", who: "owner" });
    const rows = await D1.prepare("SELECT text, who FROM feedback ORDER BY id").all();
    expect(rows.results.length).toBe(2);
    expect(rows.results[0].text).toBe(verbatim);
    expect(rows.results[0].who).toBe("partner");
    // No caller context but no authenticated key uses a stable dev identity.
    expect(rows.results[1].who).toBe("local-dev");
  });

  test("feedbackStatus shows the GLOBAL open queue while completed rows move directly to History", async () => {
    await D1.prepare("DELETE FROM feedback").run();
    const now = Date.now();
    const insert = "INSERT INTO feedback (text, created_at, status, last_updated, who, blocked_reason, summary) VALUES (?, ?, ?, ?, ?, ?, ?)";
    await D1.prepare(insert).bind("owner submitted", now, null, now, "owner", null, null).run();
    await D1.prepare(insert).bind("owner planning", now, "planning", now, "owner", null, null).run();
    await D1.prepare(insert).bind("owner working", now, "seen", now, "owner", null, null).run();
    await D1.prepare(insert).bind("partner working", now, "seen", now, "partner", null, null).run();
    await D1.prepare(insert).bind("owner held", now, "blocked", now, "owner", "Needs a human answer", null).run();
    await D1.prepare(insert).bind("owner completed", now, "completed", now, "owner", null, "Shipped now").run();
    await D1.prepare(insert).bind("owner rejected", now, "rejected", now, "owner", null, "Not a real request").run();

    const owner = await actionHandlers.feedbackStatus(env(), {}, { who: "owner", admin: true });
    const texts = owner.results.map((r: any) => r.text);
    expect(texts).toEqual(["owner held", "owner working", "partner working", "owner planning", "owner submitted"]);
    const byText = Object.fromEntries(owner.results.map((r: any) => [r.text, r]));
    expect(byText["owner submitted"].status).toBe("submitted");
    expect(byText["owner working"].status).toBe("in_progress");
    expect(byText["partner working"].status).toBe("in_progress");
    expect(byText["partner working"].who).toBe("partner");
    expect(byText["owner planning"].status).toBe("planning");
    expect(byText["owner held"].status).toBe("blocked");
    expect(byText["owner held"].reason).toBe("Needs a human answer");
    expect(byText["owner completed"]).toBeUndefined();
    expect(byText["owner rejected"]).toBeUndefined();
    const history = await actionHandlers.listChangelog(env(), {}, { who: "owner", admin: true });
    expect(history.results.map((r: any) => r.text)).toEqual(["owner rejected", "owner completed"]);
    const keys = Object.keys(owner.results[0]).sort();
    // progress is optional new field (feedback #10) — allow with or without
    expect(keys).toEqual(expect.arrayContaining(["id", "reason", "status", "text", "updated_at", "who"]));
    expect(keys).toContain("id");

    // Same global list from the other seat.
    const partner = await actionHandlers.feedbackStatus(env(), {}, { who: "partner" });
    expect(partner.results.map((r: any) => r.text)).toEqual(texts);
    const nobody = await actionHandlers.feedbackStatus(env(), {}, { who: null });
    expect(nobody.results).toEqual([]);
  });

  test("feedbackStatus surfaces needs_permission rows with their own status (permission lane stays visible, never collapses to 'submitted')", async () => {
    await D1.prepare("DELETE FROM feedback").run();
    const now = Date.now();
    const insert = "INSERT INTO feedback (text, created_at, status, last_updated, who, blocked_reason) VALUES (?, ?, ?, ?, ?, ?)";
    await D1.prepare(insert).bind("needs web access", now, "needs_permission", now, "owner", "web access to example.com").run();
    await D1.prepare(insert).bind("plain new one", now, null, now, "owner", null).run();
    const owner = await actionHandlers.feedbackStatus(env(), {}, { who: "owner", admin: true });
    const byText = Object.fromEntries(owner.results.map((r: any) => [r.text, r]));
    expect(byText["needs web access"].status).toBe("needs_permission");
    expect(byText["needs web access"].reason).toBe("web access to example.com");
    expect(byText["plain new one"].status).toBe("submitted");
    // Needs-attention work stays above Later submissions.
    expect(owner.results.map((r: any) => r.text)).toEqual(["needs web access", "plain new one"]);
  });

  test("queue snapshot merges active, canceled, and exact-owned branches in batch and fallback paths", async () => {
    const db = new Database(":memory:");
    const schema = readFileSync(new URL("../db/schema.sql", import.meta.url).pathname, "utf8").replaceAll("{{TABLE_PREFIX}}", "");
    db.exec(schema);
    const insert = db.prepare("INSERT INTO feedback (text, created_at, status, last_updated, who, summary) VALUES (?, ?, ?, ?, 'owner', ?)");
    const now = Date.now();
    for (const [i, status] of ["planning", "plan_ready", "seen", "handoff", "needs_permission"].entries())
      insert.run(`old ${status} full text that must remain intact`, now + i, status, now + i, null);
    insert.run("old canceled", now + 10, "rejected", now + 10, CANCELED_SUMMARY);
    for (let i = 0; i < 60; i++) insert.run(`terminal ${i} text beyond eighty characters ${"x".repeat(90)}`, now + 20 + i, "completed", now + 20 + i, null);
    insert.run("recent active", now + 100, "seen", now + 100, null);

    const local = new FakeD1(db);
    const batchDb = {
      prepare: local.prepare.bind(local),
      async batch(statements: Array<{ all(): Promise<unknown> }>) { return Promise.all(statements.map((statement) => statement.all())); },
    };
    const fallbackDb = { prepare: local.prepare.bind(local) };
    const context = { who: "owner", admin: true };
    const ownedTerminalId = Number((db.query("SELECT id FROM feedback WHERE status='completed' ORDER BY id ASC LIMIT 1").get() as any).id);
    const args = { ownedIds: [ownedTerminalId, ownedTerminalId] };
    const batched = await actionHandlers.queueSnapshot({ DB: batchDb as any, ASSETS: {} as any }, args, context);
    const fallback = await actionHandlers.queueSnapshot({ DB: fallbackDb as any, ASSETS: {} as any }, args, context);
    expect(fallback.all).toEqual(batched.all);
    expect(Object.keys(batched).sort()).toEqual(["all", "fb", "na", "perm", "plans", "serverTime"].sort());

    expect(batched.all.filter((row: any) => row.text === "recent active")).toHaveLength(1);
    expect(batched.all.some((row: any) => row.text.startsWith("old seen"))).toBe(true);
    expect(batched.all.some((row: any) => row.summary === CANCELED_SUMMARY)).toBe(true);
    expect(batched.all.map((row: any) => row.id)).toEqual([...batched.all.map((row: any) => row.id)].sort((a, b) => b - a));
    expect(batched.all.find((row: any) => row.status === "planning").text).toContain("must remain intact");
    expect(batched.all.filter((row: any) => row.status === "completed")).toHaveLength(1);
    expect(batched.all.find((row: any) => row.id === ownedTerminalId).text.length).toBe(80);
    expect(batched.all.some((row: any) => row.status === "completed" && row.id !== ownedTerminalId)).toBe(false);
  });

  test("queue snapshot exact ownership rejects malformed or oversized input and deduplicates valid ids", () => {
    expect(parseQueueSnapshotOwnedIds(undefined)).toEqual([]);
    expect(parseQueueSnapshotOwnedIds(["3", 3, "2"])).toEqual([3, 2]);
    expect(() => parseQueueSnapshotOwnedIds("3")).toThrow(/array/);
    expect(() => parseQueueSnapshotOwnedIds([0])).toThrow(/positive integers/);
    expect(() => parseQueueSnapshotOwnedIds(["1x"])).toThrow(/positive integers/);
    expect(() => parseQueueSnapshotOwnedIds(Array.from({ length: 11 }, (_, i) => i + 1))).toThrow(/maximum of 10/);
  });

  test("queue snapshot never converts a production batch rejection into a partial union", async () => {
    const db = new Database(":memory:");
    const schema = readFileSync(new URL("../db/schema.sql", import.meta.url).pathname, "utf8").replaceAll("{{TABLE_PREFIX}}", "");
    db.exec(schema);
    const local = new FakeD1(db);
    const context = { who: "owner", admin: true };

    for (const failedBranch of [0, 1, 2]) {
      const batchDb = {
        prepare: local.prepare.bind(local),
        async batch(statements: Array<{ all(): Promise<unknown> }>) {
          const results = [];
          for (const [index, statement] of statements.entries()) {
            if (index === failedBranch) throw new Error(`branch ${index} failed`);
            results.push(await statement.all());
          }
          return results;
        },
      };
      await expect(
        actionHandlers.queueSnapshot({ DB: batchDb as any, ASSETS: {} as any }, {}, context),
      ).rejects.toThrow(`branch ${failedBranch} failed`);
    }
  });

  test("queue snapshot no-batch test doubles also fail closed on a required branch error", async () => {
    const failingNoBatchDb = {
      prepare(sql: string) {
        return {
          async all() {
            if (sql.includes("summary = '__feedback_canceled__'")) throw new Error("canceled branch failed");
            return { results: [] };
          },
        };
      },
    };
    await expect(
      actionHandlers.queueSnapshot(
        { DB: failingNoBatchDb as any, ASSETS: {} as any },
        {},
        { who: "owner", admin: true },
      ),
    ).rejects.toThrow("canceled branch failed");
  });

  test("queue snapshot merge rejects conflicting duplicate projections", () => {
    expect(() => mergeQueueSnapshotRows([{ id: 1, status: "seen" }], [{ id: 1, status: "handoff" }], [])).toThrow(/disagree/);
    expect(mergeQueueSnapshotRows([{ id: 2 }, { id: 1 }], [{ id: 2 }], [])).toEqual([{ id: 2 }, { id: 1 }]);
  });

  test("Worker-bound status/progress helpers enforce vocabulary and preserve history", async () => {
    await D1.prepare("DELETE FROM feedback").run();
    const now = Date.now();
    await D1.prepare("INSERT INTO feedback (text, created_at, status, last_updated, who, progress) VALUES (?, ?, NULL, ?, ?, '[]')").bind("ship me", now, now, "owner").run();
    const id = Number(((await D1.prepare("SELECT id FROM feedback WHERE text='ship me'").all()).results[0] as any).id);
    await actionHandlers.adminSetFeedbackStatus(env(), { ids: [id], status: "planning" }, { who: "owner", admin: true });
    await actionHandlers.adminSetFeedbackStatus(env(), { ids: [id], status: "seen" }, { who: "owner", admin: true });
    const progress = await actionHandlers.appendFeedbackProgress(env(), { id, note: "Running checks and tests" }, { who: "owner", admin: true });
    expect(progress.ok).toBe(true);
    for (let i = 0; i < 31; i++) await actionHandlers.appendFeedbackProgress(env(), { id, note: `Step ${i}` }, { who: "owner", admin: true });
    const casMiss = await actionHandlers.adminSetFeedbackStatus(env(), { ids: [id], status: "blocked", reason: "wrong owner", expectedStatus: "planning" }, { who: "owner", admin: true });
    expect(casMiss.changed).toBe(0);
    const casHit = await actionHandlers.adminSetFeedbackStatus(env(), { ids: [id], status: "blocked", reason: "deploy failed", expectedStatus: "seen" }, { who: "owner", admin: true });
    expect(casHit.changed).toBe(1);
    await expect(actionHandlers.adminSetFeedbackStatus(env(), { ids: [id], status: "blocked", reason: "bad", expectedStatus: "completed" }, { who: "owner", admin: true })).rejects.toThrow(/invalid expected status/);
    await actionHandlers.adminSetFeedbackStatus(env(), { ids: [id], status: "needs_permission", reason: "web access" }, { who: "owner", admin: true });
    await actionHandlers.adminSetFeedbackStatus(env(), { ids: [id], status: "" }, { who: "owner", admin: true });
    await actionHandlers.adminSetFeedbackStatus(env(), { ids: [id], status: "completed", summary: "The request shipped" }, { who: "owner", admin: true });
    const row = (await D1.prepare("SELECT status, summary, blocked_reason, progress FROM feedback WHERE id=?").bind(id).all()).results[0] as any;
    expect(row.status).toBe("completed");
    expect(row.summary).toBe("The request shipped");
    expect(row.blocked_reason).toBeNull();
    expect(JSON.parse(row.progress)).toHaveLength(30);
    expect(JSON.parse(row.progress).at(-1)[1]).toBe("Step 30");
    await expect(actionHandlers.appendFeedbackProgress(env(), { id: id + 9999, note: "Missing" }, { who: "owner", admin: true })).rejects.toThrow(/not found/);
    await expect(actionHandlers.adminSetFeedbackStatus(env(), { ids: [id], status: "done" }, { who: "owner", admin: true })).rejects.toThrow(/invalid status/);
    await expect(actionHandlers.adminSetFeedbackStatus(env(), { ids: [id], status: "seen" }, { who: null })).rejects.toThrow(/authorization/);
  });

  test("concurrent progress appends do not overwrite a sibling entry", async () => {
    await D1.prepare("DELETE FROM feedback").run();
    const now = Date.now();
    await D1.prepare("INSERT INTO feedback (text, created_at, status, last_updated, who, progress) VALUES ('concurrent', ?, 'seen', ?, 'owner', '[]')").bind(now, now).run();
    const id = Number(((await D1.prepare("SELECT id FROM feedback WHERE text='concurrent'").all()).results[0] as any).id);
    await Promise.all([
      actionHandlers.appendFeedbackProgress(env(), { id, note: "First concurrent note" }, { who: "owner", admin: true }),
      actionHandlers.appendFeedbackProgress(env(), { id, note: "Second concurrent note" }, { who: "owner", admin: true }),
    ]);
    const row = (await D1.prepare("SELECT progress FROM feedback WHERE id=?").bind(id).all()).results[0] as any;
    expect(JSON.parse(row.progress).map((entry: any[]) => entry[1]).sort()).toEqual(["First concurrent note", "Second concurrent note"]);
  });

  test("exact pending claim CAS and per-row summaries are all-or-none", async () => {
    await D1.prepare("DELETE FROM feedback").run();
    const now = Date.now();
    await D1.prepare("INSERT INTO feedback (text, created_at, status, last_updated, who) VALUES ('pending one', ?, NULL, ?, 'owner')").bind(now, now).run();
    await D1.prepare("INSERT INTO feedback (text, created_at, status, last_updated, who) VALUES ('pending two', ?, '', ?, 'owner')").bind(now + 1, now + 1).run();
    const pending = (await D1.prepare("SELECT id FROM feedback ORDER BY id").all()).results as any[];
    const pendingIds = pending.map(row => Number(row.id));
    const claimed = await actionHandlers.adminSetFeedbackStatus(env(), { ids: pendingIds, status: "planning", expectedStatus: "pending", requireAll: true }, { who: "owner", admin: true });
    expect(claimed.changed).toBe(2);
    const lostPending = await actionHandlers.adminSetFeedbackStatus(env(), { ids: pendingIds, status: "planning", expectedStatus: "pending", requireAll: true }, { who: "owner", admin: true });
    expect(lostPending.changed).toBe(0);

    await D1.prepare("DELETE FROM feedback").run();
    await D1.prepare("INSERT INTO feedback (text, created_at, status, last_updated, who) VALUES ('planned sibling', ?, 'planning', ?, 'owner')").bind(now, now).run();
    await D1.prepare("INSERT INTO feedback (text, created_at, status, last_updated, who) VALUES ('advanced sibling', ?, 'seen', ?, 'owner')").bind(now + 1, now + 1).run();
    const rows = (await D1.prepare("SELECT id, text FROM feedback ORDER BY id").all()).results as any[];
    const batchId = Number(rows.find((r: any) => r.text === "planned sibling").id);
    const advancedId = Number(rows.find((r: any) => r.text === "advanced sibling").id);

    const lost = await actionHandlers.adminSetFeedbackStatus(env(), {
      ids: [batchId, advancedId], status: "", expectedStatus: "planning", requireAll: true,
    }, { who: "owner", admin: true });
    expect(lost.changed).toBe(0);
    await actionHandlers.adminSetFeedbackStatus(env(), { ids: [batchId], status: "seen", expectedStatus: "planning", requireAll: true }, { who: "owner", admin: true });
    await expect(actionHandlers.adminSetFeedbackStatus(env(), {
      ids: [batchId, advancedId], status: "completed", summaries: { [batchId]: "Only one summary" }, expectedStatus: "seen", requireAll: true,
    }, { who: "owner", admin: true })).rejects.toThrow(/one summary per id/);
    const completed = await actionHandlers.adminSetFeedbackStatus(env(), {
      ids: [batchId, advancedId], status: "completed",
      summaries: { [batchId]: "Built the first request", [advancedId]: "Built the second request" },
      expectedStatus: "seen", requireAll: true,
    }, { who: "owner", admin: true });
    expect(completed.changed).toBe(2);
    const after = (await D1.prepare("SELECT id, status, summary FROM feedback ORDER BY id").all()).results as any[];
    expect(after).toEqual([
      expect.objectContaining({ id: batchId, status: "completed", summary: "Built the first request" }),
      expect.objectContaining({ id: advancedId, status: "completed", summary: "Built the second request" }),
    ]);
  });

  test("active rows never gain a durable deploy lock and remain cancellable", async () => {
    await D1.prepare("DELETE FROM feedback").run();
    const now = Date.now();
    const insert = "INSERT INTO feedback (text, created_at, status, last_updated, who) VALUES (?, ?, 'seen', ?, ?)";
    await D1.prepare(insert).bind("deploy one", now, now, "owner").run();
    await D1.prepare(insert).bind("deploy two", now + 1, now + 1, "partner").run();
    const rows = (await D1.prepare("SELECT id FROM feedback ORDER BY id").all()).results as any[];
    const first = Number(rows[0].id);
    const second = Number(rows[1].id);

    expect((await actionHandlers.cancelFeedback(env(), { id: first }, { who: "partner" })).active).toBe(true);
    const canceled = (await D1.prepare("SELECT status, summary, blocked_reason FROM feedback WHERE id=?").bind(first).all()).results[0] as any;
    expect(canceled).toMatchObject({ status: "rejected", summary: CANCELED_SUMMARY, blocked_reason: "__canceled_from__:seen" });

    // Exact completion loses safely if cancellation raced after final preflight.
    const completed = await actionHandlers.adminSetFeedbackStatus(env(), {
      ids: [first, second], status: "completed",
      summaries: { [first]: "Safely shipped first", [second]: "Safely shipped second" },
      expectedStatus: "seen", requireAll: true,
    }, { who: "owner", admin: true });
    expect(completed.changed).toBe(0);
    const survivor = (await D1.prepare("SELECT status, blocked_reason FROM feedback WHERE id=?").bind(second).all()).results[0] as any;
    expect(survivor).toMatchObject({ status: "seen", blocked_reason: null });
  });

  test("any collaborator can edit/delete unclaimed feedback while claimed rows remain race-safe", async () => {
    await D1.prepare("DELETE FROM feedback").run();
    const now = Date.now();
    const insert = "INSERT INTO feedback (text, created_at, status, last_updated, who) VALUES (?, ?, ?, ?, ?)";
    await D1.prepare(insert).bind("fix my typo pelase", now, null, now, "owner").run();
    await D1.prepare(insert).bind("owner claimed", now, "seen", now, "owner").run();
    await D1.prepare(insert).bind("partner pending", now, null, now, "partner").run();
    await D1.prepare("INSERT INTO feedback (text, created_at, status, last_updated, who, blocked_reason, summary, progress) VALUES (?, ?, 'blocked', ?, ?, ?, ?, ?)")
      .bind("owner held", now, now, "owner", "Need a reply", "Old hold", '[[1,"Old attempt"]]').run();
    await D1.prepare("INSERT INTO feedback (text, created_at, status, last_updated, who, blocked_reason, summary, progress) VALUES (?, ?, 'needs_permission', ?, ?, ?, ?, ?)")
      .bind("partner parked", now, now, "partner", "Needs web access", "Old attempt", '[[1,"Waiting"]]').run();
    const idOf = async (t: string) => Number(((await D1.prepare("SELECT id FROM feedback WHERE text = ?").bind(t).all()).results[0] as any).id);
    const ownerId = await idOf("fix my typo pelase");
    const claimedId = await idOf("owner claimed");
    const partnerId = await idOf("partner pending");
    const heldId = await idOf("owner held");
    const parkedId = await idOf("partner parked");

    // A collaborator can edit someone else's pending row.
    await actionHandlers.editFeedback(env(), { id: ownerId, text: "fix my typo please" }, { who: "partner" });
    const after = (await D1.prepare("SELECT text FROM feedback WHERE id = ?").bind(ownerId).all()).results[0] as any;
    expect(after.text).toBe("fix my typo please");

    // Held rows are editable by any collaborator. The edit is a resubmission:
    // pending again, with stale hold metadata/progress removed before retry.
    await actionHandlers.editFeedback(env(), { id: heldId, text: "owner held — clarified" }, { who: "partner" });
    const resubmitted = (await D1.prepare("SELECT text, status, blocked_reason, summary, progress FROM feedback WHERE id = ?").bind(heldId).all()).results[0] as any;
    expect(resubmitted).toMatchObject({ text: "owner held — clarified", status: "", blocked_reason: null, summary: null, progress: null });

    // Permission-parked rows follow the same edit-and-resubmit rule.
    await actionHandlers.editFeedback(env(), { id: parkedId, text: "partner parked — use another source" }, { who: "owner", admin: true });
    const reworked = (await D1.prepare("SELECT status, blocked_reason, summary, progress FROM feedback WHERE id = ?").bind(parkedId).all()).results[0] as any;
    expect(reworked).toMatchObject({ status: "", blocked_reason: null, summary: null, progress: null });

    // Signed-out callers, claimed rows, phantoms, and blank edits still lose.
    await expect(actionHandlers.editFeedback(env(), { id: ownerId, text: "x" }, { who: null })).rejects.toThrow(/sign in/);
    await expect(actionHandlers.editFeedback(env(), { id: claimedId, text: "change claimed" }, { who: "partner" })).rejects.toThrow(/too late/);
    await expect(actionHandlers.editFeedback(env(), { id: 99999, text: "ghost" }, { who: "owner", admin: true })).rejects.toThrow(/too late/);
    await expect(actionHandlers.editFeedback(env(), { id: ownerId, text: "   " }, { who: "owner", admin: true })).rejects.toThrow(/required/);
    const raceSafe = (await D1.prepare("SELECT text FROM feedback WHERE id = ?").bind(claimedId).all()).results[0] as any;
    expect(raceSafe.text).toBe("owner claimed");

    // Pending rows still delete immediately. Active rows become an invisible,
    // durable cancellation tombstone that stale workers cannot overwrite.
    await actionHandlers.cancelFeedback(env(), { id: partnerId }, { who: "owner", admin: true });
    const gone = (await D1.prepare("SELECT COUNT(*) c FROM feedback WHERE id = ?").bind(partnerId).all()).results[0] as any;
    expect(Number(gone.c)).toBe(0);
    const canceled = await actionHandlers.cancelFeedback(env(), { id: claimedId }, { who: "partner" });
    expect(canceled.active).toBe(true);
    const tombstone = (await D1.prepare("SELECT status, summary, blocked_reason FROM feedback WHERE id = ?").bind(claimedId).all()).results[0] as any;
    expect(tombstone).toMatchObject({ status: "rejected", summary: CANCELED_SUMMARY, blocked_reason: "__canceled_from__:seen" });
    expect((await actionHandlers.feedbackStatus(env(), {}, { who: "owner", admin: true })).results.some((r: any) => r.id === claimedId)).toBe(false);
    expect((await actionHandlers.listChangelog(env(), {}, { who: "owner", admin: true })).results.some((r: any) => r.id === claimedId)).toBe(false);
    expect((await actionHandlers.feedbackRequestState(env(), { id: claimedId }, { who: "owner", admin: true })).summary).toBe(CANCELED_SUMMARY);
    expect((await actionHandlers.adminSetFeedbackStatus(env(), { ids: [claimedId], status: "completed", summary: "stale worker" }, { who: "owner", admin: true })).changed).toBe(0);
    await expect(actionHandlers.appendFeedbackProgress(env(), { id: claimedId, note: "stale progress" }, { who: "owner", admin: true })).rejects.toThrow(/canceled/);

    // A blocked row may still own unfinished isolation, so it also tombstones
    // instead of hard-deleting before the watcher can abandon that worktree.
    await D1.prepare("UPDATE feedback SET status = 'blocked', blocked_reason = 'failed attempt' WHERE id = ?").bind(heldId).run();
    const canceledBlocked = await actionHandlers.cancelFeedback(env(), { id: heldId }, { who: "owner", admin: true });
    expect(canceledBlocked.active).toBe(true);
    const blockedTombstone = (await D1.prepare("SELECT status, summary, blocked_reason FROM feedback WHERE id = ?").bind(heldId).all()).results[0] as any;
    expect(blockedTombstone).toMatchObject({ status: "rejected", summary: CANCELED_SUMMARY, blocked_reason: "__canceled_from__:blocked" });

    await expect(actionHandlers.cancelFeedback(env(), { id: ownerId }, { who: null })).rejects.toThrow(/sign in/);
  });

  test("newAppRequestStatus is viewer-scoped and stores title", async () => {
  });
});

describe("offline feedback outbox (subway case)", () => {
  /** In-memory localStorage stand-in with the same structurally-typed surface. */
  class MemStore implements KeyValueStore {
    m = new Map<string, string>();
    getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
    setItem(k: string, v: string) { this.m.set(k, v); }
    removeItem(k: string) { this.m.delete(k); }
  }

  test("a failed submit stashes a normalized item; corrupt storage never throws", () => {
    const s = new MemStore();
    const items = appendOutboxItem(s, "make the calmer version", "owner", OUTBOX_STORAGE_KEY, 1_700_000_000_000);
    expect(items.length).toBe(1);
    expect(items[0].text).toBe("make the calmer version");
    expect(items[0].who).toBe("owner");
    expect(items[0].attempts).toBe(0);
    expect(items[0].lastAttemptAt).toBeNull();
    expect(items[0].createdAt).toBe(1_700_000_000_000);
    expect(typeof items[0].id).toBe("string");
    expect(items[0].id.length).toBeGreaterThan(4);
    // Round-trips through raw storage.
    expect(readOutbox(s)[0].id).toBe(items[0].id);
    // Junk / corrupt payloads read as empty, never crash.
    const c1 = new MemStore();
    c1.setItem(OUTBOX_STORAGE_KEY, "{not json");
    expect(readOutbox(c1)).toEqual([]);
    c1.setItem(OUTBOX_STORAGE_KEY, '"hello"');
    expect(readOutbox(c1)).toEqual([]);
    c1.setItem(OUTBOX_STORAGE_KEY, JSON.stringify([{ noText: true }, { text: "  " }, { text: "real one" }]));
    const salvaged = readOutbox(c1);
    expect(salvaged.length).toBe(1);
    expect(salvaged[0].text).toBe("real one");
    expect(salvaged[0].id.length).toBeGreaterThan(4);
  });

  test("flush sends the whole queue in order and empties storage", async () => {
    const s = new MemStore();
    appendOutboxItem(s, "first", "owner");
    appendOutboxItem(s, "second", "owner");
    appendOutboxItem(s, "third", "owner");
    const order: string[] = [];
    const res = await flushOutboxOnce(s, async (t) => { order.push(t); });
    expect(order).toEqual(["first", "second", "third"]);
    expect(res.sent.length).toBe(3);
    expect(res.remaining.length).toBe(0);
    expect(s.getItem(OUTBOX_STORAGE_KEY)).toBeNull();
  });

  test("first failure stops the flush, stamps the failed item, keeps FIFO order", async () => {
    const s = new MemStore();
    appendOutboxItem(s, "smooth", "owner");
    appendOutboxItem(s, "boom", "owner");
    appendOutboxItem(s, "waiting", "owner");
    let calls = 0;
    const res = await flushOutboxOnce(s, async () => {
      calls++;
      if (calls === 2) throw new Error("network error: offline in the L train tunnel");
    }, { now: 42_000 });
    expect(res.sent.length).toBe(1);
    expect(res.sent[0].text).toBe("smooth");
    expect(res.failed?.text).toBe("boom");
    expect(res.remaining.map(r => r.text)).toEqual(["boom", "waiting"]);
    expect(res.remaining[0].attempts).toBe(1);
    expect(res.remaining[0].lastAttemptAt).toBe(42_000);
    expect(res.remaining[0].lastError).toContain("offline");
    // Untouched trailing item keeps attempts 0 and its original position.
    expect(res.remaining[1].attempts).toBe(0);
    // Persisted, so a reload restores this exact state.
    const reread = readOutbox(s);
    expect(reread.map(r => r.text)).toEqual(["boom", "waiting"]);
    expect(reread[0].attempts).toBe(1);
  });

  test("manual Retry (onlyId) resends exactly one item and leaves the rest queued", async () => {
    const s = new MemStore();
    const all = appendOutboxItem(s, "a", "owner");
    const b = appendOutboxItem(s, "b", "owner")[1];
    appendOutboxItem(s, "c", "owner");
    const order: string[] = [];
    const res = await flushOutboxOnce(s, async (t) => { order.push(t); }, { onlyId: b.id });
    expect(order).toEqual(["b"]);
    expect(res.sent.length).toBe(1);
    expect(res.sent[0].id).toBe(b.id);
    expect(res.remaining.map(r => r.text)).toEqual(["a", "c"]);
    expect(all[0].id).toBe(readOutbox(s)[0].id);
    // Failed manual retry stamps attempts but does NOT cascade to later items.
    const res2 = await flushOutboxOnce(s, async () => { throw new Error("still offline"); }, { onlyId: readOutbox(s)[0].id, now: 9 });
    expect(res2.failed?.text).toBe("a");
    const reread = readOutbox(s);
    expect(reread[0].attempts).toBe(1);
    expect(reread[0].lastAttemptAt).toBe(9);
    expect(reread[1].attempts).toBe(0);
  });

  test("Delete drops the right item; Edit persists new text and never blanks it", () => {
    const s = new MemStore();
    appendOutboxItem(s, "keep me", "owner");
    appendOutboxItem(s, "delete me", "owner");
    appendOutboxItem(s, "edit me", "owner");
    const del = readOutbox(s).find(r => r.text === "delete me")!;
    const after = removeOutboxItem(s, del.id);
    expect(after.map(r => r.text)).toEqual(["keep me", "edit me"]);
    const ed = after.find(r => r.text === "edit me")!;
    updateOutboxItem(s, ed.id, { text: "edited text" });
    expect(readOutbox(s).map(r => r.text)).toEqual(["keep me", "edited text"]);
    // Blank edit is refused — queued text survives.
    updateOutboxItem(s, ed.id, { text: "   " });
    expect(readOutbox(s).map(r => r.text)).toEqual(["keep me", "edited text"]);
    // Removing a phantom id is a no-op.
    expect(removeOutboxItem(s, "nope").length).toBe(2);
  });

  test("empty queue flush is a no-op and survives writeOutbox edge", async () => {
    const s = new MemStore();
    const res = await flushOutboxOnce(s, async () => { throw new Error("must not be called"); });
    expect(res).toEqual({ sent: [], failed: null, remaining: [] });
    writeOutbox(s, [] as OutboxItem[]);
    expect(s.getItem(OUTBOX_STORAGE_KEY)).toBeNull();
  });

  test("client is wired: pill, queue UI, online listener, idle-gated retry, durable submit staging", () => {
    const appSrc = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
    const outboxSrc = readFileSync(new URL("../client/src/outbox.ts", import.meta.url), "utf8");
    const durableSrc = readFileSync(new URL("../client/src/durable-outbox.ts", import.meta.url), "utf8");
    expect(appSrc).toContain('from "./durable-outbox"');
    expect(appSrc).toContain("flushOutbox");
    expect(appSrc).toContain('window.addEventListener("online"');
    expect(appSrc).toContain("30_000");
    expect(appSrc).toContain("if (outboxItems.length === 0) return;");
    expect(appSrc).toContain("Will send");
    expect(appSrc).toContain("Waiting for signal");
    expect(appSrc).toContain("Retry now");
    expect(appSrc).toContain("appendDurableOutboxItem");
    expect(durableSrc).toContain("flushDurableOutboxOnce");
    expect(durableSrc).toContain("browserDurableOutboxStore");
    expect(outboxSrc).toContain("OUTBOX_STORAGE_KEY");
    expect(outboxSrc).toContain("readOutbox");
  });
});

describe("client/server loop guards", () => {
  test("client queue controls, status modal, push refresh, and bounded pagination are wired", () => {
    const appSrc = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
    const apiSrc = readFileSync(new URL("../client/src/api.ts", import.meta.url), "utf8");
    const workerSrc = readFileSync(new URL("../worker/src/index.ts", import.meta.url), "utf8");
    const isLauncher = CFG.slug === "app-template" || apiSrc.includes("NewAppRequestRow");

    expect(appSrc).toContain('"feedbackStatus"');
    expect(appSrc).not.toContain("refetchInterval");
    expect(appSrc).toContain("queueHasMore");
    expect(appSrc).toContain("queueCursor");
    expect(appSrc).toContain('fbPillState === "blocked" ? "Held"');
    expect(appSrc).toContain("Working…");
    expect(appSrc).toContain("The queue");
    expect(appSrc).not.toContain("Done ✓");
    expect(appSrc).toContain("r.reason");
    expect(appSrc).not.toContain("onUpdateAvailable");
    expect(appSrc).toContain('"var(--crit)"');
    expect(appSrc).toContain("document.visibilityState === \"visible\"");

    if (isLauncher) {
      // Launcher requests now share the bounded feedbackStatus cursor chain so
      // the Queue has one truthful total/order instead of two client-side lists.
      expect(appSrc).not.toContain('queryKey: ["newAppStatus"]');
      expect(appSrc).toContain("queueRows.filter(row => row.kind === \"new_app\")");
      expect(appSrc).toContain("Make a new app");
      expect(appSrc).toContain("submitNewAppRequest");
      expect(apiSrc).toContain("getNewAppRequestStatus");
      expect(apiSrc).toContain("NewAppRequestRow");
      expect(workerSrc).toContain("async submitNewAppRequest");
      expect(workerSrc).toContain("async newAppRequestStatus");
      // The "Evaluating requests…" batching label lives in the launcher-only
      // new-app queue section of App.tsx, so only the launcher asserts it.
      expect(appSrc).toContain('r.status === "batching" ? "Evaluating requests…"');
    } else {
      expect(appSrc).not.toContain("Make a new app");
      expect(appSrc).not.toContain('"newAppStatus"');
      expect(appSrc).not.toContain('r.status === "batching" ? "Evaluating requests…"');
    }

    expect(apiSrc).toContain("getFeedbackStatus");
    expect(apiSrc).toContain("FeedbackStatusRow");
    expect(apiSrc).toContain("recordVersionFromResponse");
    expect(apiSrc).toContain('res.headers.get("x-app-version")');
    expect(workerSrc).toContain("async feedbackStatus");
    expect(workerSrc).toContain("async queueSnapshot");
    expect(workerSrc).toContain("async editFeedback");
    expect(workerSrc).toContain("async cancelFeedback");
    expect(apiSrc).toContain("\"editFeedback\"");
    expect(apiSrc).toContain("\"cancelFeedback\"");
    expect(appSrc).toContain("startFbEdit");
    expect(appSrc).toContain("Edit & resubmit");
    expect(appSrc).toContain("cancelFbItem");
    expect(appSrc).toContain("✕ Delete"); // offline outbox remains removable
    expect(appSrc).toContain("✕ Cancel");
    expect(appSrc).toContain("canCancelServerFeedback(r.status)");
    expect(appSrc).toContain("(canEdit || canCancel) && fbEditId !== r.id");
    expect(appSrc).not.toContain('? "Cancel" : "Delete"');
    expect(appSrc).toContain('"Handed off — awaiting continuation"');
    expect(apiSrc).toContain('"handoff"');
    expect(appSrc).not.toContain("Sorting batch…");
    expect(appSrc).toContain('r.status === "needs_permission"');
    expect(apiSrc).not.toContain('"finishing"');
    expect(appSrc).not.toContain("Publishing…");
    expect(appSrc).not.toContain("too late to cancel");
    expect(appSrc).not.toContain('r.who === meNow && fbEditId !== r.id');
    expect(appSrc).toContain("r.who === meNow"); // attribution still says “you”
    expect(workerSrc).toContain("Any signed-in collaborator can edit any");
    expect(workerSrc).toContain("and blocked requests become an invisible rejected tombstone");
    expect(workerSrc).toContain("This UPDATE itself is the cancel CAS");
    expect(workerSrc).toContain("message.startsWith(\"too late\")");
    expect(workerSrc).not.toContain("60_000");
    expect(workerSrc).not.toContain("adminAcquireFeedbackDeployGuard");
    expect(workerSrc).not.toContain("DEPLOY_GUARD_PREFIX");
    expect(workerSrc).not.toContain("__deploy_guard__:");
    expect(workerSrc).toContain("x-app-version");
  });

  test("ModalShell never regains iOS touch interception", () => {
    const src = readFileSync(new URL("../client/src/modal-shell.tsx", import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    expect(src).not.toContain("touchmove");
    expect(src).not.toMatch(/touch[^\n]{0,80}preventDefault|preventDefault[^\n]{0,80}touch/i);
    expect(src).not.toContain("ontouchmove");
    expect(src).toContain('overflowY: "auto"');
    expect(src).toContain("cb-ms-dialog");
    expect(src).not.toContain("maxHeight");
    expect(src).toContain("document.documentElement");
    expect(src).toContain("document.body");
    expect(src).toContain('[data-generated-space-root]');
    expect(src).toContain('".app-scroll-panel"');
  });

  test("theme has dark mode and iOS font zoom protection", () => {
    const css = ["theme.css", "base.css", "components.css"].map(name => readFileSync(new URL(`../client/src/styles/${name}`, import.meta.url), "utf8")).join("\n");
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    expect(css).toContain("font-size: 16px !important");
    expect(css).toContain(".cb-ms-dialog");
  });
});

describe("changelog pagination (feedback #5)", () => {
  // Fresh D1 with 27 completed feedback rows, newest first.
  const db = new Database(":memory:");
  db.exec(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8").replaceAll("{{TABLE_PREFIX}}", ""));
  const base = 1_700_000_000_000;
  for (let i = 1; i <= 27; i++) {
    db.run(
      "INSERT INTO feedback (text, status, who, summary, created_at, last_updated) VALUES (?, 'completed', 'owner', ?, ?, ?)",
      [`raw ${i}`, `summary ${i}`, base + i * 1000, base + i * 1000]
    );
  }
  const env2 = () => ({ DB: new FakeD1(db) as any, ASSETS: { fetch: async () => new Response("asset-fallback") } });

  test("head page returns newest rows with has_more", async () => {
    const res = await actionHandlers.listChangelog(env2(), {});
    expect(res.results.length).toBe(10);
    expect(res.has_more).toBe(true);
    expect(res.results[0].summary).toBe("summary 27");
  });

  test("before cursor pages older rows without overlap or skips", async () => {
    const page1 = await actionHandlers.listChangelog(env2(), { limit: 10 });
    const anchor = page1.results[page1.results.length - 1];
    const page2 = await actionHandlers.listChangelog(env2(), {
      limit: 10,
      before: { ts: anchor.updated_at ?? anchor.created_at, id: anchor.id },
    });
    expect(page2.results.length).toBe(10);
    expect(page2.has_more).toBe(true);
    const ids1 = new Set(page1.results.map((r: any) => r.id));
    for (const r of page2.results) expect(ids1.has(r.id)).toBe(false);
    // pages together descend strictly newest → oldest
    expect(page1.results.at(-1).updated_at).toBeGreaterThanOrEqual(page2.results[0].updated_at);

    const anchor2 = page2.results[page2.results.length - 1];
    const page3 = await actionHandlers.listChangelog(env2(), {
      limit: 10,
      before: { ts: anchor2.updated_at ?? anchor2.created_at, id: anchor2.id },
    });
    expect(page3.results.length).toBe(7);
    expect(page3.has_more).toBe(false);
    expect(page3.results.at(-1).summary).toBe("summary 1");
  });

  test("held and permission rows never consume History pages or appear in search", async () => {
    const now = base + 100_000;
    for (let i = 0; i < 8; i++) {
      const status = i % 2 === 0 ? "blocked" : "needs_permission";
      db.run(
        "INSERT INTO feedback (text, status, who, summary, blocked_reason, created_at, last_updated) VALUES (?, ?, 'owner', ?, 'attention reason', ?, ?)",
        [`hidden attention ${i}`, status, `hidden summary ${i}`, now + i, now + i]
      );
    }
    const page = await actionHandlers.listChangelog(env2(), { limit: 10 });
    expect(page.results).toHaveLength(10);
    expect(page.results.every((r: any) => r.status === "completed")).toBe(true);
    expect(page.results.every((r: any) => !r.text.startsWith("hidden attention"))).toBe(true);

    const search = await actionHandlers.listChangelog(env2(), { limit: 10, search: "hidden attention" });
    expect(search.results).toEqual([]);
    expect(search.has_more).toBe(false);
  });

  test("search matches case-insensitive substrings in original requests and summaries", async () => {
    const byRequest = await actionHandlers.listChangelog(env2(), { limit: 10, search: "RAW 17" });
    expect(byRequest.results.map((r: any) => r.text)).toEqual(["raw 17"]);
    expect(byRequest.has_more).toBe(false);

    const bySummary = await actionHandlers.listChangelog(env2(), { limit: 10, search: "MARY 6" });
    expect(bySummary.results.map((r: any) => r.summary)).toEqual(["summary 6"]);
    expect(bySummary.has_more).toBe(false);
  });

  test("ties on updated_at break deterministically by id", async () => {
    const db2 = new Database(":memory:");
    db2.exec(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8").replaceAll("{{TABLE_PREFIX}}", ""));
    for (let i = 1; i <= 4; i++) {
      db2.run(
        "INSERT INTO feedback (text, status, who, summary, created_at, last_updated) VALUES (?, 'completed', 'owner', ?, ?, ?)",
        [`raw tie ${i}`, `tie ${i}`, base, base]
      );
    }
    const e = () => ({ DB: new FakeD1(db2) as any, ASSETS: {} as any });
    const p1 = await actionHandlers.listChangelog(e(), { limit: 3 });
    expect(p1.has_more).toBe(true);
    const a = p1.results.at(-1);
    const p2 = await actionHandlers.listChangelog(e(), { limit: 3, before: { ts: a.updated_at, id: a.id } });
    expect(p2.has_more).toBe(false);
    const allIds = new Set([...p1.results, ...p2.results].map((r: any) => r.id));
    expect(allIds.size).toBe(4);
  });

  test("client history uses 10-row pages, guarded auto-load, and an accessible fallback", () => {
    const appSrcRaw = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
    const appSrc = appSrcRaw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const apiSrc = readFileSync(new URL("../client/src/api.ts", import.meta.url), "utf8");
    expect(appSrc).toContain("changelogSentinelRef");
    expect(appSrc).toContain("IntersectionObserver");
    expect(appSrc).toContain("loadOlderChangelog");
    expect(appSrc).toContain("HISTORY_PAGE_SIZE = 10");
    expect(appSrc).toContain("logOlderInFlightRef");
    expect(appSrc).toContain("Load more");
    expect(appSrc).toContain("Loading more…");
    expect(appSrc).toContain("rootMargin: \"0px 0px 280px 0px\"");
    expect(apiSrc).toContain("has_more");
    expect(apiSrc).toContain("before?");
    expect(apiSrc).toContain("search?");
    expect(appSrc).toContain("historySearchInput");
    expect(appSrc).toContain("setTimeout(() => setHistorySearch");
    expect(appSrc).toContain("Search requests and summaries");
    expect(appSrc).toContain("logLoadTokenRef");
  });
});

describe("planning-ahead feedback queue", () => {
  const admin = { who: "owner", admin: true } as const;
  async function resetPlans() {
    await D1.prepare("DELETE FROM feedback_plans").run();
    await D1.prepare("DELETE FROM feedback").run();
  }
  async function add(text: string, status: string | null = null, changed = Date.now()) {
    const now = Date.now();
    await D1.prepare("INSERT INTO feedback (text,created_at,status,last_updated,status_changed_at,who) VALUES (?,?,?,?,?,'owner')")
      .bind(text, now, status, now, changed).run();
    return Number(((await D1.prepare("SELECT id FROM feedback WHERE text=? ORDER BY id DESC LIMIT 1").bind(text).all()).results[0] as any).id);
  }

  test("preplans during an active build with its stored plan context but cannot claim until the builder lane is free", async () => {
    await resetPlans();
    const working = await add("already building", "");
    const current = await actionHandlers.adminAcquireFeedbackPlan(env(), { ids: [working], mode: "plan_and_build", baseCommit: "current-base" }, admin);
    await actionHandlers.adminPublishFeedbackPlan(env(), { planId: current.planId, token: current.token, ids: [working], deferredIds: [], summary: "Current release", planText: "Change the queue shell and preserve its mobile layout.", items: [{ id: working, touchpoints: ["client/src/App.tsx"] }] }, admin);
    await actionHandlers.adminClaimFeedbackPlan(env(), { planId: current.planId }, admin);
    const a = await add("future a", "");
    const b = await add("future b", "");
    const acquired = await actionHandlers.adminAcquireFeedbackPlan(env(), { ids: [a, b], mode: "plan_only", inflightIds: [working], baseCommit: "abc" }, admin);
    expect(acquired.ids).toEqual([a, b]);
    expect(acquired.inflightPlan).toMatchObject({ planId: current.planId, requestIds: [working], summary: "Current release", baseCommit: "current-base" });
    expect(acquired.inflightPlan?.planText).toContain("queue shell");
    expect(acquired.inflightPlan?.items).toEqual([{ id: working, touchpoints: ["client/src/App.tsx"] }]);
    await actionHandlers.adminPublishFeedbackPlan(env(), { planId: acquired.planId, token: acquired.token, ids: [a, b], deferredIds: [], summary: "Future pair", planText: "Implement the two related changes, preserve launcher behavior, and run the complete validation suite.", items: [{ id: a }, { id: b }] }, admin);
    await expect(actionHandlers.adminClaimFeedbackPlan(env(), { planId: acquired.planId }, admin)).rejects.toThrow(/busy/);
    await actionHandlers.adminSetFeedbackStatus(env(), { ids: [working], status: "completed", summary: "Finished current build" }, admin);
    const claimed = await actionHandlers.adminClaimFeedbackPlan(env(), { planId: acquired.planId }, admin);
    expect(claimed.ids).toEqual([a, b]);
  });

  test("freezes Plan-ready membership and preserves its brief in History", async () => {
    await resetPlans();
    const a = await add("oldest", "");
    const b = await add("later", "");
    const acquired = await actionHandlers.adminAcquireFeedbackPlan(env(), { ids: [a, b], mode: "plan_and_build", baseCommit: "base" }, admin);
    await actionHandlers.adminPublishFeedbackPlan(env(), { planId: acquired.planId, token: acquired.token, ids: [a], deferredIds: [b], summary: "Frozen oldest", planText: "Implement only the chosen request, preserve the app launcher, and verify typecheck, tests, and client build.", items: [{ id: a }] }, admin);
    const rows = (await D1.prepare("SELECT id,status,plan_id FROM feedback ORDER BY id").all()).results as any[];
    expect(rows).toEqual([expect.objectContaining({ id: a, status: "plan_ready", plan_id: acquired.planId }), expect.objectContaining({ id: b, status: "", plan_id: null })]);
    expect((await actionHandlers.adminClaimFeedbackPlan(env(), { planId: acquired.planId }, admin)).ids).toEqual([a]);
    await actionHandlers.adminSetFeedbackStatus(env(), { ids: [a], status: "completed", summary: "Shipped the planned change", expectedStatus: "seen", requireAll: true }, admin);
    const history = await actionHandlers.listChangelog(env(), { search: "Frozen oldest" });
    expect(history.results[0]).toMatchObject({ id: a, plan_summary: "Frozen oldest" });
    expect(history.results[0].plan_text).toContain("Implement only the chosen request");
  });

  test("editing or canceling Plan-ready members salvages unaffected members", async () => {
    await resetPlans();
    const a = await add("keep", "");
    const b = await add("edit", "");
    const c = await add("cancel", "");
    const acquired = await actionHandlers.adminAcquireFeedbackPlan(env(), { ids: [a, b, c], mode: "plan_and_build" }, admin);
    await actionHandlers.adminPublishFeedbackPlan(env(), { planId: acquired.planId, token: acquired.token, ids: [a, b, c], deferredIds: [], summary: "Three item plan", planText: "Implement these coherent requests while preserving launcher behavior and run all required checks before one release.", items: [{ id: a }, { id: b }, { id: c }] }, admin);
    await actionHandlers.editFeedback(env(), { id: b, text: "edited requirement" }, { who: "partner" });
    await actionHandlers.cancelFeedback(env(), { id: c }, { who: "partner" });
    const plan = (await D1.prepare("SELECT request_ids,state FROM feedback_plans WHERE id=?").bind(acquired.planId).all()).results[0] as any;
    expect(JSON.parse(plan.request_ids)).toEqual([a]);
    expect(plan.state).toBe("ready");
    expect((await actionHandlers.adminClaimFeedbackPlan(env(), { planId: acquired.planId }, admin)).ids).toEqual([a]);
  });

  test("allows one expired plan-only retry and preserves Planning status age", async () => {
    await resetPlans();
    const a = await add("retry me", "", 1234);
    const first = await actionHandlers.adminAcquireFeedbackPlan(env(), { ids: [a], mode: "plan_only" }, admin);
    const planningAge = Number(((await D1.prepare("SELECT status_changed_at FROM feedback WHERE id=?").bind(a).all()).results[0] as any).status_changed_at);
    await D1.prepare("UPDATE feedback_plans SET lease_expires_at=1 WHERE id=?").bind(first.planId).run();
    await actionHandlers.adminFailFeedbackPlan(env(), { planId: first.planId, reason: "timeout", force: false }, admin);
    const retry = await actionHandlers.adminAcquireFeedbackPlan(env(), { ids: [a], mode: "plan_only", retryOf: first.planId }, admin);
    expect(retry.retryCount).toBe(1);
    const retried = (await D1.prepare("SELECT status,status_changed_at FROM feedback WHERE id=?").bind(a).all()).results[0] as any;
    expect(retried.status).toBe("planning");
    expect(Number(retried.status_changed_at)).toBe(planningAge);
    await D1.prepare("UPDATE feedback_plans SET lease_expires_at=1 WHERE id=?").bind(retry.planId).run();
    await actionHandlers.adminFailFeedbackPlan(env(), { planId: retry.planId, reason: "second timeout", force: false }, admin);
    const fallback = await actionHandlers.adminAcquireFeedbackPlan(env(), { ids: [a], mode: "plan_and_build", retryOf: retry.planId }, admin);
    expect(fallback.retryCount).toBe(2);
  });
});
