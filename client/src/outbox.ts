/**
 * Offline feedback outbox.
 *
 * The subway case: a request that can't reach the server (offline, tunnel,
 * dead Wi-Fi, 5xx) is stashed in localStorage and retried in the background
 * until it lands. Storage keys are stable across versions so a queued item
 * survives deploys, reloads, and phone restarts.
 *
 * This module is pure logic — no React, no DOM listeners — so the queue
 * behavior is fully testable headlessly. App.tsx wires it to `api.submitFeedback`,
 * an `online` listener, and a slow interval, and renders the queue UI.
 */

export interface OutboxItem {
  id: string;
  /** The request text, verbatim as typed (caller trims). */
  text: string;
  /** Identity at stash time, for display only; resend always uses the live key. */
  who: string | null;
  /** ms epoch of first save. */
  createdAt: number;
  /** How many send attempts have been made. */
  attempts: number;
  /** ms epoch of last attempt, or null if never tried yet. */
  lastAttemptAt: number | null;
  /** Short failure note from the last attempt, for debugging. */
  lastError: string | null;
}

/** Minimal storage surface — window.localStorage satisfies this structurally. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** localStorage is origin-scoped, so this generic key never collides cross-app. */
export const OUTBOX_STORAGE_KEY = "cloudbase_feedback_outbox";

function newId(): string {
  try {
    const c = globalThis.crypto as Crypto | undefined;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
  } catch {
    /* fall through */
  }
  return `ob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Load the queue; corrupted or junk payloads read as an empty/partial queue, never throw. */
export function readOutbox(store: KeyValueStore, key: string = OUTBOX_STORAGE_KEY): OutboxItem[] {
  let raw: string | null = null;
  try {
    raw = store.getItem(key);
  } catch {
    return [];
  }
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: OutboxItem[] = [];
  for (const it of parsed) {
    if (!it || typeof it !== "object") continue;
    const rec = it as Record<string, unknown>;
    const text = typeof rec.text === "string" ? rec.text : "";
    if (!text.trim()) continue;
    out.push({
      id: typeof rec.id === "string" && rec.id ? rec.id : newId(),
      text,
      who: typeof rec.who === "string" && rec.who ? rec.who : null,
      createdAt: typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now(),
      attempts: typeof rec.attempts === "number" && Number.isFinite(rec.attempts) && rec.attempts > 0 ? Math.floor(rec.attempts) : 0,
      lastAttemptAt: typeof rec.lastAttemptAt === "number" && Number.isFinite(rec.lastAttemptAt) ? rec.lastAttemptAt : null,
      lastError: typeof rec.lastError === "string" && rec.lastError ? rec.lastError : null,
    });
  }
  return out;
}

/** Persist the queue; an empty queue removes the key entirely. Never throws. */
export function writeOutbox(store: KeyValueStore, items: OutboxItem[], key: string = OUTBOX_STORAGE_KEY): void {
  try {
    if (items.length > 0) store.setItem(key, JSON.stringify(items));
    else store.removeItem(key);
  } catch {
    /* Storage full/blocked (private mode, quota): the caller keeps its
       in-memory copy, so the queue just won't survive a reload this time. */
  }
}

/** Stash a new request at the end of the queue. Returns the updated queue. */
export function appendOutboxItem(
  store: KeyValueStore,
  text: string,
  who: string | null,
  key: string = OUTBOX_STORAGE_KEY,
  now: number = Date.now(),
): OutboxItem[] {
  const items = readOutbox(store, key);
  const item: OutboxItem = { id: newId(), text, who, createdAt: now, attempts: 0, lastAttemptAt: null, lastError: null };
  const next = [...items, item];
  writeOutbox(store, next, key);
  return next;
}

/** Drop one queued item by id (Delete button). Returns the updated queue. */
export function removeOutboxItem(store: KeyValueStore, id: string, key: string = OUTBOX_STORAGE_KEY): OutboxItem[] {
  const items = readOutbox(store, key);
  const next = items.filter(it => it.id !== id);
  if (next.length === items.length) return items;
  writeOutbox(store, next, key);
  return next;
}

/** Patch one queued item (Edit button / attempt stamps). Returns the updated queue. */
export function updateOutboxItem(
  store: KeyValueStore,
  id: string,
  patch: Partial<Pick<OutboxItem, "text" | "attempts" | "lastAttemptAt" | "lastError">>,
  key: string = OUTBOX_STORAGE_KEY,
): OutboxItem[] {
  const items = readOutbox(store, key);
  const idx = items.findIndex(it => it.id === id);
  if (idx < 0) return items;
  const merged: OutboxItem = { ...items[idx], ...patch };
  if (typeof merged.text !== "string" || !merged.text.trim()) return items; // never blank a queued request
  const next = [...items];
  next[idx] = merged;
  writeOutbox(store, next, key);
  return next;
}

/**
 * One flush pass over the queue.
 *
 * - Normal mode: FIFO. Requests are applied in the order they were written,
 *   so the first failure stops the pass (a later "change that thing" request
 *   must never jump ahead of the earlier one that introduces the thing).
 * - `onlyId` mode (manual Retry button): sends exactly that item, leaves the
 *   rest of the queue untouched, still records the attempt on failure.
 *
 * Sent items are dropped; failed ones keep their place with attempt info
 * stamped for the UI. Never throws — a bad queue reads as empty.
 */
export async function flushOutboxOnce(
  store: KeyValueStore,
  submit: (text: string) => Promise<unknown>,
  opts: { onlyId?: string; key?: string; now?: number } = {},
): Promise<{ sent: OutboxItem[]; failed: OutboxItem | null; remaining: OutboxItem[] }> {
  const key = opts.key ?? OUTBOX_STORAGE_KEY;
  const items = readOutbox(store, key);
  if (items.length === 0) return { sent: [], failed: null, remaining: [] };

  const remaining = [...items];
  const sent: OutboxItem[] = [];
  let failed: OutboxItem | null = null;

  for (const item of items) {
    if (opts.onlyId && item.id !== opts.onlyId) continue;
    try {
      await submit(item.text);
      sent.push(item);
      const idx = remaining.findIndex(r => r.id === item.id);
      if (idx >= 0) remaining.splice(idx, 1);
      if (opts.onlyId) break;
    } catch (e: any) {
      const msg = (e?.message ? String(e.message) : "send failed").slice(0, 160);
      const idx = remaining.findIndex(r => r.id === item.id);
      if (idx >= 0) {
        remaining[idx] = {
          ...remaining[idx],
          attempts: remaining[idx].attempts + 1,
          lastAttemptAt: opts.now ?? Date.now(),
          lastError: msg,
        };
        failed = remaining[idx];
      }
      break; // FIFO in normal mode is intentional — never reorder requests.
    }
  }

  writeOutbox(store, remaining, key);
  return { sent, failed, remaining };
}
