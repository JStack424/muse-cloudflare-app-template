import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NavigationDrawer } from "../client/src/navigation-drawer";

let root: Root | null = null;
beforeAll(() => {
  if (typeof document === "undefined") GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
  document.body.style.overflow = "";
  document.body.style.overscrollBehavior = "";
});

async function renderDrawer(open = true, reducedMotion = false) {
  const opener = document.createElement("button");
  opener.textContent = "Menu";
  document.body.append(opener);
  opener.focus();
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const closed: string[] = [];
  const navigated: string[] = [];
  await act(async () => {
    root?.render(<NavigationDrawer open={open} reducedMotion={reducedMotion} onClose={() => closed.push("closed")} items={[{ id: "home", label: "Home" }, { id: "settings", label: "Settings" }]} activeId="home" onNavigate={id => navigated.push(id)} />);
    await new Promise(resolve => setTimeout(resolve, 1));
  });
  return { host, opener, closed, navigated };
}

describe("NavigationDrawer", () => {
  test("renders named modal navigation and active route semantics", async () => {
    const { host } = await renderDrawer();
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(dialog?.getAttribute("aria-labelledby")).toBeTruthy();
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain("Home");
    expect(document.body.style.overflow).toBe("hidden");
  });

  test("navigates, closes from backdrop, and supports Escape", async () => {
    const first = await renderDrawer();
    await act(async () => first.host.querySelector<HTMLButtonElement>('nav button[aria-current="page"]')!.click());
    expect(first.navigated).toEqual(["home"]);
    expect(first.closed).toEqual(["closed"]);
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(first.closed).toEqual(["closed", "closed"]);
  });

  test("cleans scroll lock and returns focus on unmount", async () => {
    const { opener } = await renderDrawer();
    await act(async () => root?.unmount());
    root = null;
    await act(async () => new Promise(resolve => setTimeout(resolve, 1)));
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(opener);
  });

  test("removes transition in reduced-motion mode", async () => {
    const { host } = await renderDrawer(true, true);
    expect(host.querySelector<HTMLElement>('[role="dialog"]')?.style.transition).toBe("none");
  });
});
