import type { FeedbackAttachment } from "./api";
import { OUTBOX_STORAGE_KEY, readOutbox, type KeyValueStore } from "./outbox";

export interface SavedOutboxAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  lastModified: number;
  blob: Blob;
  uploaded: FeedbackAttachment | null;
}

export interface DurableOutboxItem {
  id: string;
  text: string;
  who: string | null;
  createdAt: number;
  attempts: number;
  lastAttemptAt: number | null;
  lastError: string | null;
  attachments: SavedOutboxAttachment[];
}

export interface DurableOutboxStore {
  getAll(): Promise<DurableOutboxItem[]>;
  put(item: DurableOutboxItem): Promise<void>;
  delete(id: string): Promise<void>;
}

const DB_NAME = "cloudbase-feedback-outbox";
const STORE_NAME = "requests";
const DB_VERSION = 1;

function id(prefix: string): string {
  try { if (typeof crypto?.randomUUID === "function") return crypto.randomUUID(); } catch { /* fallback */ }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Browser storage failed"));
  });
}

async function database(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") throw new Error("This browser cannot save files offline.");
  const req = indexedDB.open(DB_NAME, DB_VERSION);
  req.onupgradeneeded = () => {
    const db = req.result;
    if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "id" });
  };
  return request(req);
}

export function browserDurableOutboxStore(): DurableOutboxStore {
  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await database();
    try {
      const tx = db.transaction(STORE_NAME, mode);
      const result = await request(work(tx.objectStore(STORE_NAME)));
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("Browser storage transaction failed"));
        tx.onabort = () => reject(tx.error ?? new Error("Browser storage transaction was cancelled"));
      });
      return result;
    } finally { db.close(); }
  };
  return {
    getAll: async () => (await run("readonly", s => s.getAll()) as DurableOutboxItem[])
      .sort((a, b) => a.createdAt - b.createdAt),
    put: async item => { await run("readwrite", s => s.put(item)); },
    delete: async itemId => { await run("readwrite", s => s.delete(itemId)); },
  };
}

/** Import old text-only localStorage rows once, without deleting them until every put succeeds. */
export async function readDurableOutbox(store: DurableOutboxStore, legacy?: KeyValueStore): Promise<DurableOutboxItem[]> {
  let items = await store.getAll();
  if (items.length || !legacy) return items;
  const old = readOutbox(legacy);
  if (!old.length) return [];
  for (const item of old) await store.put({ ...item, attachments: [] });
  try { legacy.removeItem(OUTBOX_STORAGE_KEY); } catch { /* imported copy is durable */ }
  items = await store.getAll();
  return items;
}

export async function appendDurableOutboxItem(
  store: DurableOutboxStore,
  text: string,
  who: string | null,
  files: File[],
  now = Date.now(),
): Promise<DurableOutboxItem[]> {
  const item: DurableOutboxItem = {
    id: id("ob"), text, who, createdAt: now, attempts: 0, lastAttemptAt: null, lastError: null,
    attachments: files.map(file => ({
      id: id("file"), name: file.name || "attachment", type: file.type || "application/octet-stream",
      size: file.size, lastModified: file.lastModified || now, blob: file, uploaded: null,
    })),
  };
  await store.put(item);
  return store.getAll();
}

export async function updateDurableOutboxItem(store: DurableOutboxStore, itemId: string, text: string): Promise<DurableOutboxItem[]> {
  const items = await store.getAll();
  const item = items.find(row => row.id === itemId);
  if (!item || !text.trim()) return items;
  await store.put({ ...item, text });
  return store.getAll();
}

export async function removeDurableOutboxItem(store: DurableOutboxStore, itemId: string): Promise<DurableOutboxItem[]> {
  await store.delete(itemId);
  return store.getAll();
}

export async function flushDurableOutboxOnce(
  store: DurableOutboxStore,
  upload: (file: File) => Promise<FeedbackAttachment>,
  submit: (item: DurableOutboxItem, uploaded: FeedbackAttachment[]) => Promise<unknown>,
  opts: { onlyId?: string; now?: number } = {},
): Promise<{ sent: DurableOutboxItem[]; failed: DurableOutboxItem | null; remaining: DurableOutboxItem[] }> {
  const items = await store.getAll();
  if (!items.length) return { sent: [], failed: null, remaining: [] };
  const sent: DurableOutboxItem[] = [];
  let failed: DurableOutboxItem | null = null;
  for (const original of items) {
    if (opts.onlyId && original.id !== opts.onlyId) continue;
    let item = original;
    try {
      for (let i = 0; i < item.attachments.length; i++) {
        if (item.attachments[i]!.uploaded) continue;
        const saved = item.attachments[i]!;
        const file = new File([saved.blob], saved.name, { type: saved.type, lastModified: saved.lastModified });
        const uploaded = await upload(file);
        const attachments = item.attachments.map((entry, index) => index === i ? { ...entry, uploaded } : entry);
        item = { ...item, attachments };
        await store.put(item); // checkpoint each remote reference before the next network step
      }
      await submit(item, item.attachments.map(entry => entry.uploaded!).filter(Boolean));
      await store.delete(item.id);
      sent.push(item);
      if (opts.onlyId) break;
    } catch (error: any) {
      item = {
        ...item,
        attempts: item.attempts + 1,
        lastAttemptAt: opts.now ?? Date.now(),
        lastError: String(error?.message || "send failed").slice(0, 160),
      };
      await store.put(item);
      failed = item;
      break;
    }
  }
  return { sent, failed, remaining: await store.getAll() };
}
