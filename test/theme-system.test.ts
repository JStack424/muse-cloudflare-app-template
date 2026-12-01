import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

describe("central theme system", () => {
  test("has one stylesheet entry point and no legacy mixed sheet", () => {
    expect(read("client/src/main.tsx")).toContain('import "./styles/index.css"');
    expect(existsSync(resolve(root, "client/src/theme.css"))).toBe(false);
    expect(read("client/src/styles/index.css")).toContain('@import "./theme.css"');
    expect(read("client/src/styles/index.css")).toContain('@import "./base.css"');
    expect(read("client/src/styles/index.css")).toContain('@import "./components.css"');
  });

  test("publishes complete semantic light and dark theme tokens", () => {
    const theme = read("client/src/styles/theme.css");
    for (const token of ["--bg", "--surface", "--text", "--dim", "--border", "--accent", "--on-accent", "--crit", "--warning", "--success", "--status-planning", "--status-handoff", "--overlay", "--shadow-card"]) {
      expect(theme.match(new RegExp(`${token}:`, "g"))?.length).toBeGreaterThanOrEqual(2);
    }
    for (const token of ["--radius", "--font-sans", "--motion-fast"]) expect(theme).toContain(`${token}:`);
    expect(theme).toContain("prefers-color-scheme: dark");
  });

  test("registered palette sheets have complete light and dark color contracts", () => {
    const index = read("client/src/styles/index.css");
    const colorTokens = ["--bg", "--surface", "--surface-2", "--text", "--dim", "--dim-2", "--border", "--accent", "--accent-soft", "--on-accent", "--focus-ring", "--crit", "--warning", "--success", "--status-planning", "--status-handoff", "--overlay", "--overlay-soft", "--shadow-card", "--shadow-modal"];
    for (const id of ["sunset", "evergreen"]) {
      expect(index).toContain(`@import "./themes/${id}.css"`);
      const sheet = read(`client/src/styles/themes/${id}.css`);
      expect(sheet).toContain(`:root[data-app-theme="${id}"]`);
      expect(sheet).toContain("prefers-color-scheme: dark");
      for (const token of colorTokens) expect(sheet.match(new RegExp(`${token}:`, "g"))?.length).toBe(2);
    }
  });

  test("applies a validated preference before React mounts and retains copy-first source", () => {
    const main = read("client/src/main.tsx");
    expect(main.indexOf("initializeThemePreference();")).toBeLessThan(main.indexOf("createRoot(rootEl)"));
    for (const path of ["client/src/theme-registry.ts", "client/src/theme-preference.ts", "client/src/theme-picker.tsx", "client/src/styles/README.md"]) expect(existsSync(resolve(root, path))).toBe(true);
  });

  test("core component recipes consume semantic tokens", () => {
    const css = read("client/src/styles/components.css");
    for (const recipe of [".ui-surface", ".ui-modal-backdrop", ".ui-modal-surface", ".ui-button--primary", ".ui-button--secondary", ".ui-icon-button", ".ui-field", ".ui-chip"]) expect(css).toContain(recipe);
    expect(read("client/src/modal-shell.tsx")).toContain("ui-modal-backdrop");
    expect(read("client/src/app-modal.tsx")).toContain("ui-modal-surface");
  });
});
