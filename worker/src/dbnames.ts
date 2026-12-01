/**
 * Prefix-driven table names + shared-database binding selection.
 *
 * Each app gets its own two D1 databases: `<slug>-data` for production
 * tables, `<slug>-requests` for the app's feedback/new-app tables. A fleet
 * may instead share databases across apps (see scripts/bootstrap.sh
 * --shared-db); either way, each app owns tables named after its FULL slug
 * with `-` -> `_`: `my_app_feedback`, never `ma_feedback` (no acronyms).
 *
 * TABLE_PREFIX is read from worker env vars (wrangler.toml [vars]), never
 * from any request. It must already include the trailing underscore:
 * e.g. TABLE_PREFIX = "my_app_". An UNSET/empty prefix means bare table
 * names (`feedback`, `new_app_requests`) — the legacy per-app-database
 * shape before the full-slug prefix became the standard.
 */

export function resolveTablePrefix(raw: string | undefined | null): string {
  const cleaned = (raw ?? "").trim();
  if (cleaned === "") return "";
  if (!/^[a-z][a-z0-9_]{0,30}_$/.test(cleaned)) {
    throw new Error(
      `invalid TABLE_PREFIX "${cleaned}": expected ^[a-z][a-z0-9_]{0,30}_$ ` +
        `(e.g. "my_app_", or unset for bare table names)`,
    );
  }
  return cleaned;
}

export type Tables = {
  prefix: string;
  feedback: string;
  newAppRequests: string;
  feedbackRateLimits: string;
};

let cached: { key: string; tables: Tables } | null = null;

/** All request-loop table names for this worker, built from TABLE_PREFIX. */
export function tables(env: { TABLE_PREFIX?: string | null }): Tables {
  const prefix = resolveTablePrefix(env.TABLE_PREFIX);
  if (cached && cached.key === prefix) return cached.tables;
  const t: Tables = {
    prefix,
    feedback: `${prefix}feedback`,
    newAppRequests: `${prefix}new_app_requests`,
    feedbackRateLimits: `${prefix}feedback_rate_limits`,
  };
  cached = { key: prefix, tables: t };
  return t;
}

/**
 * Feedback / new-app traffic goes to the per-app `REQUESTS_DB` database
 * (`<slug>-requests`), falling back to the per-app `DB` binding. Plain
 * app-data tables (none in a blank clone) still come from env.DB once an
 * app grows them.
 */
export function requestsDb(env: {
  DB?: D1Database | null;
  REQUESTS_DB?: D1Database | null;
}): D1Database {
  const d = env.REQUESTS_DB ?? env.DB;
  if (!d) {
    throw new Error(
      "no D1 binding configured — bind REQUESTS_DB (per-app requests database) or DB (per-app data database)",
    );
  }
  return d;
}
