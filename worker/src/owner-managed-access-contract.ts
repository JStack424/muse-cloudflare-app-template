/**
 * Reference contract only: adapters must bind these operations to an
 * app-prefixed D1 table and server-enforced owner authorization. This module
 * intentionally performs no persistence and never accepts builder/admin keys.
 */
export type ManagedCredentialRecord = {
  identity: string;
  displayName: string;
  role: "owner" | "collaborator";
  salt: Uint8Array;
  passphraseHash: Uint8Array;
  workFactor: number;
  createdAt: number;
  rotatedAt: number | null;
  revokedAt: number | null;
  sessionVersion: number;
};

export type ManagedAccessBatchInput = {
  identity: string;
  displayName: string;
  passphrase: string;
};

export const MANAGED_ACCESS_LIMITS = Object.freeze({
  maxBatch: 10,
  maxRequestBytes: 16_384,
  minPassphraseLength: 12,
});

export function assertManagedAccessBatchShape(rows: ManagedAccessBatchInput[]): void {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MANAGED_ACCESS_LIMITS.maxBatch) throw new Error("Invalid account batch.");
  const identities = new Set<string>();
  for (const row of rows) {
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(row.identity)) throw new Error("Invalid account identity.");
    if (!row.displayName.trim() || row.displayName.length > 80) throw new Error("Invalid display name.");
    if (row.passphrase.length < MANAGED_ACCESS_LIMITS.minPassphraseLength) throw new Error("Passphrase does not meet policy.");
    if (identities.has(row.identity)) throw new Error("Duplicate account identity.");
    identities.add(row.identity);
  }
}
