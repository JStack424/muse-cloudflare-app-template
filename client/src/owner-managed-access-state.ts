export const OWNER_ACCESS_MAX_BATCH = 10;
export const OWNER_ACCESS_MIN_PASSPHRASE = 12;

export type ManagedAccessStatus = "active" | "revoked";
export type ManagedAccessPerson = {
  identity: string;
  displayName: string;
  role: "owner" | "collaborator";
  status: ManagedAccessStatus;
};
export type AccessDraft = { id: string; displayName: string; identity: string; passphrase: string; confirm: string };
export type AccessDraftErrors = Partial<Record<"displayName" | "identity" | "passphrase" | "confirm", string>>;

export function normalizeIdentity(value: string): string {
  return value.trim().toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}
export function newAccessDraft(index = 0): AccessDraft {
  return { id: `draft-${Date.now()}-${index}`, displayName: "", identity: "", passphrase: "", confirm: "" };
}
export function withDerivedIdentity(draft: AccessDraft, displayName: string): AccessDraft {
  const oldDerived = normalizeIdentity(draft.displayName);
  return { ...draft, displayName, identity: !draft.identity || draft.identity === oldDerived ? normalizeIdentity(displayName) : draft.identity };
}
export function clearSecretFields(drafts: AccessDraft[]): AccessDraft[] {
  return drafts.map(row => ({ ...row, passphrase: "", confirm: "" }));
}
export function validateAccessDrafts(drafts: AccessDraft[], existing: ManagedAccessPerson[] = []): AccessDraftErrors[] {
  const identities = new Set(existing.map(person => normalizeIdentity(person.identity)));
  const names = new Set(existing.map(person => person.displayName.trim().toLocaleLowerCase()));
  return drafts.map(row => {
    const errors: AccessDraftErrors = {};
    const name = row.displayName.trim();
    const identity = normalizeIdentity(row.identity);
    if (!name) errors.displayName = "Enter a name.";
    else if (names.has(name.toLocaleLowerCase())) errors.displayName = "That name already has access.";
    else names.add(name.toLocaleLowerCase());
    if (!identity || identity.length < 2) errors.identity = "Use at least two letters or numbers.";
    else if (identities.has(identity)) errors.identity = "That identity is already in use.";
    else identities.add(identity);
    if (row.passphrase.length < OWNER_ACCESS_MIN_PASSPHRASE) errors.passphrase = `Use at least ${OWNER_ACCESS_MIN_PASSPHSE_SAFE()} characters.`;
    if (row.confirm !== row.passphrase) errors.confirm = "Passphrases do not match.";
    return errors;
  });
}
function OWNER_ACCESS_MIN_PASSPHSE_SAFE() { return OWNER_ACCESS_MIN_PASSPHRASE; }

const WORDS = ["amber", "comet", "harbor", "maple", "orbit", "pocket", "ripple", "sunny", "velvet", "willow", "acorn", "cobalt", "meadow", "pepper", "rocket", "tulip"];
export function generateMemorablePassphrase(cryptoSource: Pick<Crypto, "getRandomValues"> = crypto): string {
  const random = new Uint32Array(4);
  cryptoSource.getRandomValues(random);
  const words = Array.from(random.slice(0, 3), value => WORDS[value % WORDS.length]);
  return `${words.join("-")}-${String(1000 + (random[3]! % 9000))}`;
}
export function canRevokePerson(person: ManagedAccessPerson, people: ManagedAccessPerson[]): boolean {
  if (person.status !== "active") return false;
  if (person.role !== "owner") return true;
  return people.filter(item => item.role === "owner" && item.status === "active").length > 1;
}
