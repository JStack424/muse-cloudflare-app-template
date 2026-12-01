import { useMemo, useRef, useState } from "react";
import { AppModal } from "./app-modal";
import { canRevokePerson, clearSecretFields, generateMemorablePassphrase, newAccessDraft, normalizeIdentity, OWNER_ACCESS_MAX_BATCH, validateAccessDrafts, withDerivedIdentity, type AccessDraft, type ManagedAccessPerson } from "./owner-managed-access-state";

export type CreatedAccess = { displayName: string; identity: string; passphrase: string };
export type OwnerManagedAccessProps = {
  people: ManagedAccessPerson[];
  onCreate: (people: CreatedAccess[]) => void | Promise<void>;
  onRotate: (identity: string, passphrase: string) => void | Promise<void>;
  onRevoke: (identity: string) => void | Promise<void>;
  demo?: boolean;
};

const button = "min-h-11 rounded-[12px] border border-[var(--border)] bg-[var(--bg)] px-3 text-[12.5px] font-extrabold text-[var(--text)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-50";
const input = "min-h-11 w-full rounded-[11px] border border-[var(--border)] bg-[var(--bg)] px-3 text-[14px] text-[var(--text)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]";

async function copyText(value: string): Promise<void> {
  if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
  await navigator.clipboard.writeText(value);
}

