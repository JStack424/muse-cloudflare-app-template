import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { canCancelServerFeedback } from "../client/src/feedback-controls";

const appSource = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");

describe("feedback Cancel visibility", () => {
  test.each([
    [null, true],
    ["", true],
    ["submitted", true],
    ["planning", true],
    ["plan_ready", true],
    [undefined, false],
    ["batching", false],
    ["seen", false],
    ["in_progress", false],
    ["handoff", false],
    ["recovery", false],
    ["needs_permission", false],
    ["blocked", false],
    ["completed", false],
    ["rejected", false],
    ["history", false],
    ["publishing", false],
  ] as const)("server status %p => %p", (status, expected) => {
    expect(canCancelServerFeedback(status)).toBe(expected);
  });

  test("keeps local outbox deletion while guarding the server Cancel control", () => {
    expect(appSource).toContain("deleteObItem(r.id)");
    expect(appSource).toContain(">✕ Delete</button>");
    expect(appSource).toContain("const canCancel = canCancelServerFeedback(r.status)");
    expect(appSource).toContain("{canCancel && (");
    expect(appSource).toContain(">✕ Cancel</button>");
  });
});
