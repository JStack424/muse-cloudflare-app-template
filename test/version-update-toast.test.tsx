import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { cacheBustedVersionUrl, cleanVersionMarkerUrl, VersionUpdateToast } from "../client/src/version-update-toast";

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

async function render(props: Partial<React.ComponentProps<typeof VersionUpdateToast>> = {}) {
  const refreshes: string[] = [];
  const dismissals: string[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(
    <VersionUpdateToast
      visible
      appTitle="Example"
      onRefresh={() => refreshes.push("refresh")}
      onDismiss={() => dismissals.push("dismiss")}
      {...props}
    />,
  ));
  return { host, refreshes, dismissals };
}

describe("Version Update Toast copy-first contract", () => {
  test("replaces one marker while preserving route, query, and hash", () => {
    const next = cacheBustedVersionUrl("https://example.com/notes?view=grid&__app_update=old#today", 42);
    expect(next).toBe("https://example.com/notes?view=grid&__app_update=42#today");
    expect(cleanVersionMarkerUrl(next)).toBe("https://example.com/notes?view=grid#today");
    expect(cleanVersionMarkerUrl("https://example.com/notes?view=grid#today")).toBeNull();
  });

  test("announces politely and provides labeled 44px controls", async () => {
    const { host } = await render();
    const toast = host.querySelector<HTMLElement>("[data-version-update-toast]")!;
    expect(toast.getAttribute("aria-live")).toBe("polite");
    expect(toast.getAttribute("aria-atomic")).toBe("true");
    expect(toast.getAttribute("aria-label")).toBe("Example update available");
    expect(host.querySelector('button[aria-label="Dismiss update notification"]')).not.toBeNull();
    expect(host.innerHTML).toContain("min-h-11");
  });

  test("dismisses and commits refresh only once while exposing busy feedback", async () => {
    const first = await render();
    await act(async () => first.host.querySelector<HTMLButtonElement>('button[aria-label="Dismiss update notification"]')!.click());
    expect(first.dismissals).toEqual(["dismiss"]);

    await act(async () => root?.unmount());
    root = null;
    document.body.replaceChildren();
    const second = await render();
    const refresh = second.host.querySelectorAll<HTMLButtonElement>("button")[0]!;
    await act(async () => { refresh.click(); refresh.click(); });
    expect(refresh.getAttribute("aria-busy")).toBe("true");
    expect(refresh.disabled).toBe(true);
    expect(second.host.textContent).toContain("Refreshing…");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 180)); });
    expect(second.refreshes).toEqual(["refresh"]);
  });

  test("is controlled and can render an externally refreshing preview", async () => {
    const { host } = await render({ visible: false });
    expect(host.querySelector("[data-version-update-toast]")).toBeNull();
    await act(async () => root?.render(<VersionUpdateToast visible appTitle="Example" refreshing onRefresh={() => {}} onDismiss={() => {}} />));
    expect(host.textContent).toContain("Refreshing…");
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Dismiss update notification"]')!.disabled).toBe(true);
  });

  test("keeps subscription cleanup, safe history cleanup, and reduced-motion styles", async () => {
    const source = await Bun.file(new URL("../client/src/version-update-toast.tsx", import.meta.url)).text();
    const css = await Bun.file(new URL("../client/src/styles/components.css", import.meta.url)).text();
    const integration = await Bun.file(new URL("../client/src/version-update-toast-integration.tsx", import.meta.url)).text();
    expect(integration).toContain("return onUpdateAvailable(setVisible)");
    expect(integration).toContain("window.history.replaceState");
    expect(integration).toContain("window.location.replace(cacheBustedVersionUrl");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain(".version-update-spinner");
  });
});
