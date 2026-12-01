import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  appendDurableOutboxItem,
  flushDurableOutboxOnce,
  readDurableOutbox,
  removeDurableOutboxItem,
  type DurableOutboxItem,
  type DurableOutboxStore,
} from "../client/src/durable-outbox";

class MemoryDurableStore implements DurableOutboxStore {
  rows = new Map<string, DurableOutboxItem>();
  async getAll() { return [...this.rows.values()].sort((a, b) => a.createdAt - b.createdAt); }
  async put(item: DurableOutboxItem) {
    // IndexedDB's structured clone preserves Blob bytes. Bun's structuredClone
    // currently turns Blob into a plain object, so mirror the browser contract.
    this.rows.set(item.id, {
      ...structuredClone({ ...item, attachments: [] }),
      attachments: item.attachments.map(attachment => ({
        ...structuredClone({ ...attachment, blob: null }),
        blob: attachment.blob.slice(0, attachment.blob.size, attachment.blob.type),
      })),
    });
  }
  async delete(id: string) { this.rows.delete(id); }
}

describe("durable feedback outbox", () => {
  test("persists file bytes and metadata before network work and survives a fresh read", async () => {
    const store = new MemoryDurableStore();
    const file = new File([new Uint8Array([1, 2, 3])], "proof.png", { type: "image/png", lastModified: 42 });
    const rows = await appendDurableOutboxItem(store, "keep this", "owner", [file], 100);
    expect(rows[0].attachments[0]).toMatchObject({ name: "proof.png", type: "image/png", size: 3, lastModified: 42, uploaded: null });
    const reload = await readDurableOutbox(store);
    expect([...new Uint8Array(await reload[0].attachments[0].blob.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  test("checkpoints uploaded references, resumes without duplicate upload, then removes local blobs", async () => {
    const store = new MemoryDurableStore();
    await appendDurableOutboxItem(store, "retry me", "owner", [
      new File(["a"], "a.txt", { type: "text/plain" }),
      new File(["b"], "b.txt", { type: "text/plain" }),
    ]);
    const uploads: string[] = [];
    let failSubmit = true;
    const upload = async (file: File) => {
      uploads.push(file.name);
      return { key: file.name, name: file.name, type: file.type, size: file.size, uri: `r2://bucket/${file.name}` };
    };
    const submit = async () => { if (failSubmit) throw new Error("offline"); };
    const first = await flushDurableOutboxOnce(store, upload, submit);
    expect(first.remaining[0].attachments.every(file => !!file.uploaded)).toBe(true);
    expect(uploads).toEqual(["a.txt", "b.txt"]);
    failSubmit = false;
    const second = await flushDurableOutboxOnce(store, upload, submit);
    expect(second.remaining).toEqual([]);
    expect(uploads).toEqual(["a.txt", "b.txt"]);
  });

  test("failed upload keeps the full request and delete removes blobs", async () => {
    const store = new MemoryDurableStore();
    const [item] = await appendDurableOutboxItem(store, "offline", "owner", [new File(["x"], "x.txt")]);
    const result = await flushDurableOutboxOnce(store, async () => { throw new Error("offline"); }, async () => {});
    expect(result.remaining[0].attachments[0].name).toBe("x.txt");
    expect(result.remaining[0].attempts).toBe(1);
    expect(await removeDurableOutboxItem(store, item.id)).toEqual([]);
  });

  test("retry timer and online listener are absent while the outbox is empty", () => {
    const source = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
    const effect = source.slice(source.indexOf("// Retry machinery exists only"), source.indexOf("// Edit/delete/retry"));
    expect(effect).toContain("if (outboxItems.length === 0) return;");
    expect(effect.indexOf("if (outboxItems.length === 0) return;")).toBeLessThan(effect.indexOf("window.setInterval"));
    expect(effect).toContain("outboxItems.length");
  });
});
