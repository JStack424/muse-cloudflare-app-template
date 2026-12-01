import { describe, expect, test } from "bun:test";
import { assertManagedAccessBatchShape } from "../worker/src/owner-managed-access-contract";
import { canRevokePerson, clearSecretFields, generateMemorablePassphrase, normalizeIdentity, validateAccessDrafts, type ManagedAccessPerson } from "../client/src/owner-managed-access-state";

const people: ManagedAccessPerson[] = [
  { identity: "avery-owner", displayName: "Avery Owner", role: "owner", status: "active" },
  { identity: "morgan-lee", displayName: "Morgan Lee", role: "collaborator", status: "active" },
];
const row = { id: "one", displayName: "Taylor Smith", identity: "taylor-smith", passphrase: "long-enough-phrase", confirm: "long-enough-phrase" };

describe("owner-managed access state", () => {
  test("derives bounded stable identities", () => {
    expect(normalizeIdentity("  José van Dyke  ")).toBe("jose-van-dyke");
    expect(normalizeIdentity("A".repeat(80))).toHaveLength(40);
  });
  test("validates a batch together and catches normalized collisions", () => {
    const errors = validateAccessDrafts([row, { ...row, id: "two", displayName: "Taylor SMITH", identity: "Taylor Smith", confirm: "different" }], people);
    expect(errors[0]).toEqual({});
    expect(errors[1]?.displayName).toContain("already");
    expect(errors[1]?.identity).toContain("already");
    expect(errors[1]?.confirm).toContain("match");
  });
  test("uses the supplied cryptographic source and produces a memorable 12+ character phrase", () => {
    let calls = 0;
    const phrase = generateMemorablePassphrase({ getRandomValues: array => { calls++; for (let i = 0; i < array.length; i++) (array as Uint32Array)[i] = i + 1; return array; } });
    expect(calls).toBe(1);
    expect(phrase.length).toBeGreaterThanOrEqual(12);
    expect(phrase.split("-")).toHaveLength(4);
  });
  test("clears plaintext and protects the final owner", () => {
    expect(clearSecretFields([row])[0]).toMatchObject({ passphrase: "", confirm: "" });
    expect(canRevokePerson(people[0]!, people)).toBe(false);
    expect(canRevokePerson(people[1]!, people)).toBe(true);
  });
  test("fails closed on invalid or duplicate server batch shapes", () => {
    expect(() => assertManagedAccessBatchShape([{ identity: "valid-person", displayName: "Valid Person", passphrase: "long-enough-phrase" }])).not.toThrow();
    expect(() => assertManagedAccessBatchShape([{ identity: "bad identity", displayName: "Bad", passphrase: "long-enough-phrase" }])).toThrow();
    expect(() => assertManagedAccessBatchShape(Array.from({ length: 11 }, (_, index) => ({ identity: `person-${index}`, displayName: `Person ${index}`, passphrase: "long-enough-phrase" })))).toThrow();
  });
});
