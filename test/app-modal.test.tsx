import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = readFileSync(resolve(import.meta.dir, "../client/src/app-modal.tsx"), "utf8");
const componentStyles = readFileSync(resolve(import.meta.dir, "../client/src/styles/components.css"), "utf8");

describe("AppModal copy-first contract", () => {
  test("keeps required accessible title and close semantics", () => {
    expect(source).toContain("title: string");
    expect(source).toContain("labelledBy={titleId}");
    expect(source).toContain('aria-label={`Close ${title}`}');
    expect(source).toContain("onClose={onClose}");
  });

  test("keeps chrome fixed and only the body scrolling", () => {
    expect(source).toContain("data-app-modal-header");
    expect(source).toContain("data-app-modal-body");
    expect(source).toContain("data-app-modal-footer");
    expect(source).toMatch(/data-app-modal-body[^>]+min-h-0 flex-1 overflow-y-auto/);
    expect(source).toContain("100dvh");
    expect(source).toContain("safe-area-inset-top");
    expect(source).toContain('WebkitOverflowScrolling: "touch"');
  });

  test("keeps the title compact and actions inline in stable order", () => {
    expect(source).toMatch(/data-app-modal-header[^>]+px-5 py-3/);
    expect(source).not.toContain("flex-col-reverse");
    expect(source).toMatch(/data-app-modal-footer[^>]+flex-row justify-end/);
    expect(source.indexOf("{secondaryAction &&")).toBeLessThan(source.indexOf("{primaryAction &&"));
    expect(source).toContain("const hasActions = Boolean(primaryAction || secondaryAction)");
    expect(source.match(/ui-button ui-button--/g)?.length).toBe(2);
    expect(componentStyles).toMatch(/\.ui-button\s*\{[^}]*min-height:\s*44px/s);
    expect(source.match(/sm:flex-none/g)?.length).toBe(2);
    expect(source).toContain("size-11 shrink-0");
    expect(source).toContain("aria-busy={primaryAction.busy || undefined}");
  });

  test("documents copy boundaries beside the implementation", () => {
    expect(source).toContain("KEEP STANDARD");
    expect(source).toContain("CUSTOMIZE HERE");
  });
});
