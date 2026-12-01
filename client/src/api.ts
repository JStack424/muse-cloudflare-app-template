/**
 * Standalone action client for a Cloudflare-hosted Cloudbase app.
 *
 * Wire shape: POST { action, args, actionCallId } to ./actions. Success
 * returns { data }; handler validation returns { error }; transport/auth
 * failures use non-2xx statuses where possible.
 *
 * Auth: each collaborator gets a personal passphrase. The selected key lives
 * in localStorage and is sent as x-app-key on every call. The Worker replies
 * x-app-who with the key identity so requests can be scoped server-side.
 */

const KEY_STORAGE = "cloudbase_app_key";
const WHO_STORAGE = "cloudbase_app_who";
const VERSION_STORAGE = "cloudbase_app_server_version";

export type AppWho = string | null;

export function getAppKey(): string | null {
  try {
    const v = localStorage.getItem(KEY_STORAGE);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

export function setAppKey(value: string) {
  try {
    const v = value.trim();
    if (v) localStorage.setItem(KEY_STORAGE, v);
    else localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* storage unavailable — ignore */
  }
}

let whoCache: AppWho = (() => {
  try {
    const v = localStorage.getItem(WHO_STORAGE);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
})();

const whoListeners = new Set<(w: AppWho) => void>();

export function currentWho(): AppWho {
  return whoCache;
}

export function onWhoChange(cb: (w: AppWho) => void): () => void {
  whoListeners.add(cb);
  return () => whoListeners.delete(cb);
}

import { APP_VERSION } from "./version";

let updateCache: boolean = (() => {
  try {
    const v = localStorage.getItem(VERSION_STORAGE);
    return !!v && v !== APP_VERSION;
  } catch {
    return false;
  }
})();

const updateListeners = new Set<(u: boolean) => void>();

export function updateAvailable(): boolean {
  return updateCache;
}

export function onUpdateAvailable(cb: (u: boolean) => void): () => void {
  updateListeners.add(cb);
  return () => updateListeners.delete(cb);
}

function recordVersionFromResponse(res: Response): void {
  const serverV = res.headers.get("x-app-version");
  if (!serverV) return;
  const next = serverV !== APP_VERSION;
  if (next === updateCache) {
    try {
      localStorage.setItem(VERSION_STORAGE, serverV);
    } catch {
      /* ignore */
    }
    return;
  }
  updateCache = next;
  try {
    localStorage.setItem(VERSION_STORAGE, serverV);
  } catch {
    /* ignore */
  }
  updateListeners.forEach(cb => {
    try {
      cb(next);
    } catch {
      /* listener error — ignore */
    }
  });
}

function recordWhoFromResponse(res: Response): void {
  const w = res.headers.get("x-app-who");
  const next: AppWho = w && /^[a-z0-9][a-z0-9_-]{0,31}$/i.test(w) ? w.trim().toLowerCase() : null;
  if (next === whoCache) return;
  whoCache = next;
  try {
    if (next) localStorage.setItem(WHO_STORAGE, next);
    else localStorage.removeItem(WHO_STORAGE);
  } catch {
    /* storage unavailable — ignore */
  }
  whoListeners.forEach(cb => {
    try {
      cb(next);
    } catch {
      /* listener error — ignore */
    }
  });
}

export class SpaceActionError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "SpaceActionError";
    this.status = status;
  }
}

function resolveEndpoint(): string {
  const href = globalThis.location?.href;
  if (typeof href !== "string" || href.length === 0) return "./actions";
  const base = new URL(href);
  base.hash = "";
  base.search = "";
  return new URL("./actions", base).toString();
}

const ENDPOINT = resolveEndpoint();

function actionCallId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `cloudbase-action-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

async function callAction<T = any>(name: string, args: unknown): Promise<T> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  const key = getAppKey();
  if (key) headers["x-app-key"] = key;

  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: name, args: args ?? {}, actionCallId: actionCallId() }),
    });
  } catch (err: any) {
    throw new SpaceActionError(`action ${name} network error: ${err?.message ?? String(err)}`, 0);
  }

  if (response.ok) recordWhoFromResponse(response);
  recordVersionFromResponse(response);

  let body: any = null;
  try {
    body = await response.json();
  } catch {
    // malformed body handled below
  }

  if (!response.ok) {
    const errTxt = body && typeof body === "object" && "error" in body
      ? typeof body.error === "string"
        ? body.error
        : (body.error?.message ?? JSON.stringify(body.error))
      : `HTTP ${response.status}`;
    throw new SpaceActionError(`action ${name} failed: ${response.status} ${errTxt}`, response.status);
  }

  if (body && typeof body === "object" && "error" in body && body.error) {
    throw new SpaceActionError(`action ${name} error: ${typeof body.error === "string" ? body.error : JSON.stringify(body.error)}`, response.status);
  }
  if (body && typeof body === "object" && "data" in body) {
    return body.data as T;
  }
  throw new SpaceActionError(`action ${name} returned malformed response`, response.status);
}

const FEEDBACK_ATTACHMENT_ENDPOINT = ENDPOINT.replace(/\/actions$/, "/feedback-attachments");

export interface FeedbackAttachment {
  key: string;
  name: string;
  type: string;
  size: number;
  uri: string;
}

/** Upload one wand attachment directly to this app's private intake bucket.
 * Keeping bytes out of the JSON action body avoids base64 expansion and lets
 * the standard feedback composer accept PDFs, images, audio, video, and other
 * arbitrary files. */
export async function downloadFeedbackAttachment(key: string, name: string): Promise<void> {
  const headers: Record<string, string> = {};
  const appKey = getAppKey();
  if (appKey) headers["x-app-key"] = appKey;
  const response = await fetch(`${FEEDBACK_ATTACHMENT_ENDPOINT}/${encodeURIComponent(key)}`, { headers });
  recordVersionFromResponse(response);
  if (!response.ok) throw new SpaceActionError(`attachment download failed: HTTP ${response.status}`, response.status);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name || "attachment";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function uploadFeedbackAttachment(file: File): Promise<FeedbackAttachment> {
  const headers: Record<string, string> = {
    "content-type": file.type || "application/octet-stream",
    "x-file-name": encodeURIComponent(file.name || "attachment"),
  };
  const key = getAppKey();
  if (key) headers["x-app-key"] = key;

  let response: Response;
  try {
    response = await fetch(FEEDBACK_ATTACHMENT_ENDPOINT, { method: "POST", headers, body: file });
  } catch (err: any) {
    throw new SpaceActionError(`attachment upload network error: ${err?.message ?? String(err)}`, 0);
  }

  if (response.ok) recordWhoFromResponse(response);
  recordVersionFromResponse(response);
  let body: any = null;
  try { body = await response.json(); } catch { /* malformed body handled below */ }
  if (!response.ok || !body?.data) {
    const message = typeof body?.error === "string"
      ? body.error
      : body?.error?.message ?? `HTTP ${response.status}`;
    throw new SpaceActionError(`attachment upload failed: ${message}`, response.status);
  }
  return body.data as FeedbackAttachment;
}

export function isAuthError(err: unknown): boolean {
  return err instanceof SpaceActionError && (err.status === 401 || err.status === 403);
}

/** Minimal action surface every Cloudbase app starts with. */
export const api = {
  health: () => callAction<{ ok: true; app: string; serverTime: string }>("health", {}),
  submitFeedback: (args: { text: string }) => callAction<{ ok: true }>("submitFeedback", args),
  discardFeedbackAttachments: (args: { keys: string[] }) =>
    callAction<{ ok: true; deleted: number }>("discardFeedbackAttachments", args),
  getFeedbackStatus: (args?: { limit?: number; cursor?: string | null }) => callAction<QueuePage>("feedbackStatus", args ?? {}),
  editFeedback: (args: { id: number; text: string }) => callAction<{ ok: true }>("editFeedback", args),
  cancelFeedback: (args: { id: number }) => callAction<{ ok: true }>("cancelFeedback", args),
  listChangelog: (args?: { limit?: number; before?: { ts: number; id: number }; search?: string }) =>
    callAction<{ results: ChangelogRow[]; has_more: boolean }>("listChangelog", args ?? {}),
};

export type ProgressTuple = [number, string];

/** Rows visible to the requester only: open states plus recently resolved. */
export interface FeedbackStatusRow {
  id: number;
  text: string;
  who: string | null;
  status: "submitted" | "planning" | "plan_ready" | "batching" | "in_progress" | "handoff" | "blocked" | "needs_permission";
  reason: string | null;
  created_at: number | null;
  updated_at: number | null;
  status_changed_at: number | null;
  progress?: ProgressTuple[] | null;
  plan_id?: number | null;
  plan_summary?: string | null;
  plan_text?: string | null;
}

export interface QueueSectionCounts {
  attention: number;
  progress: number;
  up_next: number;
  later: number;
}

export interface QueuePage {
  results: QueueServerRow[];
  total_count: number;
  section_counts: QueueSectionCounts;
  has_more: boolean;
  next_cursor: string | null;
}

export interface QueueServerRow extends FeedbackStatusRow {
  kind: "feedback" | "new_app";
  app_title?: string | null;
}

export interface ChangelogRow {
  id: number;
  text: string;
  status: string | null;
  who: string | null;
  reason: string | null;
  summary: string | null;
  created_at: number | null;
  updated_at: number | null;
  plan_id?: number | null;
  plan_summary?: string | null;
  plan_text?: string | null;
}

export type { };