export function OwnerManagedAccess({ people, onCreate, onRotate, onRevoke, demo = false }: OwnerManagedAccessProps) {
  const [mode, setMode] = useState<"closed" | "create" | "handoff" | "rotate">("closed");
  const [drafts, setDrafts] = useState<AccessDraft[]>([newAccessDraft()]);
  const [errors, setErrors] = useState<ReturnType<typeof validateAccessDrafts>>([]);
  const [handoff, setHandoff] = useState<CreatedAccess[]>([]);
  const [rotating, setRotating] = useState<ManagedAccessPerson | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ManagedAccessPerson | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const rowRefs = useRef<Array<HTMLInputElement | null>>([]);

  const clearTransient = () => {
    setDrafts(rows => clearSecretFields(rows));
    setHandoff([]);
    setErrors([]);
    setCopyStatus("");
    setRotating(null);
    setRevealed(new Set());
  };
  const close = () => { clearTransient(); setMode("closed"); };
  const openCreate = () => { clearTransient(); setDrafts([newAccessDraft()]); setMode("create"); };
  const update = (index: number, patch: Partial<AccessDraft>) => setDrafts(rows => rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  const create = async () => {
    const nextErrors = validateAccessDrafts(drafts, people);
    setErrors(nextErrors);
    const firstInvalid = nextErrors.findIndex(item => Object.keys(item).length > 0);
    if (firstInvalid >= 0) { rowRefs.current[firstInvalid]?.focus(); return; }
    const result = drafts.map(row => ({ displayName: row.displayName.trim(), identity: normalizeIdentity(row.identity), passphrase: row.passphrase }));
    setBusy(true);
    try { await onCreate(result); setHandoff(result); setDrafts(clearSecretFields(drafts)); setMode("handoff"); }
    finally { setBusy(false); }
  };
  const rotate = async () => {
    if (!rotating) return;
    const nextErrors = validateAccessDrafts(drafts, people.filter(item => item.identity !== rotating.identity));
    const secretErrors = [{ passphrase: nextErrors[0]?.passphrase, confirm: nextErrors[0]?.confirm }];
    setErrors(secretErrors);
    if (secretErrors[0]!.passphrase || secretErrors[0]!.confirm) return;
    const result = { displayName: rotating.displayName, identity: rotating.identity, passphrase: drafts[0]!.passphrase };
    setBusy(true);
    try { await onRotate(rotating.identity, result.passphrase); setHandoff([result]); setDrafts(clearSecretFields(drafts)); setMode("handoff"); }
    finally { setBusy(false); }
  };
  const addRow = () => {
    if (drafts.length >= OWNER_ACCESS_MAX_BATCH) return;
    setDrafts(rows => [...rows, newAccessDraft(rows.length)]);
    requestAnimationFrame(() => rowRefs.current[drafts.length]?.focus());
  };
  const generate = (index: number) => { const passphrase = generateMemorablePassphrase(); update(index, { passphrase, confirm: passphrase }); };
  const doCopy = async (value: string, label: string) => {
    try { await copyText(value); setCopyStatus(`${label} copied.`); }
    catch { setCopyStatus("Copy failed. Select the text and copy it manually."); }
  };
  const handoffText = useMemo(() => handoff.map(item => `${item.displayName} (${item.identity}): ${item.passphrase}`).join("\n"), [handoff]);

  return <section data-owner-managed-access className="space-y-4">
    {demo && <div className="rounded-[12px] border border-amber-400/50 bg-amber-400/10 px-3 py-2 text-[12px] font-bold text-[var(--text)]">Demo only · Fictional people · Nothing is saved or sent</div>}
    <div className="flex items-start justify-between gap-3">
      <div><h2 className="text-[17px] font-extrabold">People with access</h2><p className="mt-1 text-[12.5px] leading-relaxed text-[var(--dim)]">Create accounts directly, then rotate or revoke them without exposing saved passphrases.</p></div>
      <button ref={addButton} type="button" onClick={openCreate} className={`${button} shrink-0 bg-[var(--accent)] text-white`}>Add people</button>
    </div>
    <ul className="space-y-2" aria-label="Managed access list">
      {people.map(person => <li key={person.identity} className="flex min-w-0 flex-wrap items-center gap-2 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3">
        <div className="min-w-[150px] flex-1"><div className="truncate text-[14px] font-extrabold">{person.displayName}</div><div className="truncate text-[11.5px] text-[var(--dim)]">{person.identity} · {person.role} · {person.status}</div></div>
        <button type="button" disabled={person.status !== "active"} onClick={() => { setRotating(person); setDrafts([{ ...newAccessDraft(), displayName: person.displayName, identity: person.identity }]); setMode("rotate"); }} className={button}>Rotate</button>
        <button type="button" disabled={!canRevokePerson(person, people)} title={!canRevokePerson(person, people) && person.role === "owner" ? "The last active owner cannot be revoked." : undefined} onClick={() => setRevokeTarget(person)} className={button}>Revoke</button>
      </li>)}
    </ul>

    <AppModal open={mode === "create" || mode === "rotate"} title={mode === "rotate" ? `Rotate ${rotating?.displayName ?? "access"}` : "Add people"} onClose={close} primaryAction={{ label: mode === "rotate" ? "Rotate access" : "Create access", onClick: () => void (mode === "rotate" ? rotate() : create()), busy }} secondaryAction={{ label: "Cancel", onClick: close }}>
      <p className="mb-4 text-[12.5px] text-[var(--dim)]">Passphrases stay in this temporary form and the one-time handoff. They are never saved by this demo.</p>
      <div className="space-y-4">
        {drafts.map((row, index) => <fieldset key={row.id} className="rounded-[14px] border border-[var(--border)] p-3">
          <legend className="px-1 text-[12px] font-extrabold">{mode === "rotate" ? rotating?.displayName : `Person ${index + 1}`}</legend>
          {mode === "create" && <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[12px] font-bold">Display name<input ref={node => { rowRefs.current[index] = node; }} value={row.displayName} onChange={event => setDrafts(rows => rows.map((item, i) => i === index ? withDerivedIdentity(item, event.target.value) : item))} className={`${input} mt-1`} aria-invalid={!!errors[index]?.displayName} /></label>
            <label className="text-[12px] font-bold">Stable identity<input value={row.identity} onChange={event => update(index, { identity: normalizeIdentity(event.target.value) })} className={`${input} mt-1`} aria-invalid={!!errors[index]?.identity} /></label>
          </div>}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-[12px] font-bold">Passphrase<input type={revealed.has(index) ? "text" : "password"} autoComplete="new-password" value={row.passphrase} onChange={event => update(index, { passphrase: event.target.value })} className={`${input} mt-1`} aria-invalid={!!errors[index]?.passphrase} /></label>
            <label className="text-[12px] font-bold">Confirm<input type="password" autoComplete="new-password" value={row.confirm} onChange={event => update(index, { confirm: event.target.value })} className={`${input} mt-1`} aria-invalid={!!errors[index]?.confirm} /></label>
          </div>
          <div className="mt-2 flex flex-wrap gap-2"><button type="button" onClick={() => generate(index)} className={button}>Generate locally</button><button type="button" onClick={() => setRevealed(current => { const next = new Set(current); next.has(index) ? next.delete(index) : next.add(index); return next; })} className={button}>{revealed.has(index) ? "Hide" : "Reveal"}</button><button type="button" disabled={!row.passphrase} onClick={() => void doCopy(row.passphrase, `Person ${index + 1} passphrase`)} className={button}>Copy</button>{mode === "create" && drafts.length > 1 && <button type="button" onClick={() => setDrafts(rows => rows.filter((_, i) => i !== index))} className={button}>Remove</button>}</div>
          {Object.values(errors[index] ?? {}).filter(Boolean).map(message => <p key={message} role="alert" className="mt-1 text-[11.5px] font-bold text-red-600 dark:text-red-300">{message}</p>)}
        </fieldset>)}
      </div>
      {mode === "create" && <button type="button" onClick={addRow} disabled={drafts.length >= OWNER_ACCESS_MAX_BATCH} className={`${button} mt-4 w-full`}>Add another person ({drafts.length}/{OWNER_ACCESS_MAX_BATCH})</button>}
    </AppModal>

    <AppModal open={mode === "handoff"} title="Copy access now" onClose={close} primaryAction={{ label: "Done — clear passphrases", onClick: close }}>
      <div role="note" className="rounded-[12px] bg-[var(--accent-soft)] p-3 text-[12.5px] font-bold">Passphrases cannot be viewed again. Copy them now; later changes require rotation.</div>
      <div className="mt-4 space-y-3">{handoff.map(item => <div key={item.identity} className="min-w-0 rounded-[12px] border border-[var(--border)] p-3"><div className="font-extrabold">{item.displayName} <span className="font-normal text-[var(--dim)]">({item.identity})</span></div><code className="mt-1 block break-all rounded bg-[var(--bg)] p-2 text-[12px]">{item.passphrase}</code><button type="button" onClick={() => void doCopy(`${item.identity}: ${item.passphrase}`, item.displayName)} className={`${button} mt-2`}>Copy</button></div>)}</div>
      {handoff.length > 1 && <button type="button" onClick={() => void doCopy(handoffText, "All access details")} className={`${button} mt-3 w-full`}>Copy all</button>}
      <p role="status" aria-live="polite" className="mt-2 min-h-5 text-[12px] font-bold text-[var(--dim)]">{copyStatus}</p>
    </AppModal>

    <AppModal open={!!revokeTarget} title={`Revoke ${revokeTarget?.displayName ?? "access"}?`} onClose={() => setRevokeTarget(null)} primaryAction={{ label: "Revoke access", onClick: () => { if (revokeTarget) void Promise.resolve(onRevoke(revokeTarget.identity)).finally(() => setRevokeTarget(null)); } }} secondaryAction={{ label: "Keep access", onClick: () => setRevokeTarget(null) }}>
      <p>This immediately blocks future sign-ins and must invalidate existing sessions for this identity. This action cannot revoke the last active owner.</p>
    </AppModal>
  </section>;
}
