import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MediaCarousel, boundedCarouselPreloads, carouselPage, type MediaCarouselItem } from "../client/src/media-carousel";

let root: Root | null = null;
const items: MediaCarouselItem[] = [
  { id: "one", src: "/one.jpg", alt: "First scene", caption: "First caption" },
  { id: "two", src: "/two.jpg", alt: "Second scene" },
  { id: "three", src: "/three.jpg", alt: "Third scene" },
];

beforeAll(() => {
  if (typeof document === "undefined") GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

async function renderCarousel(overrides: Partial<React.ComponentProps<typeof MediaCarousel>> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const changed: string[] = [];
  await act(async () => root?.render(<MediaCarousel items={items} activeId="one" onActiveIdChange={id => changed.push(id)} {...overrides} />));
  return { host, changed };
}

describe("MediaCarousel", () => {
  test("pages predictably at looping and clamped boundaries", () => {
    expect(carouselPage(0, -1, 3, true)).toBe(2);
    expect(carouselPage(2, 1, 3, true)).toBe(0);
    expect(carouselPage(0, -1, 3, false)).toBe(0);
    expect(carouselPage(2, 1, 3, false)).toBe(2);
  });

  test("preloads only unique immediate neighbors", () => {
    expect(boundedCarouselPreloads(1, 5, false)).toEqual([0, 2]);
    expect(boundedCarouselPreloads(0, 2, true)).toEqual([1]);
    expect(boundedCarouselPreloads(0, 1, true)).toEqual([]);
  });

  test("renders carousel semantics, stable frame, status, caption, and controls", async () => {
    const { host } = await renderCarousel({ aspectRatio: "4 / 3" });
    const carousel = host.querySelector<HTMLElement>('[data-media-carousel]')!;
    expect(carousel.getAttribute("role")).toBe("region");
    expect(carousel.getAttribute("aria-roledescription")).toBe("carousel");
    expect(carousel.getAttribute("style")).toContain("touch-action: pan-y");
    expect(host.querySelector<HTMLElement>("img")?.style.aspectRatio).not.toBe("4 / 3");
    expect(host.querySelector("img")?.getAttribute("alt")).toBe("First scene");
    expect(host.textContent).toContain("Item 1 of 3");
    expect(host.textContent).toContain("First caption");
    expect(host.querySelector('button[aria-label="Previous slide"]')).not.toBeNull();
  });

  test("supports buttons and keyboard without trapping Tab", async () => {
    const { host, changed } = await renderCarousel();
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Next slide"]')!.click());
    await act(async () => host.querySelector<HTMLElement>('[data-media-carousel]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    await act(async () => host.querySelector<HTMLElement>('[data-media-carousel]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(changed).toEqual(["two", "three"]);
  });

  test("shows loading, recoverable error, and retry states", async () => {
    const { host } = await renderCarousel();
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Loading image");
    await act(async () => host.querySelector("img")!.dispatchEvent(new Event("error", { bubbles: true })));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Image unavailable");
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    expect(host.querySelector("img")).not.toBeNull();
  });

  test("keeps swipe arbitration, timer pauses, cleanup, and reduced-motion safeguards in source", async () => {
    const source = await Bun.file(new URL("../client/src/media-carousel.tsx", import.meta.url)).text();
    expect(source).toContain("Math.abs(dx) >= 52");
    expect(source).toContain("Math.abs(dx) > Math.abs(dy) * 1.25");
    expect(source).toContain("suppressClick.current = true");
    expect(source).toContain('document.addEventListener("visibilitychange"');
    expect(source).toContain("motionReduced || focused || hovered || interacting || hidden");
    expect(source).toContain("window.clearTimeout(timer)");
    expect(source).toContain("setTimerEpoch(value => value + 1)");
  });
});
