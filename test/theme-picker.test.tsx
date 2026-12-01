import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { APP_THEMES, DEFAULT_APP_THEME, resolveAppTheme } from "../client/src/theme-registry";
import { applyThemePreference, initializeThemePreference, readThemePreference, saveThemePreference, subscribeToThemePreference, THEME_STORAGE_KEY } from "../client/src/theme-preference";
import { ThemePicker } from "../client/src/theme-picker";

let root: Root | null = null;
beforeAll(() => {
  if (typeof document === "undefined") GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

const memoryStorage = (initial: string | null = null) => {
  let value = initial;
  return {
    getItem: (key: string) => key === THEME_STORAGE_KEY ? value : null,
    setItem: (key: string, next: string) => { if (key === THEME_STORAGE_KEY) value = next; },
    value: () => value,
  };
};

describe("theme registry and preference runtime", () => {
  test("publishes unique registered ids and falls back safely", () => {
    expect(new Set(APP_THEMES.map(theme => theme.id)).size).toBe(APP_THEMES.length);
    expect(resolveAppTheme("sunset")).toBe("sunset");
    expect(resolveAppTheme("removed-theme")).toBe(DEFAULT_APP_THEME);
    expect(resolveAppTheme(null)).toBe(DEFAULT_APP_THEME);
  });

  test("applies stored preference before render and persists valid values", () => {
    const storage = memoryStorage("evergreen");
    const rootElement = { dataset: {} as DOMStringMap };
    expect(initializeThemePreference({ storage, root: rootElement })).toBe("evergreen");
    expect(rootElement.dataset.appTheme).toBe("evergreen");
    expect(saveThemePreference("sunset", { storage, root: rootElement })).toBe("sunset");
    expect(storage.value()).toBe("sunset");
    expect(rootElement.dataset.appTheme).toBe("sunset");
  });

  test("survives unavailable storage and invalid stored values", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    const rootElement = { dataset: {} as DOMStringMap };
    expect(readThemePreference(blocked)).toBe(DEFAULT_APP_THEME);
    expect(saveThemePreference("evergreen", { storage: blocked, root: rootElement })).toBe("evergreen");
    expect(rootElement.dataset.appTheme).toBe("evergreen");
    expect(applyThemePreference("invalid", rootElement)).toBe(DEFAULT_APP_THEME);
  });

  test("synchronizes matching storage events across tabs", () => {
    const target = new EventTarget();
    const rootElement = { dataset: {} as DOMStringMap };
    const seen: string[] = [];
    const unsubscribe = subscribeToThemePreference(theme => seen.push(theme), target as unknown as Window, rootElement);
    const event = new Event("storage") as StorageEvent;
    Object.defineProperties(event, { key: { value: THEME_STORAGE_KEY }, newValue: { value: "sunset" } });
    target.dispatchEvent(event);
    expect(seen).toEqual(["sunset"]);
    expect(rootElement.dataset.appTheme).toBe("sunset");
    unsubscribe();
  });
});

describe("ThemePicker", () => {
  test("uses a labeled native radio group with selected and disabled semantics", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const changes: string[] = [];
    await act(async () => root?.render(<ThemePicker value="app-template" onChange={theme => changes.push(theme)} />));
    expect(host.querySelector("fieldset legend")?.textContent).toBe("Color theme");
    const radios = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios).toHaveLength(APP_THEMES.length);
    expect(radios[0]?.checked).toBe(true);
    expect(radios.every(radio => radio.closest("label")?.className.includes("min-h-14"))).toBe(true);
    await act(async () => radios[1]?.click());
    expect(changes).toEqual(["sunset"]);
  });
});
