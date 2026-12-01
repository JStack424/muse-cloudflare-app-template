// EXCERPT — per-person passphrase auth, Worker side, from App Template (2026-08-20).
// Needs: Env.APP_KEYS secret JSON {"passphrase": "person-id"}, app-prefixed
// D1 auth-rate counter from feedback-pipeline v3, x-app-who on responses.
interface Env {
  DB: D1Database;
  /** Secret JSON: { "passphrase": "person-id" }. */
  APP_KEYS?: string;
  /** Explicit test/development bypass only; production must leave unset. */
  LOCAL_DEV?: string;
  ASSETS: Fetcher;
}

// __APP_SLUG__ is rewritten by ./scripts/bootstrap.sh when a new app is cloned.
export const APP_SLUG = "app-template";

type AppWho = string | null;
type KeyMap = Record<string, string>;

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-app-key, x-request-id",
  "Access-Control-Expose-Headers": "x-app-who, x-app-version",
};

function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(corsHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("x-app-version", APP_VERSION);
  for (const [k, v] of Object.entries(init.headers ?? {})) headers.set(k, v as string);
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
  const ua = new Uint8Array(ha), ub = new Uint8Array(hb);
  if (ua.length !== ub.length) return false;
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i]! ^ ub[i]!;
  return diff === 0;
}

/** Production fails closed for missing, empty, or malformed APP_KEYS. The
 * local fallback exists only behind an explicit LOCAL_DEV=1 test switch. */
export async function authenticate(env: Env, provided: string): Promise<{ ok: boolean; who: AppWho }> {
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

// Fast per-isolate brake only. Production integration MUST also use the
// app-prefixed D1 counter in feedback-pipeline v3 for cross-isolate enforcement.
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAIL_LIMIT = 10;
const failCounts = new Map<string, { count: number; firstAt: number }>();

export function checkRateLimit(ip: string, now = Date.now()): number {
  const rec = failCounts.get(ip);
