// admin-gating.excerpt.ts — App Template builder/admin boundary, 2026-08-20.
// Admin authority is never inferred from a display name or collaborator phrase.

interface AdminEnv {
  /** Separate high-entropy secret, provisioned with `wrangler secret put ADMIN_KEY`. */
  ADMIN_KEY?: string;
  /** Comma-separated authenticated identity ids allowed to present ADMIN_KEY. */
  ADMIN_WHO?: string;
  /** Explicit test/development switch only. */
  LOCAL_DEV?: string;
}

type AppWho = string | null;

declare function normalizeWho(value: unknown): AppWho;

function timingSafeTextEqual(left: string, right: string): boolean {
  const max = Math.max(left.length, right.length);
  let difference = left.length ^ right.length;
  for (let index = 0; index < max; index++) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
}

export function isAdminRequest(env: AdminEnv, who: AppWho, provided: string): boolean {
  if (who === "local-dev" && env.LOCAL_DEV === "1") return true;
  if (!who || !provided || !env.ADMIN_KEY || provided.length < 24) return false;
  const allowed = (env.ADMIN_WHO ?? "")
    .split(",")
    .map(value => normalizeWho(value))
    .filter(Boolean);
  return allowed.includes(who) && timingSafeTextEqual(provided, env.ADMIN_KEY);
}

export type ActionCtx = { who: AppWho; admin?: boolean };

export function requireAdmin(ctx?: ActionCtx): void {
  if (!ctx?.who || !ctx.admin) throw new Error("builder authorization required");
}

// Fetch boundary:
//   1. authenticate x-app-key first;
//   2. read x-admin-key (never a query parameter);
//   3. set ctx.admin = isAdminRequest(env, auth.who, providedAdminKey);
//   4. requireAdmin(ctx) in queue snapshot, progress/status mutation,
//      deploy guard, request-state reads, and attachment cleanup.
//
// Generated-app bootstrap:
//   - generate a fresh >=24-character ADMIN_KEY;
//   - write only to ignored `.admin-key` mode 600;
//   - provision through Wrangler secret input;
//   - exclude the launcher's `.admin-key` when cloning.
