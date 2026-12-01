/**
 * Cloudbase Feedback App — Cloudflare Worker backend.
 *
 * One POST /actions endpoint with the action-call wire shape:
 * body `{ action, args, actionCallId }`, success `{ data }`, failure
 * `{ error }` (non-2xx for transport/auth failures).
 *
 * Static assets come from Workers Static Assets. Every request first hits
 * this Worker, so /actions resolves and everything else falls through.
 */

import { APP_VERSION } from "./version";
import { requestsDb, tables } from "./dbnames";

interface Env {
  /** Per-app data DB (`<slug>-data`). */
  DB?: D1Database;
  /** Per-app requests DB (`<slug>-requests`): feedback, plans, rate limits. */
  REQUESTS_DB?: D1Database;
  /** Private, short-lived intake bucket for files attached to wand requests. */
  FEEDBACK_ATTACHMENTS?: R2Bucket;
  /** Full-slug table prefix incl. trailing "_" (e.g. "my_app_").
   * Unset = bare table names. */
  TABLE_PREFIX?: string;
  /** Secret JSON: { "passphrase": "person-id" }. Personal keys are the contract. */
  APP_KEYS?: string;
  /** Separate builder credential. Accepted only when the same value is also
   * supplied as x-admin-key on an internal/admin request. */
  ADMIN_KEY?: string;
  /** Explicit local-test switch. Never configure this on production. */
  LOCAL_DEV?: string;
  /** Comma-separated authenticated identities allowed to run builder/admin routes. */
  ADMIN_WHO?: string;
  /** Per-app WebSocket fan-out. One Durable Object keeps sockets isolated. */
  FEEDBACK_EVENTS?: DurableObjectNamespace;
  ASSETS: Fetcher;
}

// __APP_SLUG__ is rewritten by ./scripts/bootstrap.sh when a new app is cloned.
export const APP_SLUG = "muse-cloudflare-app-template";

function feedbackPlansTable(env: Env): string {
  return `${tables(env).prefix}feedback_plans`;
}

function normalizedFeedbackIds(value: unknown, maximum = 10): number[] {
  return [
    ...new Set<number>(
      (Array.isArray(value) ? value : [])
        .map((item) => Math.round(Number(item)))
        .filter((item) => Number.isFinite(item) && item > 0),
    ),
  ].slice(0, maximum);
}

/** Stable content fingerprint for plan validation; not a security primitive. */
function feedbackFingerprint(text: unknown): string {
  const value = typeof text === "string" ? text : "";
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${value.length}:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function parsePlanIds(value: unknown): number[] {
  try {
    return normalizedFeedbackIds(
      typeof value === "string" ? JSON.parse(value) : value,
      10,
    );
  } catch {
    return [];
  }
}

async function futurePlanIdForMember(
  env: Env,
  knownPlanId: number,
  memberId: number,
): Promise<number> {
  if (knownPlanId) return knownPlanId;
  const rows = await all(
    requestsDb(env),
    `SELECT id FROM ${feedbackPlansTable(env)}
     WHERE state IN ('planning','ready')
       AND INSTR(',' || TRIM(REPLACE(request_ids,' ',''),'[]') || ',', ',' || CAST(? AS TEXT) || ',') > 0
     ORDER BY id DESC LIMIT 1`,
    [memberId],
  );
  return Number(rows[0]?.id ?? 0);
}

async function salvagePlanAfterMemberChange(
  env: Env,
  planId: number,
  changedId: number,
  note: string,
): Promise<void> {
  const db = requestsDb(env);
  const table = tables(env).feedback;
  const plans = feedbackPlansTable(env);
  const records = await all(
    db,
    `SELECT request_ids,state,plan_json FROM ${plans} WHERE id=? AND state IN ('planning','ready')`,
    [planId],
  );
  if (!records.length) return;
  const remaining = parsePlanIds(records[0].request_ids).filter(
    (id) => id !== changedId,
  );
  const now = Date.now();
  if (!remaining.length) {
    await exec(
      db,
      `UPDATE ${plans} SET state='stale',stale_reason=? WHERE id=? AND state IN ('planning','ready')`,
      [note, planId],
    );
    return;
  }
  let planJson = records[0].plan_json;
  try {
    const parsed = JSON.parse(planJson || "{}");
    if (Array.isArray(parsed.items))
      parsed.items = parsed.items.filter(
        (item: any) => Number(item?.id) !== changedId,
      );
    planJson = JSON.stringify(parsed);
  } catch {
    /* preserve the original brief if legacy JSON is malformed */
  }
  await exec(
    db,
    `UPDATE ${plans} SET request_ids=?,plan_json=?,version=version+1,stale_reason=? WHERE id=? AND state IN ('planning','ready')`,
    [JSON.stringify(remaining), planJson, note, planId],
  );
  await exec(
    db,
    `UPDATE ${table} SET blocked_reason=COALESCE(blocked_reason,?) WHERE plan_id=? AND id!=? AND status IN ('planning','plan_ready')`,
    [`Plan updated after request #${changedId} changed.`, planId, changedId],
  );
}

// Active cancellation is a soft-delete tombstone: invisible to app/history,
// but durable long enough for the watcher to stop request-owned work safely.
export const CANCELED_SUMMARY = "__feedback_canceled__";
export const CANCELED_FROM_PREFIX = "__canceled_from__:";

export type QueueSnapshotRow = Record<string, unknown> & { id: number };

/** Fail-closed parsing for the watcher's exact locally owned request IDs. */
export function parseQueueSnapshotOwnedIds(value: unknown): number[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error("ownedIds must be an array");
  if (value.length > 10) throw new Error("ownedIds exceeds maximum of 10");
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const raw of value) {
    const id = typeof raw === "number" ? raw : (typeof raw === "string" && /^[0-9]+$/.test(raw) ? Number(raw) : NaN);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("ownedIds must contain positive integers");
    if (!seen.has(id)) { seen.add(id); ids.push(id); }
  }
  return ids;
}

/** Deterministic union for the indexed queueSnapshot branches. */
export function mergeQueueSnapshotRows<T extends QueueSnapshotRow>(
  owned: T[],
  active: T[],
  canceled: T[],
): T[] {
  const rows = new Map<number, T>();
  for (const row of [...owned, ...active, ...canceled]) {
    const id = Number(row.id);
    if (!Number.isFinite(id)) throw new Error("queue snapshot row has invalid id");
    const existing = rows.get(id);
    if (existing && JSON.stringify(existing) !== JSON.stringify(row)) {
      throw new Error(`queue snapshot branches disagree for feedback #${id}`);
    }
    rows.set(id, row);
  }
  return [...rows.values()].sort((a, b) => Number(b.id) - Number(a.id));
}

type AppWho = string | null;
type KeyMap = Record<string, string>;
type StatusEventType = "feedback_changed";

/** User-facing queue precedence: attention, active work, up next, then later. */
function queueStatusRank(status: unknown): number {
  if (status === "needs_permission" || status === "blocked") return 0;
  if (status === "seen" || status === "handoff") return 1;
  if (status === "planning" || status === "plan_ready" || status === "batching") return 2;
  if (status == null || status === "") return 3;
  return 5;
}

function sortQueueRows(rows: any[]): any[] {
  return [...rows].sort((a, b) => {
    const rankDifference =
      queueStatusRank(a.status) - queueStatusRank(b.status);
    if (rankDifference !== 0) return rankDifference;
    return Number(a.id) - Number(b.id);
  });
}

const APP_KEY_PROTOCOL_PREFIX = "app-key.";

export function decodeAppKeyProtocol(
  header: string | null,
): { protocol: string; appKey: string } | null {
  const protocol = (header ?? "")
    .split(",")
    .map((value) => value.trim())
    .find((value) => value.startsWith(APP_KEY_PROTOCOL_PREFIX));
  if (!protocol) return null;
  try {
    const encoded = protocol.slice(APP_KEY_PROTOCOL_PREFIX.length);
    if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
    const padded = encoded
      .replaceAll("-", "+")
      .replaceAll("_", "/")
      .padEnd(Math.ceil(encoded.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const appKey = new TextDecoder().decode(bytes);
    return appKey ? { protocol, appKey } : null;
  } catch {
    return null;
  }
}

export function statusEventForAction(action: string): StatusEventType | null {
  return new Set([
    "submitFeedback",
    "appendFeedbackProgress",
    "adminSetFeedbackStatus",
    "adminAcquireFeedbackPlan",
    "adminPublishFeedbackPlan",
    "adminClaimFeedbackPlan",
    "adminFailFeedbackPlan",
    "editFeedback",
    "cancelFeedback",
  ]).has(action)
    ? "feedback_changed"
    : null;
}

async function publishStatusEvent(
  env: Env,
  type: StatusEventType,
): Promise<void> {
  if (!env.FEEDBACK_EVENTS) return;
  try {
    const key = `${env.TABLE_PREFIX ?? APP_SLUG}:feedback-status`;
    const stub = env.FEEDBACK_EVENTS.get(env.FEEDBACK_EVENTS.idFromName(key));
    await stub.fetch("https://feedback-events.internal/publish", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type, at: Date.now() }),
    });
  } catch (error) {
    // The D1 mutation already succeeded. Clients refresh when the socket
    // reconnects or the page becomes visible, so broadcast is best-effort.
    console.warn("feedback status broadcast failed", error);
  }
}

/** Hibernation-safe, per-app status event fan-out. */
export class FeedbackEvents {
  constructor(private readonly state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/publish") {
      const event = (await request.json()) as { type?: unknown; at?: unknown };
      if (event.type !== "feedback_changed")
        return new Response("bad event", { status: 400 });
      const payload = JSON.stringify({
        type: event.type,
        at: Number(event.at) || Date.now(),
      });
      for (const socket of this.state.getWebSockets()) {
        try {
          socket.send(payload);
        } catch {
          try {
            socket.close(1011, "send failed");
          } catch {}
        }
      }
      return new Response(null, { status: 204 });
    }

    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("websocket upgrade required", { status: 426 });
    }
    const protocol = request.headers.get("sec-websocket-protocol") ?? "";
    if (!protocol.startsWith(APP_KEY_PROTOCOL_PREFIX))
      return new Response("missing protocol", { status: 400 });
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.state.acceptWebSocket(server);
    server.send(JSON.stringify({ type: "ready", at: Date.now() }));
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "sec-websocket-protocol": protocol },
    });
  }

  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    if (message === "ping") socket.send("pong");
  }

  webSocketError(socket: WebSocket): void {
    try {
      socket.close(1011, "socket error");
    } catch {}
  }
}

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "content-type, x-app-key, x-request-id, x-file-name",
  "Access-Control-Expose-Headers": "x-app-who, x-app-version",
};

