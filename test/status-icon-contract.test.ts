import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const prompt = readFileSync(
  new URL("../templates/feedback-agent-prompt.txt", import.meta.url),
  "utf8",
);

describe("action-based user-facing status icons", () => {
  test("reserves green for deployed and live-checked work", () => {
    expect(prompt).toContain("`✅` means completed, deployed, and confirmed by the normal live checks");
    expect(prompt).toContain("Never use it for work that is only built, tested, committed, checkpointed");
  });

  test("uses orange for preserved automatic recovery without user action", () => {
    expect(prompt).toContain("`🟠` means unfinished, delayed, retrying, preserved, or temporarily failed");
    expect(prompt).toContain("`handoff`, `resume_ready`, `release_ready`");
    expect(prompt).toContain("the change is not live yet and no action is needed");
  });

  test("requires a concrete owner action for every red message", () => {
    expect(prompt).toContain("`🛑` means the owner must take a concrete action or make a decision");
    expect(prompt).toContain("Every red message must name that exact action");
    expect(prompt).not.toContain("Held lines start 🛑");
    expect(prompt).not.toContain("creation fails, mark blocked with reason and error output, and announce 🛑");
  });

  test("keeps routine and duplicate states silent", () => {
    expect(prompt).toContain("duplicate recovery notices, stale wakes");
    expect(prompt).toContain("stay silent");
  });
});
