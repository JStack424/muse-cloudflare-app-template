import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const appSource = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const apiSource = readFileSync(new URL("../client/src/api.ts", import.meta.url), "utf8");
const workerSource = readFileSync(new URL("../worker/src/index.ts", import.meta.url), "utf8");

describe("feedback stays Working through release", () => {
  test("has no Publishing status or completed-row queue linger", () => {
    expect(appSource).not.toContain("Publishing…");
    expect(appSource).not.toContain("Publishing started");
    expect(apiSource).not.toContain('"finishing"');
    expect(workerSource).not.toContain('status = \'finishing\'');
    expect(workerSource).not.toContain("60_000");
    expect(appSource).toContain("Working…");
  });
});