function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(corsHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("x-app-version", APP_VERSION);
  for (const [k, v] of Object.entries(init.headers ?? {}))
    headers.set(k, v as string);
  return new Response(JSON.stringify(data), { ...init, headers });
}

/** Case/whitespace-insensitive phrase and capped lowercase identity ids. */
function normalizeKey(value: string): string {
  return (value ?? "").trim().toLowerCase();
}

function normalizeWho(value: unknown): AppWho {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(v)) return null;
  return v;
}

/** Parse APP_KEYS; malformed entries are dropped, malformed JSON disables the map. */
export function parseKeyMap(raw: string | undefined | null): KeyMap | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    const out: KeyMap = {};
    for (const [phrase, whoRaw] of Object.entries(obj)) {
      const who = normalizeWho(whoRaw);
      if (!who) continue;
      out[normalizeKey(phrase)] = who;
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const ua = new Uint8Array(ha),
    ub = new Uint8Array(hb);
  if (ua.length !== ub.length) return false;
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i]! ^ ub[i]!;
  return diff === 0;
}

/** Production fails closed for missing, empty, or malformed APP_KEYS. The
 * local fallback exists only behind an explicit LOCAL_DEV=1 test switch. */
export async function authenticate(
  env: Env,
  provided: string,
): Promise<{ ok: boolean; who: AppWho }> {
  const map = parseKeyMap(env.APP_KEYS);
  if (!map) {
    return env.LOCAL_DEV === "1"
      ? { ok: true, who: "local-dev" }
      : { ok: false, who: null };
  }
  const key = normalizeKey(provided);
  if (!key) return { ok: false, who: null };
  for (const [candidate, who] of Object.entries(map)) {
    if (await safeEqual(key, candidate)) return { ok: true, who };
  }
  return { ok: false, who: null };
}

/** Internal scripts use the separate ADMIN_KEY for both headers so rotating a
 * collaborator passphrase cannot silently disable queue automation. The
 * credential is never accepted as an ordinary app key: both copies must be
 * present and exact, and it resolves only to the first configured admin. */
export async function authenticateAdminClient(
  env: Env,
  providedAppKey: string,
  providedAdminKey: string,
): Promise<{ ok: boolean; who: AppWho }> {
  const ordinary = await authenticate(env, providedAppKey);
  if (ordinary.ok) return ordinary;
  const adminWho = (env.ADMIN_WHO ?? "")
    .split(",")
    .map((value) => normalizeWho(value))
    .find(Boolean);
  if (
    !adminWho ||
    !env.ADMIN_KEY ||
    env.ADMIN_KEY.length < 24 ||
    !providedAppKey ||
    !providedAdminKey
  ) {
    return ordinary;
  }
  const [appMatches, adminMatches] = await Promise.all([
    safeEqual(providedAppKey, env.ADMIN_KEY),
    safeEqual(providedAdminKey, env.ADMIN_KEY),
  ]);
  return appMatches && adminMatches
    ? { ok: true, who: adminWho }
    : ordinary;
}

// Fast per-isolate brake plus a D1-backed app-scoped counter below. The local
// map avoids needless D1 work after an isolate already knows an IP is limited;
// D1 makes the boundary reliable across isolates.
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAIL_LIMIT = 10;
const failCounts = new Map<string, { count: number; firstAt: number }>();

export function checkRateLimit(ip: string, now = Date.now()): number {
  const rec = failCounts.get(ip);
  if (!rec) return 0;
  if (now - rec.firstAt > FAIL_WINDOW_MS) {
    failCounts.delete(ip);
    return 0;
  }
  return rec.count >= FAIL_LIMIT ? rec.firstAt + FAIL_WINDOW_MS - now : 0;
}

export function recordAuthFailure(ip: string, now = Date.now()): void {
  const rec = failCounts.get(ip);
  if (!rec || now - rec.firstAt > FAIL_WINDOW_MS) {
    failCounts.set(ip, { count: 1, firstAt: now });
  } else {
    rec.count++;
  }
}

async function rateKey(scope: string, ip: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${APP_SLUG}:${scope}:${ip}`),
  );
  return `${scope}:${Array.from(new Uint8Array(digest))
    .slice(0, 16)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")}`;
}

async function distributedRateCount(
  env: Env,
  scope: string,
  ip: string,
  windowMs: number,
  increment: boolean,
): Promise<number> {
  const now = Date.now();
  const table = tables(env).feedbackRateLimits;
  const key = await rateKey(scope, ip);
  try {
    if (increment) {
      await exec(
        requestsDb(env),
        `INSERT INTO ${table} (key, count, expires_at) VALUES (?, 1, ?)
        ON CONFLICT(key) DO UPDATE SET
          count = CASE WHEN expires_at <= ? THEN 1 ELSE count + 1 END,
          expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END`,
        [key, now + windowMs, now, now],
      );
    }
    const rows = await all(
      requestsDb(env),
      `SELECT count FROM ${table} WHERE key = ? AND expires_at > ? LIMIT 1`,
      [key, now],
    );
    return Number(rows[0]?.count ?? 0);
  } catch {
    // A clone being migrated may briefly lack the table; local limits remain a
    // safe fallback and the schema/deploy contract installs it before launch.
    return 0;
  }
}

async function authRetryAfter(env: Env, ip: string): Promise<number> {
  const local = checkRateLimit(ip);
  if (local) return local;
  return (await distributedRateCount(env, "auth", ip, FAIL_WINDOW_MS, false)) >=
    FAIL_LIMIT
    ? FAIL_WINDOW_MS
    : 0;
}

async function recordDistributedAuthFailure(
  env: Env,
  ip: string,
): Promise<void> {
  recordAuthFailure(ip);
  await distributedRateCount(env, "auth", ip, FAIL_WINDOW_MS, true);
}

// Wand attachments are bounded private intake objects, never public assets.
// The client enforces the same limits for quick feedback; the Worker remains
// authoritative against oversized or abusive direct requests.
export const FEEDBACK_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024;
const FEEDBACK_ATTACHMENT_WINDOW_MS = 10 * 60 * 1000;
const FEEDBACK_ATTACHMENT_LIMIT = 20;
const feedbackAttachmentUploads = new Map<string, number[]>();

function feedbackAttachmentRateLimited(ip: string, now = Date.now()): boolean {
  const recent = (feedbackAttachmentUploads.get(ip) ?? []).filter(
    (ts) => now - ts < FEEDBACK_ATTACHMENT_WINDOW_MS,
  );
  if (recent.length >= FEEDBACK_ATTACHMENT_LIMIT) {
    feedbackAttachmentUploads.set(ip, recent);
    return true;
  }
  recent.push(now);
  feedbackAttachmentUploads.set(ip, recent);
  return false;
}

function cleanAttachmentName(raw: string): string {
  const decoded = (() => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  })();
  const clean = decoded
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (clean || "attachment").slice(0, 120);
}

function feedbackAttachmentKey(who: string): string {
  const day = new Date().toISOString().slice(0, 10);
  return `feedback/${who}/${day}/${crypto.randomUUID()}`;
}

async function all(D1: D1Database, sql: string, params: any[] = []) {
  const stmt = params.length
    ? D1.prepare(sql).bind(...params)
    : D1.prepare(sql);
  const { results } = await stmt.all();
  return results as any[];
}
async function exec(D1: D1Database, sql: string, params: any[] = []) {
  const stmt = params.length
    ? D1.prepare(sql).bind(...params)
    : D1.prepare(sql);
  return stmt.run();
}

export type ActionCtx = { who: AppWho; admin?: boolean };

