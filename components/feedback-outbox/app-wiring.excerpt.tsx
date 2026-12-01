// EXCERPT — outbox UI wiring, verbatim from app-template client/src/App.tsx (2026-08-14, deploy b2c3682).
// Copy the referenced state/handlers alongside client/src/outbox.ts; adapt names to the host app.

// ---- Part 1: state, flush handler, background retry effect, edit/delete/retry handlers (was lines 148-227) ----
  // Offline outbox (subway case): requests that can't reach the server wait
  // on this device, show in the top-right queue, and retry in the background
  // until they land. Persists across reloads — restored on load, unchanged
  // across deploys. See client/src/outbox.ts for the pure logic.
  const [outboxItems, setOutboxItems] = useState<OutboxItem[]>(() => {
    try {
      return readOutboxSafe();
    } catch {
      return [];
    }
  });
  const outboxFlushBusy = useRef(false);
  function readOutboxSafe(): OutboxItem[] {
    try {
      return readOutbox(window.localStorage);
    } catch {
      return [];
    }
  }
  const flushOutbox = useCallback(async (onlyId?: string) => {
    if (outboxFlushBusy.current) return;
    if (!getAppKey()) return; // no passphrase → keep queued, retry later
    outboxFlushBusy.current = true;
    try {
      const res = await flushOutboxOnce(
        window.localStorage,
        (text) => api.submitFeedback({ text }),
        onlyId ? { onlyId } : {},
      );
      setOutboxItems(res.remaining);
      if (res.sent.length > 0) {
        // New server rows → the pill/queue can light up immediately.
        qc.invalidateQueries({ queryKey: ["feedbackStatus"] });
      }
    } catch {
      /* storage staged off — leave the queue as-is */
    } finally {
      outboxFlushBusy.current = false;
    }
  }, [qc]);

  // Background retry: on reconnect AND on a slow interval. The interval is
  // always on but no-ops fast when the queue is empty or the OS says offline.
  useEffect(() => {
    const onOnline = () => void flushOutbox();
    window.addEventListener("online", onOnline);
    const t = window.setInterval(() => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      void flushOutbox();
    }, 30_000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(t);
    };
  }, [flushOutbox]);

  // Edit/delete/retry for on-device queued items (same modal spot as the
  // server queue's pending-row edit/cancel).
  const [obEditId, setObEditId] = useState<string | null>(null);
  const [obEditText, setObEditText] = useState("");
  const startObEdit = (r: OutboxItem) => {
    setFbEditId(null); // one edit at a time, server or outbox
    setObEditId(r.id);
    setObEditText(r.text);
    setFbEditErr(null);
  };
  const saveObEdit = () => {
    if (!obEditId) return;
    if (!obEditText.trim()) { setFbEditErr("Write something first."); return; }
    try {
      setOutboxItems(updateOutboxItem(window.localStorage, obEditId, { text: obEditText.trim() }));
    } catch { /* leave queue as-is */ }
    setObEditId(null);
    setFbEditErr(null);
  };
  const deleteObItem = (id: string) => {
    if (!window.confirm("Discard this queued request? It never made it to the server, so there's nothing to undo.")) return;
    try {
      setOutboxItems(removeOutboxItem(window.localStorage, id));
    } catch { /* ignore */ }

// ---- Part 2: submit path — success drains the queue; network failure stashes into the outbox (was lines 326-357) ----
    try {
      await api.submitFeedback({ text: fbText });
      setFbSent(true);
      setFbText("");
      // Immediate refetch so the pill can say Submitted… without waiting.
      qc.invalidateQueries({ queryKey: ["feedbackStatus"] });
      setTimeout(() => {
        setFbOpen(false);
        setFbSent(false);
      }, 1100);
      // Network is clearly fine — drain anything queued from earlier offline.
      void flushOutbox();
    } catch (e: any) {
      if (isAuthError(e)) {
        setFbError("That passphrase didn't work — fix it in the app menu, then send again.");
      } else {
        // Offline / tunnel / 5xx: keep it on this device and retry in the
        // background. It shows top-right as Will send until it lands.
        try {
          setOutboxItems(appendOutboxItem(window.localStorage, fbText.trim(), currentWho()));
          setFbText("");
          setFbQueued(true);
          setTimeout(() => {
            setFbOpen(false);
            setFbQueued(false);
          }, 1800);
        } catch {
          setFbError(e?.message ? String(e.message) : "Couldn't send — check your connection and try again.");
        }
      }
    } finally {
      setFbBusy(false);

// ---- Part 3: header "Will send" pill, top-right (was lines 516-535) ----
          {outboxItems.length > 0 && (
            <button
              type="button"
              onClick={() => setFbStatusOpen(true)}
              aria-label={outboxItems.length === 1 ? "One request waiting — saved on this device, will send when you're back online" : `${outboxItems.length} requests waiting — saved on this device, will send when you're back online`}
              title="Queued on this device — tap for details"
              className="rounded-full border bg-[var(--surface)] flex items-center gap-1.5 px-3 text-[11px] font-extrabold active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              style={{
                minHeight: 36,
                touchAction: "manipulation",
                color: "#f59e0b",
                borderColor: "var(--border)",
              }}
            >
              <span aria-hidden="true">📮</span>
              <span>Will send{outboxItems.length > 1 ? ` ×${outboxItems.length}` : ""}</span>
            </button>
          )}
          {fbPillState && (
            <button

// ---- Part 4: queue rows with Edit / Delete / Retry now, inside the queue modal (was lines 688-718) ----
              {outboxItems.length === 0 && openFbItems.length === 0 && effectiveNewAppItems.length === 0 && <div className="text-[13px] text-[var(--dim)]">No open requests.</div>}
              {outboxItems.length > 0 && (
                <div className="text-[11px] font-extrabold tracking-wide uppercase" style={{ color: "#f59e0b" }}>
                  Waiting to send — saved on this device
                </div>
              )}
              {outboxItems.map(r => (
                <div key={`ob-${r.id}`} className="rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
                  {obEditId === r.id ? (
                    <div>
                      <textarea value={obEditText} onChange={e => { setObEditText(e.target.value); setFbEditErr(null); }} rows={4} autoFocus className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13.5px] leading-snug text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] resize-none" />
                      <div className="mt-2 flex gap-2">
                        <button onClick={saveObEdit} className="flex-1 rounded-[9px] bg-[var(--text)] text-[var(--bg)] text-[12.5px] font-bold py-2 active:scale-[0.98]">Save</button>
                        <button onClick={() => { setObEditId(null); setFbEditErr(null); }} className="flex-1 rounded-[9px] border border-[var(--border)] text-[var(--text)] text-[12.5px] font-bold py-2 active:scale-[0.98]">Keep as is</button>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[13.5px] leading-snug whitespace-pre-wrap text-[var(--text)]">{r.text}</div>
                  )}
                  <div className="mt-2 flex items-center gap-1.5 text-[11.5px] font-extrabold" style={{ color: "#f59e0b" }}>
                    <span aria-hidden="true">📮</span>
                    <span>Waiting for signal{r.attempts > 0 ? ` — tried ${r.attempts}×, will keep going` : ""}</span>
                    {!!r.who && <span className="ml-auto font-bold" style={{ color: "var(--dim)" }}>{r.who === meNow ? "you" : r.who}</span>}
                  </div>
                  {obEditId !== r.id && (
                    <div className="mt-2 flex gap-2">
                      <button onClick={() => startObEdit(r)} className="rounded-[8px] border border-[var(--border)] text-[var(--dim)] text-[11.5px] font-bold px-2.5 py-1.5 active:scale-[0.97]">✏️ Edit</button>
                      <button onClick={() => deleteObItem(r.id)} className="rounded-[8px] border border-[var(--border)] text-[var(--crit)] text-[11.5px] font-bold px-2.5 py-1.5 active:scale-[0.97]">✕ Delete</button>
                      <button onClick={() => retryObItem(r.id)} className="rounded-[8px] border border-[var(--border)] text-[var(--accent)] text-[11.5px] font-bold px-2.5 py-1.5 active:scale-[0.97]">↻ Retry now</button>
                    </div>
                  )}
