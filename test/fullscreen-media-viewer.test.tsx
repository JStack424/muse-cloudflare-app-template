import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FullscreenMediaViewer, mediaViewerIndex, type FullscreenMediaItem } from "../client/src/fullscreen-media-viewer";

let root: Root | null = null;
const items: FullscreenMediaItem[] = [
  { src: "/one.jpg", alt: "First scene", title: "First", caption: "First caption", metadata: <time dateTime="2026-08-25">August 25</time> },
  { src: "/two.jpg", alt: "Second scene", title: "Second" },
];

beforeAll(() => {
  if (typeof document === "undefined") GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
  document.documentElement.style.overflow = "";
  document.body.style.overflow = "";
});

async function renderViewer(props: Partial<React.ComponentProps<typeof FullscreenMediaViewer>> = {}) {
  const opener = document.createElement("button");
  opener.textContent = "Open";
  document.body.append(opener);
  opener.focus();
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const closed: string[] = [];
  const changed: number[] = [];
  await act(async () => {
    root?.render(<FullscreenMediaViewer items={items} index={0} onClose={() => closed.push("closed")} onIndexChange={value => changed.push(value)} {...props} />);
    await new Promise(resolve => setTimeout(resolve, 1));
  });
  return { host, opener, closed, changed };
}

describe("Fullscreen Media Viewer", () => {
  test("wraps or clamps controlled indexes predictably", () => {
    expect(mediaViewerIndex(0, -1, 3, true)).toBe(2);
    expect(mediaViewerIndex(2, 1, 3, true)).toBe(0);
    expect(mediaViewerIndex(0, -1, 3, false)).toBe(0);
    expect(mediaViewerIndex(2, 1, 3, false)).toBe(2);
  });

  test("renders dialog semantics, meaningful media, caption, metadata, and loading state", async () => {
    const { host } = await renderViewer();
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute("aria-labelledby")).toBeTruthy();
    expect(host.querySelector('img[alt="First scene"]')).not.toBeNull();
    expect(host.textContent).toContain("First caption");
    expect(host.querySelector("time")?.getAttribute("datetime")).toBe("2026-08-25");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Loading image");
  });

  test("supports button and arrow navigation with explicit controlled callbacks", async () => {
    const { host, changed } = await renderViewer();
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Next image"]')!.click());
    expect(changed).toEqual([1]);
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(changed).toEqual([1, 1]);
  });

  test("clamped navigation disables the unavailable edge and optional navigation hides controls", async () => {
    const first = await renderViewer({ wrap: false });
    expect(first.host.querySelector<HTMLButtonElement>('button[aria-label="Previous image"]')?.disabled).toBe(true);
    await act(async () => root?.unmount());
    root = null;
    const hidden = await renderViewer({ navigation: false });
    expect(hidden.host.querySelector('button[aria-label="Next image"]')).toBeNull();
  });

  test("Escape closes, focus returns, and scroll lock is cleaned up", async () => {
    const { opener, closed } = await renderViewer();
    expect(document.body.style.overflow).toBe("hidden");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(closed).toEqual(["closed"]);
    await act(async () => root?.unmount());
    root = null;
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(opener);
  });

  test("shows an error fallback while preserving the item's surrounding content", async () => {
    const { host } = await renderViewer();
    await act(async () => host.querySelector("img")!.dispatchEvent(new Event("error", { bubbles: true })));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Image unavailable");
    expect(host.textContent).toContain("First caption");
  });

  test("keeps bounded swipe and cancellation safeguards in the copy-first source", async () => {
    const source = await Bun.file(new URL("../client/src/fullscreen-media-viewer.tsx", import.meta.url)).text();
    expect(source).toContain("Math.abs(dx) >= 56");
    expect(source).toContain("Math.abs(dx) > Math.abs(dy) * 1.25");
    expect(source).toContain("onPointerCancel");
    expect(source).toContain("onLostPointerCapture");
    expect(source).toContain('touchAction: "pan-y pinch-zoom"');
    expect(source).toContain("motion-reduce:transition-none");
  });
});