function timingSafeTextEqual(left: string, right: string): boolean {
  const max = Math.max(left.length, right.length);
  let difference = left.length ^ right.length;
  for (let index = 0; index < max; index++) {
    difference |=
      (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
}

export function isAdminRequest(
  env: Env,
  who: AppWho,
  provided: string,
): boolean {
  if (who === "local-dev" && env.LOCAL_DEV === "1") return true;
  if (!who || !provided || !env.ADMIN_KEY || provided.length < 24) return false;
  const allowed = (env.ADMIN_WHO ?? "")
    .split(",")
    .map((value) => normalizeWho(value))
    .filter(Boolean);
  return allowed.includes(who) && timingSafeTextEqual(provided, env.ADMIN_KEY);
}

function requireAdmin(ctx?: ActionCtx): void {
  if (!ctx?.who || !ctx.admin)
    throw new Error("builder authorization required");
}

export const actionHandlers: Record<
  string,
  (env: Env, args: any, ctx?: ActionCtx) => Promise<any>
> = {
  async health() {
    return {
      ok: true,
      app: APP_SLUG,
      serverTime: new Date().toISOString(),
    };
  },

  /**
   * One authenticated, batched watcher read. The hook uses this Worker-bound
   * path first so a Cloudflare management API outage does not make a healthy
   * app queue look empty; wrangler/D1 remains the hook's fallback.
   */
  /** Reserve one bounded candidate window for planning. The ten-minute lease
   * is a hard ceiling and does not get extended by activity. Planners are
   * instructed to publish their best complete plan by about five minutes. */
  async adminAcquireFeedbackPlan(env, args, ctx) {
    requireAdmin(ctx);
    let ids = normalizedFeedbackIds(args?.ids);
    const mode = args?.mode === "plan_only" ? "plan_only" : "plan_and_build";
    const baseCommit =
      typeof args?.baseCommit === "string"
        ? args.baseCommit.trim().slice(0, 80)
        : "";
    const inflightIds = normalizedFeedbackIds(args?.inflightIds, 20);
    const retryOf = Math.max(0, Math.round(Number(args?.retryOf)) || 0);
    const excludeIds = normalizedFeedbackIds(args?.excludeIds, 100);
    const db = requestsDb(env);
    const table = tables(env).feedback;
    const plans = feedbackPlansTable(env);
    // A planner that held/deferred an entirely ineligible window may ask for
    // the next bounded window in the same wake. Selection is still urgent-only
    // when any leading-word urgent request exists, otherwise strict FIFO.
    if (!ids.length) {
      const excluded = excludeIds.length
        ? ` AND id NOT IN (${excludeIds.join(",")})`
        : "";
      const pending = `(status IS NULL OR status='') AND (summary IS NULL OR summary != ?)`;
      const urgent = await all(
        db,
        `SELECT id FROM ${table} WHERE ${pending}${excluded} AND (lower(ltrim(text))='urgent' OR lower(ltrim(text)) LIKE 'urgent %' OR lower(ltrim(text)) LIKE 'urgent:%' OR lower(ltrim(text)) LIKE 'urgent-%' OR lower(ltrim(text)) LIKE 'urgent—%') ORDER BY id LIMIT 10`,
        [CANCELED_SUMMARY],
      );
      const selected = urgent.length
        ? urgent
        : await all(
            db,
            `SELECT id FROM ${table} WHERE ${pending}${excluded} ORDER BY id LIMIT 10`,
            [CANCELED_SUMMARY],
          );
      ids = selected.map((row) => Number(row.id));
    }
    if (!ids.length) throw new Error("no candidate ids");
    const placeholders = ids.map(() => "?").join(",");
    const candidates = await all(
      db,
      `SELECT id,text FROM ${table} WHERE id IN (${placeholders}) AND (status IS NULL OR status='') AND (summary IS NULL OR summary != ?) ORDER BY id`,
      [...ids, CANCELED_SUMMARY],
    );
    if (candidates.length !== ids.length)
      throw new Error("candidate set changed");
    const existing = await all(
      db,
      `SELECT id FROM ${plans} WHERE state IN ('planning','ready') LIMIT 1`,
    );
    if (existing.length)
      throw new Error("a planning-ahead batch already exists");
    let inflightPlan: {
      planId: number;
      requestIds: number[];
      summary: string | null;
      planText: string | null;
      items: unknown[];
      baseCommit: string | null;
    } | null = null;
    if (inflightIds.length) {
      const claimed = await all(
        db,
        `SELECT id,request_ids,summary,plan_text,plan_json,base_commit FROM ${plans} WHERE state='claimed' ORDER BY claimed_at DESC,id DESC LIMIT 5`,
      );
      const wanted = [...inflightIds].sort((a, b) => a - b);
      const current = claimed.find((row) => {
        const memberIds = parsePlanIds(row.request_ids).sort((a, b) => a - b);
        return (
          memberIds.length === wanted.length &&
          memberIds.every((id, index) => id === wanted[index])
        );
      });
      if (current) {
        let items: unknown[] = [];
        try {
          const parsed = JSON.parse(String(current.plan_json ?? "{}"));
          if (Array.isArray(parsed?.items)) items = parsed.items;
        } catch {
          items = [];
        }
        inflightPlan = {
          planId: Number(current.id),
          requestIds: parsePlanIds(current.request_ids),
          summary: (current.summary as string | null) ?? null,
          planText: (current.plan_text as string | null) ?? null,
          items,
          baseCommit: (current.base_commit as string | null) ?? null,
        };
      }
    }
    const retryRows = retryOf
      ? await all(
          db,
          `SELECT retry_count,parent_plan_id,created_at,request_ids FROM ${plans} WHERE id=? AND state='failed'`,
          [retryOf],
        )
      : [];
    const retryCount = retryRows.length
      ? Number(retryRows[0].retry_count ?? 0) + 1
      : 0;
    if (mode === "plan_only" && retryCount > 1)
      throw new Error("preplanning retry already used");
    const now = Date.now();
    // Re-owning members of an expired lease is still their same visible
    // Planning phase. Follow the bounded parent chain back to its first lease
    // so the retry does not reset status age to "just now". A different
    // server-selected window after an all-Held plan starts a fresh clock.
    const priorMembers = new Set(parsePlanIds(retryRows[0]?.request_ids));
    const isSamePlanningPhase =
      retryRows.length > 0 && ids.every((id) => priorMembers.has(id));
    let planningStartedAt = now;
    if (isSamePlanningPhase) {
      const firstCreatedAt = Number(retryRows[0].created_at);
      if (Number.isFinite(firstCreatedAt) && firstCreatedAt > 0)
        planningStartedAt = firstCreatedAt;
      let parentPlanId = Math.max(
        0,
        Math.round(Number(retryRows[0].parent_plan_id)) || 0,
      );
      for (let depth = 0; parentPlanId && depth < 8; depth += 1) {
        const parents = await all(
          db,
          `SELECT parent_plan_id,created_at FROM ${plans} WHERE id=?`,
          [parentPlanId],
        );
        if (!parents.length) break;
        const parentCreatedAt = Number(parents[0].created_at);
        if (Number.isFinite(parentCreatedAt) && parentCreatedAt > 0)
          planningStartedAt = Math.min(planningStartedAt, parentCreatedAt);
        parentPlanId = Math.max(
          0,
          Math.round(Number(parents[0].parent_plan_id)) || 0,
        );
      }
    }
    const token = crypto.randomUUID();
    const result = await exec(
      db,
      `INSERT INTO ${plans}(state,lease_token,lease_owner,lease_expires_at,request_ids,inflight_ids,base_commit,retry_count,parent_plan_id,created_at) VALUES('planning',?,?,?,?,?,?,?,?,?)`,
      [
        token,
        mode,
        now + 600_000,
        JSON.stringify(ids),
        JSON.stringify(inflightIds),
        baseCommit || null,
        retryCount,
        retryOf || null,
        now,
      ],
    );
    const planId = Number(
      (result as any)?.meta?.last_row_id ??
        (result as any)?.meta?.last_rowid ??
        0,
    );
    if (!planId) throw new Error("could not create plan");
    const changed = await all(
      db,
      `UPDATE ${table} SET status='planning',status_changed_at=?,last_updated=?,plan_id=?,blocked_reason=NULL WHERE id IN (${placeholders}) AND (status IS NULL OR status='') RETURNING id`,
      [planningStartedAt, now, planId, ...ids],
    );
    // Status-clock triggers add writes to D1's reported change count. Count only
    // rows returned by this outer UPDATE so exact ownership stays exact.
    if (changed.length !== ids.length) {
      await exec(
        db,
        `UPDATE ${plans} SET state='failed',failure_reason='candidate claim changed' WHERE id=?`,
        [planId],
      );
      await exec(
        db,
        `UPDATE ${table} SET status='',status_changed_at=?,last_updated=?,plan_id=NULL WHERE plan_id=? AND status='planning'`,
        [now, now, planId],
      );
      throw new Error("candidate claim lost");
    }
    // The legacy shared-table trigger stamps status_changed_at from
    // last_updated whenever status changes. Restore the first lease timestamp
    // after a same-phase retry so Planning age does not falsely restart.
    if (isSamePlanningPhase && planningStartedAt !== now) {
      await exec(
        db,
        `UPDATE ${table} SET status_changed_at=? WHERE plan_id=? AND status='planning'`,
        [planningStartedAt, planId],
      );
    }
    return {
      ok: true,
      planId,
      token,
      ids,
      mode,
      leaseExpiresAt: now + 600_000,
      retryCount,
      baseCommit: baseCommit || null,
      inflightIds,
      inflightPlan,
    };
  },

  /** Publish a complete implementation brief in one atomic state transition. */
  async adminPublishFeedbackPlan(env, args, ctx) {
    requireAdmin(ctx);
    const planId = Math.round(Number(args?.planId));
    const token = typeof args?.token === "string" ? args.token : "";
    const chosenIds = normalizedFeedbackIds(args?.ids);
    const deferredIds = normalizedFeedbackIds(args?.deferredIds);
    const summary =
      typeof args?.summary === "string"
        ? args.summary.trim().replace(/\s+/g, " ").slice(0, 240)
        : "";
    const planText =
      typeof args?.planText === "string" ? args.planText.trim() : "";
    const items = Array.isArray(args?.items) ? args.items.slice(0, 10) : [];
    if (!planId || !token || !chosenIds.length || !summary || !planText)
      throw new Error("complete plan required");
    if (planText.length > 8000 || planText.split(/\s+/).length > 1000)
      throw new Error("plan exceeds 1,000 words");
    const db = requestsDb(env);
    const table = tables(env).feedback;
    const plans = feedbackPlansTable(env);
    const records = await all(
      db,
      `SELECT request_ids,lease_expires_at FROM ${plans} WHERE id=? AND state='planning' AND lease_token=?`,
      [planId, token],
    );
    if (!records.length || Number(records[0].lease_expires_at) < Date.now())
      throw new Error("planning lease expired");
    const reserved = parsePlanIds(records[0].request_ids);
    const reservedSet = new Set(reserved);
    if (
      chosenIds.some((id) => !reservedSet.has(id)) ||
      deferredIds.some((id) => !reservedSet.has(id))
    )
      throw new Error("plan membership changed");
    const chosenSet = new Set(chosenIds);
    if (deferredIds.some((id) => chosenSet.has(id)))
      throw new Error("chosen and deferred ids overlap");
    const handled = new Set([...chosenIds, ...deferredIds]);
    if (
      handled.size !== reserved.length ||
      reserved.some((id) => !handled.has(id))
    )
      throw new Error("publish must choose or defer every candidate");
    const placeholders = chosenIds.map(() => "?").join(",");
    const rows = await all(
      db,
      `SELECT id,text FROM ${table} WHERE id IN (${placeholders}) AND status='planning' AND plan_id=? ORDER BY id`,
      [...chosenIds, planId],
    );
    if (rows.length !== chosenIds.length)
      throw new Error("planned rows changed");
    const reservedRows = await all(
      db,
      `SELECT id,status,plan_id FROM ${table} WHERE id IN (${reserved.join(",")}) ORDER BY id`,
    );
    if (
      reservedRows.length !== reserved.length ||
      reservedRows.some(
        (row) =>
          Number(row.plan_id) !== planId ||
          !["planning", "blocked"].includes(String(row.status ?? "")),
      )
    )
      throw new Error("reserved rows changed");
    if (
      reservedRows.some(
        (row) => row.status === "blocked" && chosenSet.has(Number(row.id)),
      )
    )
      throw new Error("Held rows must be deferred");
    const expectedPlanningChanges = reservedRows.filter(
      (row) => row.status === "planning",
    ).length;
    const fingerprints = Object.fromEntries(
      rows.map((row) => [String(row.id), feedbackFingerprint(row.text)]),
    );
    const now = Date.now();
    const planJson = JSON.stringify({ items });
    // Publish `ready` last. A crash can therefore leave only an expiring
    // Planning lease—not an immortal ready plan with incomplete membership.
    const prepared = await exec(
      db,
      `UPDATE ${plans} SET request_ids=?,fingerprints=?,plan_json=?,plan_text=?,summary=? WHERE id=? AND state='planning' AND lease_token=? AND lease_expires_at>=?`,
      [
        JSON.stringify(chosenIds),
        JSON.stringify(fingerprints),
        planJson,
        planText,
        summary,
        planId,
        token,
        now,
      ],
    );
    if (Number((prepared as any)?.meta?.changes ?? 0) !== 1)
      throw new Error("planning lease lost");
    const chosenCsv = chosenIds.join(",");
    const moved = await all(
      db,
      `UPDATE ${table}
       SET status=CASE WHEN id IN (${chosenCsv}) THEN 'plan_ready' ELSE '' END,
           status_changed_at=?,last_updated=?,
           plan_id=CASE WHEN id IN (${chosenCsv}) THEN plan_id ELSE NULL END
       WHERE plan_id=? AND status='planning'
       RETURNING id`,
      [now, now, planId],
    );
    if (moved.length !== expectedPlanningChanges) {
      await exec(
        db,
        `UPDATE ${plans} SET state='stale',stale_reason='publish membership changed' WHERE id=? AND state='planning'`,
        [planId],
      );
      await exec(
        db,
        `UPDATE ${table} SET status='',status_changed_at=?,last_updated=?,plan_id=NULL WHERE plan_id=? AND status IN ('planning','plan_ready')`,
        [now, now, planId],
      );
      throw new Error("publish membership changed");
    }
    if (deferredIds.length)
      await exec(
        db,
        `UPDATE ${table} SET plan_id=NULL WHERE plan_id=? AND status='blocked' AND id IN (${deferredIds.join(",")})`,
        [planId],
      );
    const published = await exec(
      db,
      `UPDATE ${plans} SET state='ready',ready_at=? WHERE id=? AND state='planning' AND lease_token=? AND lease_expires_at>=?`,
      [now, planId, token, now],
    );
    if (Number((published as any)?.meta?.changes ?? 0) !== 1) {
      await exec(
        db,
        `UPDATE ${table} SET status='',status_changed_at=?,last_updated=?,plan_id=NULL WHERE plan_id=? AND status='plan_ready'`,
        [now, now, planId],
      );
      throw new Error("planning lease lost during publish");
    }
    return { ok: true, planId, ids: chosenIds, deferredIds };
  },

  /** Claim exactly one ready plan. No row can move while Working/Handoff exists. */
  async adminClaimFeedbackPlan(env, args, ctx) {
    requireAdmin(ctx);
    const planId = Math.round(Number(args?.planId));
    if (!planId) throw new Error("plan id required");
    const db = requestsDb(env);
    const table = tables(env).feedback;
    const plans = feedbackPlansTable(env);
    const records = await all(
      db,
      `SELECT request_ids,fingerprints,summary,plan_text,plan_json,base_commit,inflight_ids FROM ${plans} WHERE id=? AND state='ready'`,
      [planId],
    );
    if (!records.length) throw new Error("plan is not ready");
    const ids = parsePlanIds(records[0].request_ids);
    const fingerprints = JSON.parse(records[0].fingerprints || "{}");
    const placeholders = ids.map(() => "?").join(",");
    const rows = await all(
      db,
      `SELECT id,text,status,plan_id FROM ${table} WHERE id IN (${placeholders}) ORDER BY id`,
      ids,
    );
    const valid =
      rows.length === ids.length &&
      rows.every(
        (row) =>
          row.status === "plan_ready" &&
          Number(row.plan_id) === planId &&
          fingerprints[String(row.id)] === feedbackFingerprint(row.text),
      );
    const active = await all(
      db,
      `SELECT id FROM ${table} WHERE status IN ('seen','handoff') LIMIT 1`,
    );
    if (!valid || active.length)
      throw new Error(
        active.length ? "builder lane is busy" : "plan content is stale",
      );
    const now = Date.now();
    const changed = await all(
      db,
      `UPDATE ${table} SET status='seen',status_changed_at=?,last_updated=? WHERE id IN (${placeholders}) AND status='plan_ready' AND plan_id=? AND NOT EXISTS (SELECT 1 FROM ${table} WHERE status IN ('seen','handoff')) RETURNING id`,
      [now, now, ...ids, planId],
    );
    if (changed.length !== ids.length) throw new Error("plan claim lost");
    const claimed = await exec(
      db,
      `UPDATE ${plans} SET state='claimed',claimed_at=? WHERE id=? AND state='ready'`,
      [now, planId],
    );
    if (Number((claimed as any)?.meta?.changes ?? 0) !== 1) {
      await exec(
        db,
        `UPDATE ${table} SET status='plan_ready',status_changed_at=?,last_updated=? WHERE plan_id=? AND status='seen'`,
        [now, now, planId],
      );
      throw new Error("plan claim lost");
    }
    return {
      ok: true,
      planId,
      ids,
      summary: records[0].summary,
      planText: records[0].plan_text,
      items: JSON.parse(records[0].plan_json || "{}").items ?? [],
    };
  },

  /** Expire a planning lease or invalidate a ready plan without stalling work. */
  async adminFailFeedbackPlan(env, args, ctx) {
    requireAdmin(ctx);
    const planId = Math.round(Number(args?.planId));
    const reason =
      typeof args?.reason === "string"
        ? args.reason.trim().slice(0, 500)
        : "plan validation failed";
    const force = args?.force === true;
    const db = requestsDb(env);
    const table = tables(env).feedback;
    const plans = feedbackPlansTable(env);
    const rows = await all(
      db,
      `SELECT state,lease_expires_at,retry_count FROM ${plans} WHERE id=?`,
      [planId],
    );
    if (!rows.length || !["planning", "ready"].includes(rows[0].state))
      return { ok: true, changed: 0 };
    if (
      rows[0].state === "planning" &&
      !force &&
      Number(rows[0].lease_expires_at) > Date.now()
    )
      throw new Error("planning lease is still healthy");
    const nextState = rows[0].state === "planning" ? "failed" : "stale";
    const now = Date.now();
    // Release rows before closing the plan. A crash leaves a visible future
    // plan that the next poll can safely fail again, never orphaned Planning
    // or Plan-ready rows whose owner has disappeared.
    await exec(
      db,
      `UPDATE ${table} SET status='',status_changed_at=?,last_updated=?,plan_id=NULL,blocked_reason=? WHERE plan_id=? AND status IN ('planning','plan_ready')`,
      [now, now, `Returned to Later: ${reason}`, planId],
    );
    const closed = await exec(
      db,
      `UPDATE ${plans} SET state=?,failure_reason=CASE WHEN ?='failed' THEN ? ELSE failure_reason END,stale_reason=CASE WHEN ?='stale' THEN ? ELSE stale_reason END WHERE id=? AND state IN ('planning','ready')`,
      [nextState, nextState, reason, nextState, reason, planId],
    );
    await exec(
      db,
      `UPDATE ${table} SET plan_id=NULL WHERE plan_id=? AND status='blocked'`,
      [planId],
    );
    return {
      ok: true,
      changed: Number((closed as any)?.meta?.changes ?? 0),
      retryCount: Number(rows[0].retry_count ?? 0),
      priorState: rows[0].state,
    };
  },

  /**
   * One authenticated, batched watcher read. The hook uses this Worker-bound
   * path first so a Cloudflare management API outage does not make a healthy
   * app queue look empty; wrangler/D1 remains the hook's fallback.
   */
  async queueSnapshot(env, args, ctx) {
    requireAdmin(ctx);
    const db = requestsDb(env);
    const fbTable = tables(env).feedback;
    const naTable = tables(env).newAppRequests;
    const ownedIds = parseQueueSnapshotOwnedIds(args?.ownedIds);
    const projection = `id, status, last_updated, who, summary, blocked_reason, plan_id, CASE WHEN status IN ('planning','plan_ready') THEN text ELSE substr(text,1,80) END AS text`;
    const ownedSql = ownedIds.length
      ? `SELECT ${projection} FROM ${fbTable} WHERE id IN (${ownedIds.map(() => "?").join(",")}) ORDER BY id DESC`
      : `SELECT ${projection} FROM ${fbTable} WHERE 0`;
    const ownedStatement = ownedIds.length ? db.prepare(ownedSql).bind(...ownedIds) : db.prepare(ownedSql);
    const activeSql = `SELECT ${projection} FROM ${fbTable} WHERE status IN ('planning','plan_ready','seen','handoff','needs_permission') ORDER BY id DESC`;
    const canceledSql = `SELECT ${projection} FROM ${fbTable} WHERE summary = '${CANCELED_SUMMARY}' ORDER BY id DESC`;
    let allRows: any[] = [];
    let fbRows: any[] = [];
    let naRows: any[] = [];
    let permRows: any[] = [];
    let planRows: any[] = [];
    // Production D1 always exposes batch(). Only test doubles that genuinely
    // omit it may use sequential reads; a rejected production batch must
    // propagate rather than being reinterpreted as an unsupported batch API.
    if (typeof (db as any).batch === "function") {
      const results = await db.batch([
        ownedStatement,
        db.prepare(activeSql),
        db.prepare(canceledSql),
        db.prepare(`SELECT id, text, who, NULL as app_title, 'feedback' as kind, datetime(created_at/1000,'unixepoch') AS at_utc FROM ${fbTable} WHERE status IS NULL OR status = '' ORDER BY id ASC`),
        db.prepare(`SELECT id, last_updated FROM ${fbTable} WHERE status = 'needs_permission'`),
        db.prepare(`SELECT id,state,lease_expires_at,request_ids,inflight_ids,base_commit,summary,retry_count,parent_plan_id,created_at,ready_at FROM ${feedbackPlansTable(env)} WHERE state IN ('planning','ready') ORDER BY id ASC`),
      ]);
      allRows = mergeQueueSnapshotRows(
        (results[0] as any).results ?? [],
        (results[1] as any).results ?? [],
        (results[2] as any).results ?? [],
      );
      fbRows = (results[3] as any).results ?? [];
      permRows = (results[4] as any).results ?? [];
      planRows = (results[5] as any).results ?? [];
    } else {
      // Some local test doubles intentionally have no batch method. Required
      // branches remain fail-closed here too: never merge a partial union.
      const ownedRows = ownedIds.length ? await all(db, ownedSql, ownedIds) : [];
      const activeRows = await all(db, activeSql);
      const canceledRows = await all(db, canceledSql);
      allRows = mergeQueueSnapshotRows(ownedRows, activeRows, canceledRows);
      try { fbRows = await all(db, `SELECT id, text, who, NULL as app_title, 'feedback' as kind, datetime(created_at/1000,'unixepoch') AS at_utc FROM ${fbTable} WHERE status IS NULL OR status = '' ORDER BY id ASC`); } catch { fbRows = []; }
      try { permRows = await all(db, `SELECT id, last_updated FROM ${fbTable} WHERE status = 'needs_permission'`); } catch { permRows = []; }
      try { planRows = await all(db, `SELECT id,state,lease_expires_at,request_ids,inflight_ids,base_commit,summary,retry_count,parent_plan_id,created_at,ready_at FROM ${feedbackPlansTable(env)} WHERE state IN ('planning','ready') ORDER BY id ASC`); } catch { planRows = []; }
    }
    // Clones strip the launcher table. Missing-table tolerance keeps this
    // shared action reusable in both launcher and ordinary-app builds.
    try {
      naRows = await all(db, `SELECT id, text, who, app_title, 'new_app' as kind, datetime(created_at/1000,'unixepoch') AS at_utc FROM ${naTable} WHERE status IS NULL OR status = '' ORDER BY id ASC`);
    } catch {
      naRows = [];
    }
    return { all: allRows, fb: fbRows, na: naRows, perm: permRows, plans: planRows, serverTime: Date.now() };
  },

  async discardFeedbackAttachments(env, args, ctx) {
    const who = ctx?.who ?? null;
    if (!who) throw new Error("sign in first");
    if (!env.FEEDBACK_ATTACHMENTS)
      throw new Error("feedback attachment bucket unavailable");
    const rawKeys = Array.isArray(args?.keys) ? args.keys : [];
    const prefix = `feedback/${who}/`;
    const keys = rawKeys
      .filter(
        (key: unknown): key is string =>
          typeof key === "string" && key.startsWith(prefix),
      )
      .slice(0, 8);
    if (keys.length) await env.FEEDBACK_ATTACHMENTS.delete(keys);
    return { ok: true, deleted: keys.length };
  },

  async adminCleanupFeedbackAttachments(env, args, ctx) {
    requireAdmin(ctx);
    if (!env.FEEDBACK_ATTACHMENTS)
      throw new Error("feedback attachment bucket unavailable");
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const cursor =
      typeof args?.cursor === "string" &&
      args.cursor.length > 0 &&
      args.cursor.length <= 2048
        ? args.cursor
        : undefined;
    const listOptions: R2ListOptions = {
      prefix: "feedback/",
      limit: 500,
    };
    if (cursor) listOptions.cursor = cursor;
    const listed = await env.FEEDBACK_ATTACHMENTS.list(listOptions);
    const stale = listed.objects.filter(
      (object) => object.uploaded.getTime() < cutoff,
    );
    const removed: string[] = [];
    for (const object of stale) {
      const referenced = await all(
        requestsDb(env),
        `SELECT id FROM ${tables(env).feedback} WHERE INSTR(text, ?) > 0 LIMIT 1`,
        [object.key],
      );
      if (!referenced.length) removed.push(object.key);
    }
    if (removed.length) await env.FEEDBACK_ATTACHMENTS.delete(removed);
    return {
      ok: true,
      scanned: listed.objects.length,
      deleted: removed.length,
      truncated: listed.truncated,
      cursor: listed.truncated ? (listed.cursor ?? "") : "",
    };
  },

  async submitFeedback(env, args, ctx) {
    const raw = typeof args?.text === "string" ? args.text : "";
    if (!raw.trim()) throw new Error("feedback text is required");
    if (raw.length > 4000) throw new Error("feedback too long (4k max)");
    // Store exact text as typed; identity comes ONLY from auth context.
    const who = ctx?.who ?? "local-dev";
    const now = Date.now();
    await exec(
      requestsDb(env),
      `INSERT INTO ${tables(env).feedback} (text, created_at, last_updated, status_changed_at, who) VALUES (?, ?, ?, ?, ?)`,
      [raw, now, now, now, who],
    );
    return { ok: true };
  },

  async feedbackStatus(env, args, ctx) {
    const who = ctx?.who ?? null;
    const empty = { results: [], total_count: 0, section_counts: { attention: 0, progress: 0, up_next: 0, later: 0 }, has_more: false, next_cursor: null };
    if (!who) return empty;
    const db = requestsDb(env);
    const table = tables(env).feedback;
    const plans = feedbackPlansTable(env);
    const pageSize = Math.min(25, Math.max(1, Math.round(Number(args?.limit) || 10)));
    let cursor: { rank: number; createdAt: number; kind: string; id: number } | null = null;
    if (typeof args?.cursor === "string" && args.cursor.length <= 512) {
      try {
        const parsed = JSON.parse(atob(args.cursor));
        if (Number.isInteger(parsed.rank) && Number.isFinite(parsed.createdAt) && /^(feedback|new_app)$/.test(parsed.kind) && Number.isInteger(parsed.id)) cursor = parsed;
      } catch { throw new Error("invalid queue cursor"); }
    }
    const feedbackSource = `SELECT 'feedback' AS row_kind, f.id, f.text, f.who, NULL AS app_title, f.status, f.blocked_reason,
      f.created_at, COALESCE(f.created_at,f.id) AS created_at_sort, f.last_updated, f.status_changed_at, f.progress, f.plan_id,
      p.summary AS plan_summary, p.plan_text,
      CASE WHEN f.status IN ('blocked','needs_permission') THEN 0 WHEN f.status IN ('seen','handoff') THEN 1
           WHEN f.status IN ('planning','plan_ready','batching') THEN 2 ELSE 3 END AS rank
      FROM ${table} f LEFT JOIN ${plans} p ON p.id=f.plan_id
      WHERE (f.summary IS NULL OR f.summary != '${CANCELED_SUMMARY}')
        AND (f.status IS NULL OR f.status='' OR f.status IN ('planning','plan_ready','batching','seen','handoff','blocked','needs_permission'))`;
    const newAppSource = `SELECT 'new_app' AS row_kind, n.id, n.text, n.who, n.app_title, n.status, n.blocked_reason,
      n.created_at, COALESCE(n.created_at,n.id) AS created_at_sort, n.last_updated, n.status_changed_at, n.progress,
      NULL AS plan_id, NULL AS plan_summary, NULL AS plan_text,
      CASE WHEN n.status IN ('blocked','needs_permission') THEN 0 WHEN n.status IN ('seen','handoff') THEN 1
           WHEN n.status='batching' THEN 2 ELSE 3 END AS rank
      FROM ${tables(env).newAppRequests} n
      WHERE n.who=? AND (n.status IS NULL OR n.status='' OR n.status IN ('batching','seen','handoff','blocked','needs_permission'))`;
    const load = async (includeNewApps: boolean) => {
      const source = includeNewApps ? `${feedbackSource} UNION ALL ${newAppSource}` : feedbackSource;
      const sourceParams = includeNewApps ? [who] : [];
      const countRows = await all(db, `WITH queue_rows AS (${source}) SELECT rank,COUNT(*) AS count FROM queue_rows GROUP BY rank`, sourceParams);
      const cursorSql = cursor ? `WHERE (rank,created_at_sort,row_kind,id) > (?,?,?,?)` : "";
      const pageParams = [...sourceParams, ...(cursor ? [cursor.rank, cursor.createdAt, cursor.kind, cursor.id] : []), pageSize + 1];
      const rows = await all(db, `WITH queue_rows AS (${source}) SELECT * FROM queue_rows ${cursorSql} ORDER BY rank ASC,created_at_sort ASC,row_kind ASC,id ASC LIMIT ?`, pageParams);
      return { countRows, rows };
    };
    let loaded: { countRows: any[]; rows: any[] };
    try {
      loaded = await load(true);
    } catch {
      // Blank clones intentionally have no launcher table. They use the same
      // bounded feedback-only contract without changing client behavior.
      loaded = await load(false);
    }
    const hasMore = loaded.rows.length > pageSize;
    const pageRows = loaded.rows.slice(0, pageSize);
    const counts = { attention: 0, progress: 0, up_next: 0, later: 0 };
    for (const row of loaded.countRows) {
      const count = Number(row.count) || 0;
      if (Number(row.rank) === 0) counts.attention = count;
      else if (Number(row.rank) === 1) counts.progress = count;
      else if (Number(row.rank) === 2) counts.up_next = count;
      else if (Number(row.rank) === 3) counts.later = count;
    }
    const results = pageRows.map(r => {
      let progress: Array<[number, string]> | null = null;
      try {
        const raw = r.progress;
        if (typeof raw === "string" && raw.trim()) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) progress = parsed as any;
        } else if (Array.isArray(raw)) progress = raw as any;
      } catch { progress = null; }
      return {
        kind: r.row_kind as "feedback" | "new_app",
        id: Number(r.id), text: String(r.text ?? ""), who: (r.who as string | null) ?? null,
        app_title: (r.app_title as string | null) ?? null,
        status: r.status === "planning" ? "planning" as const : r.status === "plan_ready" ? "plan_ready" as const
          : r.status === "batching" ? "batching" as const : r.status === "seen" ? "in_progress" as const
          : r.status === "handoff" ? "handoff" as const : r.status === "needs_permission" ? "needs_permission" as const
          : r.status === "blocked" ? "blocked" as const : "submitted" as const,
        reason: (r.blocked_reason as string | null) ?? null,
        created_at: r.created_at == null ? null : Number(r.created_at), updated_at: r.last_updated == null ? null : Number(r.last_updated),
        status_changed_at: r.status_changed_at == null ? null : Number(r.status_changed_at), progress,
        plan_id: r.plan_id == null ? null : Number(r.plan_id), plan_summary: (r.plan_summary as string | null) ?? null,
        plan_text: (r.plan_text as string | null) ?? null,
      };
    });
    const last = pageRows.at(-1);
    return {
      results,
      total_count: counts.attention + counts.progress + counts.up_next + counts.later,
      section_counts: counts,
      has_more: hasMore,
      next_cursor: hasMore && last ? btoa(JSON.stringify({ rank: Number(last.rank), createdAt: Number(last.created_at_sort), kind: String(last.row_kind), id: Number(last.id) })) : null,
    };
  },

  async appendFeedbackProgress(env, args, ctx) {
    requireAdmin(ctx);
    const id = Math.round(Number(args?.id));
    if (!Number.isFinite(id) || id < 1) throw new Error("id required");
    const note =
      typeof args?.note === "string"
        ? args.note.trim().replace(/\s+/g, " ").slice(0, 80)
        : "";
    if (!note) throw new Error("note required");
    const tbl = tables(env).feedback;
    const now = Date.now();
    // One SQL statement appends against the current JSON value, so concurrent
    // builders cannot overwrite each other's read-modify-write snapshots.
    const written = await exec(
      requestsDb(env),
      `UPDATE ${tbl}
      SET progress = json_insert(CASE WHEN json_valid(progress) AND json_array_length(progress) >= 30 THEN json_remove(progress, '$[0]') WHEN json_valid(progress) THEN progress ELSE '[]' END, '$[#]', json_array(?, ?)),
          last_updated = ?
      WHERE id = ? AND status = 'seen' AND (summary IS NULL OR summary != ?)`,
      [now, note, now, id, CANCELED_SUMMARY],
    );
    if (!Number((written as any)?.meta?.changes ?? 0)) {
      const exists = await all(
        requestsDb(env),
        `SELECT id FROM ${tbl} WHERE id = ? LIMIT 1`,
        [id],
      );
      if (!exists.length) throw new Error("feedback request not found");
      throw new Error("request canceled or no longer active");
    }
    return { ok: true, at: now };
  },

  /**
   * Authenticated status writer used by watcher/build helpers when wrangler's
   * management API is unavailable. Empty status means pending.
   */
  async adminSetFeedbackStatus(env, args, ctx) {
    requireAdmin(ctx);
    const allowed = new Set(["", "planning", "plan_ready", "seen", "handoff", "completed", "rejected", "blocked", "needs_permission"]);
    const status = typeof args?.status === "string" ? args.status : null;
    if (status === null || !allowed.has(status)) throw new Error("invalid status");
    const ids: number[] = [...new Set<number>((Array.isArray(args?.ids) ? args.ids : [])
      .map((n: unknown) => Math.round(Number(n)))
      .filter((n: number) => Number.isFinite(n) && n > 0))];
    if (!ids.length) throw new Error("no valid ids");
    const reason = typeof args?.reason === "string" && args.reason.trim() ? args.reason.trim().slice(0, 500) : null;
    const summary = typeof args?.summary === "string" && args.summary.trim() ? args.summary.trim().slice(0, 120) : null;
    const summaries = new Map<number, string>();
    if (args?.summaries != null) {
      if (!args.summaries || typeof args.summaries !== "object" || Array.isArray(args.summaries)) throw new Error("invalid summaries");
      const allowedIds = new Set(ids);
      for (const [rawId, rawSummary] of Object.entries(args.summaries as Record<string, unknown>)) {
        const id = Math.round(Number(rawId));
        const value = typeof rawSummary === "string" ? rawSummary.trim().slice(0, 120) : "";
        if (!allowedIds.has(id) || !value) throw new Error("invalid summaries");
        summaries.set(id, value);
      }
      if (status !== "completed" || summary || summaries.size !== ids.length) throw new Error("batch completion needs one summary per id");
    }
    const expectedAllowed = new Set(["pending", "planning", "plan_ready", "seen", "handoff", "needs_permission"]);
    const expectedStatus = typeof args?.expectedStatus === "string" && expectedAllowed.has(args.expectedStatus)
      ? args.expectedStatus
      : null;
    if (args?.expectedStatus != null && !expectedStatus) throw new Error("invalid expected status");
    const requireAll = args?.requireAll === true;
    if (requireAll && !expectedStatus) throw new Error("requireAll needs an expected status");
    const placeholders = ids.map(() => "?").join(",");
    const now = Date.now();
    const table = tables(env).feedback;
    const pendingExpected = expectedStatus === "pending";
    const expectedPredicate = pendingExpected ? "(status IS NULL OR status = '')" : "status = ?";
    const statusWhere = expectedStatus ? ` AND ${expectedPredicate}` : "";
    // Exact multi-row CAS is all-or-none. A sibling that changes state makes
    // the scalar count guard false before this UPDATE touches any row.
    const allWhere = requireAll
      ? ` AND (SELECT COUNT(*) FROM ${table} WHERE id IN (${ids.join(",")}) AND ${expectedPredicate} AND (summary IS NULL OR summary != ?)) = ?`
      : "";
    const expectedWhere = `${statusWhere}${allWhere} AND (summary IS NULL OR summary != ?)`;
    let sql: string;
    let values: unknown[];
    const expectedBindings = expectedStatus && !pendingExpected ? [expectedStatus] : [];
    const guardValues = [
      ...expectedBindings,
      ...(requireAll ? [...expectedBindings, CANCELED_SUMMARY, ids.length] : []),
      CANCELED_SUMMARY,
    ];
    const statusClock = "status_changed_at = CASE WHEN COALESCE(NULLIF(status, ''), '') = COALESCE(NULLIF(?, ''), '') THEN status_changed_at ELSE ? END";
    if (summaries.size) {
      const cases = ids.map(() => "WHEN ? THEN ?").join(" ");
      sql = `UPDATE ${table} SET ${statusClock}, status = ?, last_updated = ?, blocked_reason = ?, summary = CASE id ${cases} ELSE summary END WHERE id IN (${placeholders})${expectedWhere}`;
      values = [status, now, status, now, reason, ...ids.flatMap(id => [id, summaries.get(id)!]), ...ids, ...guardValues];
    } else if (summary) {
      sql = `UPDATE ${table} SET ${statusClock}, status = ?, last_updated = ?, blocked_reason = ?, summary = ? WHERE id IN (${placeholders})${expectedWhere}`;
      values = [status, now, status, now, reason, summary, ...ids, ...guardValues];
    } else {
      sql = `UPDATE ${table} SET ${statusClock}, status = ?, last_updated = ?, blocked_reason = ? WHERE id IN (${placeholders})${expectedWhere}`;
      values = [status, now, status, now, reason, ...ids, ...guardValues];
    }
    const db = requestsDb(env);
    const changedRows = await all(db, `${sql} RETURNING id`, values);
    const changed = changedRows.length;
    if (changed && (status === "completed" || status === "rejected" || status === "blocked")) {
      await exec(db, `UPDATE ${feedbackPlansTable(env)} SET state='consumed',consumed_at=? WHERE state='claimed' AND id IN (SELECT DISTINCT plan_id FROM ${table} WHERE id IN (${placeholders}) AND plan_id IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM ${table} member WHERE member.plan_id=${feedbackPlansTable(env)}.id AND member.status IN ('planning','plan_ready','seen','handoff','needs_permission'))`, [now, ...ids]);
    }
    return { ok: true, changed, at: now };
  },

  async editFeedback(env, args, ctx) {
    // Any signed-in collaborator can edit any pending, held, or permission-
    // parked request. Editing explicitly resubmits it: clear old state/history
    // and return it to pending so the watcher can pick up the revised text.
    // Planning and Plan-ready edits are allowed and salvage unaffected plan
    // members. A builder claim racing this edit still resolves via the status
    // compare-and-swap: once Working, the edit loses safely.
    const who = ctx?.who ?? null;
    if (!who) throw new Error("sign in first");
    const id = Math.round(Number(args?.id));
    if (!Number.isFinite(id)) throw new Error("id is required");
    const raw = typeof args?.text === "string" ? args.text.trim() : "";
    if (!raw) throw new Error("feedback text is required");
    if (raw.length > 4000) throw new Error("feedback too long (4k max)");
    const db = requestsDb(env); const table = tables(env).feedback;
    const prior = await all(db, `SELECT status,plan_id FROM ${table} WHERE id=?`, [id]);
    const planId = Number(prior[0]?.plan_id ?? 0);
    const r = await exec(db,
      `UPDATE ${table}
       SET text = ?, status_changed_at = CASE WHEN COALESCE(NULLIF(status, ''), '') = '' THEN status_changed_at ELSE ? END, status = '', last_updated = ?, blocked_reason = NULL, summary = NULL, progress = NULL, plan_id=NULL
       WHERE id = ? AND (status IS NULL OR status = '' OR status = 'planning' OR status = 'plan_ready' OR status = 'blocked' OR status = 'needs_permission')`,
      (() => { const now = Date.now(); return [raw, now, now, id]; })());
    const changed = Number((r as any)?.meta?.changes ?? 0);
    if (!changed) throw new Error("too late — it's already being worked on");
    const ownerPlanId = await futurePlanIdForMember(env, planId, id);
    if (ownerPlanId) await salvagePlanAfterMemberChange(env, ownerPlanId, id, `Request #${id} was edited and needs replanning.`);
    return { ok: true };
  },

  async feedbackRequestState(env, args, ctx) {
    requireAdmin(ctx);
    const id = Math.round(Number(args?.id));
    if (!Number.isFinite(id) || id < 1) throw new Error("id is required");
    const rows = await all(
      requestsDb(env),
      `SELECT status, summary FROM ${tables(env).feedback} WHERE id = ?`,
      [id],
    );
    if (!rows.length) return { exists: false, status: null, summary: null };
    return {
      exists: true,
      status: rows[0].status ?? "",
      summary: rows[0].summary ?? null,
    };
  },

  async cancelFeedback(env, args, ctx) {
    // Only never-started pending requests disappear immediately. Active, handed-off, parked,
    // and blocked requests become an invisible rejected tombstone so the watcher
    // can abandon the whole request-owned batch before finalizing cancellation.
    const who = ctx?.who ?? null;
    if (!who) throw new Error("sign in first");
    const id = Math.round(Number(args?.id));
    if (!Number.isFinite(id)) throw new Error("id is required");
    const db = requestsDb(env);
    const tbl = tables(env).feedback;
    const now = Date.now();
    const prior = await all(db, `SELECT plan_id FROM ${tbl} WHERE id=?`, [id]);
    const planId = Number(prior[0]?.plan_id ?? 0);
    // This UPDATE itself is the cancel CAS—there is intentionally no SELECT
    // followed by an id-only write. A final builder check normally runs just
    // before release, but cancellation remains available and recoverable.
    const active = await exec(db,
      `UPDATE ${tbl}
       SET status_changed_at = ?, status = 'rejected', last_updated = ?, summary = ?, blocked_reason = ? || status
       WHERE id = ? AND status IN ('planning','plan_ready','seen','handoff','needs_permission','blocked')
         AND (summary IS NULL OR summary != ?)`,
      [now, now, CANCELED_SUMMARY, CANCELED_FROM_PREFIX, id, CANCELED_SUMMARY]);
    if (Number((active as any)?.meta?.changes ?? 0)) {
      const ownerPlanId = await futurePlanIdForMember(env, planId, id);
      if (ownerPlanId) await salvagePlanAfterMemberChange(env, ownerPlanId, id, `Request #${id} was canceled; unaffected work was kept.`);
      return { ok: true, active: true };
    }
    const deleted = await exec(db,
      `DELETE FROM ${tbl}
       WHERE id = ? AND (status IS NULL OR status = '')`,
      [id]);
    if (Number((deleted as any)?.meta?.changes ?? 0)) {
      return { ok: true, active: false };
    }
    // Close the tiny claim race between the first UPDATE and DELETE.
    const raced = await exec(db,
      `UPDATE ${tbl}
       SET status_changed_at = ?, status = 'rejected', last_updated = ?, summary = ?, blocked_reason = ? || status
       WHERE id = ? AND status IN ('planning','plan_ready','seen','handoff','needs_permission','blocked')
         AND (summary IS NULL OR summary != ?)`,
      [now, now, CANCELED_SUMMARY, CANCELED_FROM_PREFIX, id, CANCELED_SUMMARY]);
    if (Number((raced as any)?.meta?.changes ?? 0)) {
      const racedOwner = await futurePlanIdForMember(env, planId, id);
      if (racedOwner) await salvagePlanAfterMemberChange(env, racedOwner, id, `Request #${id} was canceled; unaffected work was kept.`);
      return { ok: true, active: true };
    }
    throw new Error("too late — it is already finished or gone");
  },

  async listChangelog(env, args) {
    const limit = Math.max(1, Math.min(25, Math.round(Number(args?.limit ?? 10)) || 10));
    const beforeTs = Number(args?.before?.ts);
    const beforeId = Number(args?.before?.id);
    const hasBefore = Number.isFinite(beforeTs) && Number.isFinite(beforeId);
    const search = typeof args?.search === "string" ? args.search.trim().slice(0, 200) : "";
    const whereSearch = search
      ? " AND (INSTR(LOWER(COALESCE(f.text, '')), LOWER(?)) > 0 OR INSTR(LOWER(COALESCE(f.summary, '')), LOWER(?)) > 0 OR INSTR(LOWER(COALESCE(p.summary, '')), LOWER(?)) > 0 OR INSTR(LOWER(COALESCE(p.plan_text, '')), LOWER(?)) > 0)"
      : "";
    const whereCursor = hasBefore
      ? " AND (COALESCE(f.last_updated, f.created_at) < ? OR (COALESCE(f.last_updated, f.created_at) = ? AND f.id < ?))"
      : "";
    const params: any[] = [];
    if (search) params.push(search, search, search, search);
    if (hasBefore) params.push(beforeTs, beforeTs, beforeId);
    const table = tables(env).feedback;
    const plans = feedbackPlansTable(env);
    const rows = await all(
      requestsDb(env),
      `SELECT f.id, f.text, f.status, f.who, f.blocked_reason, f.summary, f.created_at, f.last_updated,
              f.plan_id, p.summary AS plan_summary, p.plan_text
       FROM ${table} f LEFT JOIN ${plans} p ON p.id=f.plan_id
       WHERE (f.summary IS NULL OR f.summary != '${CANCELED_SUMMARY}')
         AND (f.status IN ('completed','rejected') OR (f.summary IS NOT NULL AND COALESCE(f.status,'') NOT IN ('','planning','plan_ready','seen','handoff','blocked','needs_permission')))${whereSearch}${whereCursor}
       ORDER BY COALESCE(f.last_updated, f.created_at) DESC, f.id DESC LIMIT ${limit + 1}`,
      params,
    );
    const hasMore = rows.length > limit;
    if (hasMore) rows.length = limit;
    return {
      has_more: hasMore,
      results: rows.map(r => ({
        id: r.id as number,
        text: r.text as string,
        status: (r.status as string | null) ?? null,
        who: (r.who as string | null) ?? null,
        reason: (r.blocked_reason as string | null) ?? null,
        summary: (r.summary as string | null) ?? null,
        created_at: (r.created_at as number | null) ?? null,
        updated_at: (r.last_updated as number | null) ?? null,
        plan_id: r.plan_id == null ? null : Number(r.plan_id),
        plan_summary: (r.plan_summary as string | null) ?? null,
        plan_text: (r.plan_text as string | null) ?? null,
      })),
    };
  },

  async submitNewAppRequest(env, args, ctx) {
    const raw = typeof args?.text === "string" ? args.text : "";
    const titleRaw =
      typeof args?.app_title === "string"
        ? args.app_title.trim().slice(0, 80)
        : "";
    const accessMode = new Set(["public", "shared", "private"]).has(
      args?.access_mode,
    )
      ? (args.access_mode as "public" | "shared" | "private")
      : "shared";
    const showInstallPrompt =
      typeof args?.show_install_prompt === "boolean"
        ? args.show_install_prompt
        : true;
    if (!raw.trim()) throw new Error("app description is required");
    if (raw.length > 4000) throw new Error("description too long (4k max)");
    const who = ctx?.who ?? "local-dev";
    const now = Date.now();
    // Keep clone configuration in the request itself so every launcher worker
    // sees the exact deterministic command inputs without a schema migration
    // or an inference step.
    const setup = [
      "<app-setup>",
      `- access mode: ${accessMode}`,
      `- Home Screen prompt: ${showInstallPrompt ? "on" : "off"}`,
      `- deterministic clone args: --access-mode ${accessMode} --install-prompt ${showInstallPrompt ? "on" : "off"}`,
      "</app-setup>",
    ].join("\n");
    await exec(
      requestsDb(env),
      `INSERT INTO ${tables(env).newAppRequests} (text, app_title, created_at, last_updated, status_changed_at, who) VALUES (?, ?, ?, ?, ?, ?)`,
      [`${raw.trim()}\n\n${setup}`, titleRaw || null, now, now, now, who],
    );
    return { ok: true };
  },

  async newAppRequestHistory(env, args, ctx) {
    const who = ctx?.who ?? null;
    if (!who) return { results: [], has_more: false };
    const limit = Math.min(50, Math.max(1, Math.round(Number(args?.limit) || 20)));
    const search = typeof args?.search === "string" ? args.search.trim().slice(0, 120) : "";
    const beforeTs = Number(args?.before?.ts);
    const beforeId = Number(args?.before?.id);
    const hasBefore = Number.isFinite(beforeTs) && Number.isInteger(beforeId) && beforeId > 0;
    const where = ["who = ?", "status IN ('completed','rejected')"];
    const params: any[] = [who];
    if (search) {
      where.push("(LOWER(COALESCE(app_title,'')) LIKE ? OR LOWER(text) LIKE ? OR CAST(id AS TEXT) = ?)");
      const term = `%${search.toLowerCase()}%`;
      params.push(term, term, search);
    }
    if (hasBefore) {
      where.push("(COALESCE(last_updated,created_at,id) < ? OR (COALESCE(last_updated,created_at,id) = ? AND id < ?))");
      params.push(beforeTs, beforeTs, beforeId);
    }
    params.push(limit + 1);
    const rows = await all(
      requestsDb(env),
      `SELECT id,text,app_title,status,blocked_reason,created_at,last_updated,status_changed_at,who
       FROM ${tables(env).newAppRequests}
       WHERE ${where.join(" AND ")}
       ORDER BY COALESCE(last_updated,created_at,id) DESC,id DESC LIMIT ?`,
      params,
    );
    return {
      results: rows.slice(0, limit).map(r => ({
        id: Number(r.id),
        text: String(r.text ?? ""),
        app_title: (r.app_title as string | null) ?? null,
        status: r.status === "rejected" ? "rejected" : "completed",
        reason: (r.blocked_reason as string | null) ?? null,
        who: (r.who as string | null) ?? null,
        created_at: (r.created_at as number | null) ?? null,
        updated_at: (r.last_updated as number | null) ?? null,
        status_changed_at: (r.status_changed_at as number | null) ?? null,
      })),
      has_more: rows.length > limit,
    };
  },

  async newAppRequestStatus(env, _args, ctx) {
    const who = ctx?.who ?? null;
    if (!who) return { results: [] };
    let rows: any[];
    try {
      rows = await all(
        requestsDb(env),
        `SELECT id, text, app_title, status, blocked_reason, created_at, last_updated, status_changed_at, progress FROM ${tables(env).newAppRequests}
         WHERE who = ?
           AND (status IS NULL OR status = '' OR status = 'seen' OR status = 'batching' OR status = 'handoff'
                OR status = 'blocked' OR status = 'needs_permission')
         ORDER BY id DESC LIMIT 20`,
        [who],
      );
    } catch {
      rows = await all(
        requestsDb(env),
        `SELECT id, text, app_title, status, blocked_reason, created_at, last_updated, status_changed_at FROM ${tables(env).newAppRequests}
         WHERE who = ?
           AND (status IS NULL OR status = '' OR status = 'seen' OR status = 'batching' OR status = 'handoff'
                OR status = 'blocked' OR status = 'needs_permission')
         ORDER BY id DESC LIMIT 20`,
        [who],
      );
    }
    return {
      results: sortQueueRows(rows).map((r) => {
        let progress: Array<[number, string]> | null = null;
        try {
          const raw = (r as any).progress;
          if (typeof raw === "string" && raw.trim()) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) progress = parsed as any;
          } else if (Array.isArray(raw)) progress = raw as any;
        } catch {
          progress = null;
        }
        return {
          id: r.id as number,
          text: r.text as string,
          app_title: r.app_title as string | null,
          status:
            r.status === "batching"
              ? ("batching" as const)
              : r.status === "seen"
                ? ("in_progress" as const)
                : r.status === "handoff"
                  ? ("handoff" as const)
                  : r.status === "needs_permission"
                    ? ("needs_permission" as const)
                    : r.status === "blocked"
                      ? ("blocked" as const)
                      : ("submitted" as const),
          reason: r.blocked_reason as string | null,
          created_at: r.created_at as number | null,
          updated_at: r.last_updated as number | null,
          status_changed_at: r.status_changed_at as number | null,
          progress,
        };
      }),
    };
  },
  // LAUNCHER-ONLY-END
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (url.pathname === "/events") {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return json({ error: "websocket upgrade required" }, { status: 426 });
      }
      const clientIp = request.headers.get("cf-connecting-ip") ?? "unknown";
      if (await authRetryAfter(env, clientIp))
        return json(
          { error: "too many attempts" },
          { status: 429, headers: { "retry-after": "600" } },
        );
      const eventAuth = decodeAppKeyProtocol(
        request.headers.get("sec-websocket-protocol"),
      );
      if (!eventAuth) {
        await recordDistributedAuthFailure(env, clientIp);
        return json(
          { error: "missing websocket credentials" },
          { status: 401 },
        );
      }
      const auth = await authenticate(env, eventAuth.appKey);
      if (!auth.ok) {
        await recordDistributedAuthFailure(env, clientIp);
        return json(
          { error: "invalid websocket credentials" },
          { status: 403 },
        );
      }
      if (!env.FEEDBACK_EVENTS)
        return json({ error: "status events unavailable" }, { status: 503 });
      const key = `${env.TABLE_PREFIX ?? APP_SLUG}:feedback-status`;
      const stub = env.FEEDBACK_EVENTS.get(env.FEEDBACK_EVENTS.idFromName(key));
      return stub.fetch(
        new Request("https://feedback-events.internal/connect", {
          headers: {
            upgrade: "websocket",
            "sec-websocket-protocol": eventAuth.protocol,
          },
        }),
      );
    }

    // Watcher fast path: one authenticated Worker-bound read instead of four
    // Cloudflare management API calls. Deliberately GET-only and key-gated.
    if (url.pathname === "/__internal/queue") {
      if (request.method !== "GET")
        return json({ error: "method not allowed" }, { status: 405 });
      const clientIp = request.headers.get("cf-connecting-ip") ?? "unknown";
      const provided = request.headers.get("x-app-key") ?? "";
      const auth = await authenticateAdminClient(
        env,
        provided,
        request.headers.get("x-admin-key") ?? "",
      );
      if (!auth.ok) {
        if (await authRetryAfter(env, clientIp))
          return json(
            { error: "too many attempts" },
            { status: 429, headers: { "retry-after": "600" } },
          );
        await recordDistributedAuthFailure(env, clientIp);
        return json(
          { error: { code: "unauthorized", message: "Invalid passphrase." } },
          { status: 403 },
        );
      }
      try {
        const admin = isAdminRequest(
          env,
          auth.who,
          request.headers.get("x-admin-key") ?? "",
        );
        if (!admin)
          return json(
            { error: "builder authorization required" },
            { status: 403 },
          );
        const ownedParam = url.searchParams.get("owned") ?? "";
        const ownedIds = ownedParam === "" ? [] : ownedParam.split(",");
        const data = await actionHandlers.queueSnapshot(
          env,
          { ownedIds },
          { who: auth.who, admin },
        );
        return json({ data }, { headers: { "x-app-who": auth.who ?? "" } });
      } catch (err: any) {
        return json(
          { error: err?.message ? String(err.message) : String(err) },
          { status: 400, headers: { "x-app-who": auth.who ?? "" } },
        );
      }
    }

    if (
      url.pathname.startsWith("/feedback-attachments/") &&
      request.method === "GET"
    ) {
      const clientIp = request.headers.get("cf-connecting-ip") ?? "unknown";
      if (await authRetryAfter(env, clientIp))
        return json(
          { error: "too many attempts" },
          { status: 429, headers: { "retry-after": "600" } },
        );
      const provided = request.headers.get("x-app-key") ?? "";
      const auth = await authenticate(env, provided);
      if (!auth.ok || !auth.who) {
        await recordDistributedAuthFailure(env, clientIp);
        return json({ error: "unauthorized" }, { status: 403 });
      }
      if (!env.FEEDBACK_ATTACHMENTS)
        return json(
          { error: "feedback attachment bucket unavailable" },
          { status: 503 },
        );
      let key = "";
      try {
        key = decodeURIComponent(
          url.pathname.slice("/feedback-attachments/".length),
        );
      } catch {
        return json({ error: "invalid attachment key" }, { status: 400 });
      }
      if (!key.startsWith("feedback/") || key.includes(".."))
        return json({ error: "invalid attachment key" }, { status: 400 });
      const object = await env.FEEDBACK_ATTACHMENTS.get(key);
      if (!object)
        return json({ error: "attachment not found" }, { status: 404 });
      const headers = new Headers(corsHeaders);
      object.writeHttpMetadata(headers);
      headers.set("x-app-version", APP_VERSION);
      headers.set("cache-control", "private, no-store");
      const name = cleanAttachmentName(
        object.customMetadata?.originalName ?? "attachment",
      ).replace(/["\\]/g, "_");
      headers.set("content-disposition", `attachment; filename="${name}"`);
      return new Response(object.body, { headers });
    }

    if (url.pathname === "/feedback-attachments") {
      if (request.method !== "POST") {
        return json({ error: "method not allowed" }, { status: 405 });
      }
      const clientIp = request.headers.get("cf-connecting-ip") ?? "unknown";
      if (await authRetryAfter(env, clientIp))
        return json(
          { error: "too many attempts — try again in a few minutes" },
          { status: 429, headers: { "retry-after": "600" } },
        );
      const provided = request.headers.get("x-app-key") ?? "";
      const auth = await authenticate(env, provided);
      if (!auth.ok || !auth.who) {
        if (!auth.ok) await recordDistributedAuthFailure(env, clientIp);
        return json(
          { error: { code: "unauthorized", message: "Invalid passphrase." } },
          { status: 403 },
        );
      }
      if (!env.FEEDBACK_ATTACHMENTS) {
        return json(
          { error: "feedback attachment bucket unavailable" },
          { status: 503 },
        );
      }
      const declaredBytes = Number(request.headers.get("content-length") ?? 0);
      if (
        Number.isFinite(declaredBytes) &&
        declaredBytes > FEEDBACK_ATTACHMENT_MAX_BYTES
      ) {
        return json({ error: "file is larger than 50 MB" }, { status: 413 });
      }
      const distributedUploads = await distributedRateCount(
        env,
        "upload",
        clientIp,
        FEEDBACK_ATTACHMENT_WINDOW_MS,
        true,
      );
      if (
        feedbackAttachmentRateLimited(clientIp) ||
        distributedUploads > FEEDBACK_ATTACHMENT_LIMIT
      ) {
        return json(
          { error: "too many uploads — try again in a few minutes" },
          { status: 429, headers: { "retry-after": "600" } },
        );
      }
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength === 0)
        return json({ error: "file is empty" }, { status: 400 });
      if (bytes.byteLength > FEEDBACK_ATTACHMENT_MAX_BYTES) {
        return json({ error: "file is larger than 50 MB" }, { status: 413 });
      }
      const name = cleanAttachmentName(
        request.headers.get("x-file-name") ?? "attachment",
      );
      const type = (
        request.headers.get("content-type") ?? "application/octet-stream"
      ).slice(0, 120);
      const key = feedbackAttachmentKey(auth.who);
      const uploadedAt = Date.now();
      await env.FEEDBACK_ATTACHMENTS.put(key, bytes, {
        httpMetadata: { contentType: type },
        customMetadata: {
          originalName: name,
          uploader: auth.who,
          uploadedAt: String(uploadedAt),
        },
      });
      return json(
        {
          data: {
            key,
            name,
            type,
            size: bytes.byteLength,
            uri: `r2://${APP_SLUG}-feedback-attachments/${key}`,
          },
        },
        { headers: { "x-app-who": auth.who } },
      );
    }

    if (url.pathname === "/actions") {
      if (request.method !== "POST") {
        return json({ error: "method not allowed" }, { status: 405 });
      }

      const clientIp = request.headers.get("cf-connecting-ip") ?? "unknown";
      const provided = request.headers.get("x-app-key") ?? "";
      const auth = await authenticateAdminClient(
        env,
        provided,
        request.headers.get("x-admin-key") ?? "",
      );
      if (!auth.ok) {
        const retryAfterMs = await authRetryAfter(env, clientIp);
        if (retryAfterMs > 0) {
          return json(
            {
              error: {
                code: "rate_limited",
                message: "Too many attempts — try again in a few minutes.",
              },
            },
            {
              status: 429,
              headers: {
                "retry-after": String(Math.ceil(retryAfterMs / 1000)),
              },
            },
          );
        }
        await recordDistributedAuthFailure(env, clientIp);
        return json(
          { error: { code: "unauthorized", message: "Invalid passphrase." } },
          { status: 403 },
        );
      }

      let body: any;
      try {
        body = await request.json();
      } catch {
        return json(
          {
            error: { code: "bad_json", message: "Request body must be JSON." },
          },
          { status: 400 },
        );
      }

      const action = typeof body?.action === "string" ? body.action : "";
      const handler = actionHandlers[action];
      if (!handler) {
        return json(
          {
            error: {
              code: "unknown_action",
              message: `Unknown action: ${action}`,
            },
          },
          { status: 404 },
        );
      }

      try {
        const data = await handler(env, body?.args ?? {}, {
          who: auth.who,
          admin: isAdminRequest(
            env,
            auth.who,
            request.headers.get("x-admin-key") ?? "",
          ),
        });
        const statusEvent = statusEventForAction(action);
        if (statusEvent) await publishStatusEvent(env, statusEvent);
        return json({ data }, { headers: { "x-app-who": auth.who ?? "" } });
      } catch (err: any) {
        const message = err?.message ? String(err.message) : String(err);
        // Compare-and-swap losers are conflicts, not malformed requests.
        const status =
          message === "builder authorization required"
            ? 403
            : message.startsWith("too late")
              ? 409
              : 400;
        return json(
          { error: message },
          { status, headers: { "x-app-who": auth.who ?? "" } },
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};
