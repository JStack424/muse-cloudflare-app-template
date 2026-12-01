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

  test("client is wired: pill, queue UI, online listener, slow interval, submit fallback", () => {
    const appSrc = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
    const outboxSrc = readFileSync(new URL("../client/src/outbox.ts", import.meta.url), "utf8");
    expect(appSrc).toContain('from "./outbox"');
    expect(appSrc).toContain("flushOutbox");
    expect(appSrc).toContain('window.addEventListener("online"');
    expect(appSrc).toContain("30_000");
    expect(appSrc).toContain("Will send");
    expect(appSrc).toContain("Waiting to send — saved on this device");
    expect(appSrc).toContain("Retry now");
    expect(appSrc).toContain("appendOutboxItem");
    expect(appSrc).toContain("isAuthError");
    expect(outboxSrc).toContain("OUTBOX_STORAGE_KEY");
    expect(outboxSrc).toContain("flushOutboxOnce");
    expect(outboxSrc).toContain("readOutbox");
  });
});

describe("client/server loop guards", () => {
