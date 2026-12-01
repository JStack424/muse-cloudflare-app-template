import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ActivityFeed, formatActivityTimestamp, type ActivityItem } from "../client/src/activity-feed";

let root: Root | null = null;
const now = "2026-08-25T20:00:00.000Z";

beforeAll(() => {
  if (typeof document === "undefined") GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

const baseItems: ActivityItem[] = [
  { id: "one", actor: { id: "a", name: "Ada Lovelace", imageUrl: "/broken-avatar.jpg" }, action: "completed", target: "First quest", timestamp: "2026-08-25T19:45:00.000Z", group: "Today", unread: true, href: "/quests/one", metadata: ["3-day streak"] },
  { id: "two", actor: { id: "b", name: "Grace Hopper" }, action: "posted a check-in to", target: "A very long target title for narrow layouts", timestamp: "2026-08-23T20:00:00.000Z", group: "Earlier", media: { src: "/broken-media.jpg", alt: "Check-in proof", fallbackLabel: "Proof unavailable" } },
];

async function render(props: Partial<ComponentProps<typeof ActivityFeed>> = {}) {
  const host = document.createElement("div");
  host.style.width = "320px";
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<ActivityFeed items={baseItems} now={now} {...props} />));
  return host;
}

describe("activity time presentation", () => {
  test("pairs concise relative text with machine-readable and absolute time", () => {
    const stamp = formatActivityTimestamp("2026-08-25T19:45:00.000Z", now, "en-US");
    expect(stamp.dateTime).toBe("2026-08-25T19:45:00.000Z");
    expect(stamp.relative).toContain("15 min");
    expect(stamp.absolute).toContain("Aug");
  });
});

describe("ActivityFeed copy-first rendering", () => {
  test("renders semantic lists, times, readable actor/action prose, groups, and unread text", async () => {
    const host = await render({ grouped: true });
    expect(host.querySelectorAll("ol").length).toBe(2);
    expect(host.querySelectorAll("li").length).toBe(2);
    const time = host.querySelector("time")!;
    expect(time.getAttribute("datetime")).toBe("2026-08-25T19:45:00.000Z");
    expect(time.getAttribute("title")).toBeTruthy();
    expect(host.textContent).toContain("Ada Lovelace completed First quest");
    expect(host.textContent).toContain("Unread");
    expect(host.querySelector('[data-activity-metadata]')?.className).toContain("flex-wrap");
  });

  test("keeps inert rows unfocusable and uses native links/buttons without duplicate keyboard activation", async () => {
    let calls = 0;
    const items: ActivityItem[] = [
      baseItems[0]!,
      { ...baseItems[1]!, id: "callback", media: undefined, onActivate: () => { calls += 1; } },
      { ...baseItems[1]!, id: "inert", media: undefined },
    ];
    const host = await render({ items });
    expect(host.querySelector('[data-activity-id="one"]')?.tagName).toBe("A");
    const button = host.querySelector<HTMLButtonElement>('[data-activity-id="callback"]')!;
    expect(button.tagName).toBe("BUTTON");
    expect(host.querySelector('[data-activity-id="inert"]')?.tagName).toBe("DIV");
    expect(host.querySelector('[data-activity-id="inert"]')?.getAttribute("tabindex")).toBeNull();
    await act(async () => button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(calls).toBe(0);
    await act(async () => button.click());
    expect(calls).toBe(1);
  });

  test("falls back failed avatar and media images without removing reserved regions", async () => {
    const host = await render();
    const images = host.querySelectorAll("img");
    await act(async () => images.forEach(image => image.dispatchEvent(new Event("error"))));
    expect(host.textContent).toContain("AL");
    expect(host.textContent).toContain("Proof unavailable");
    expect(host.querySelector('[data-activity-avatar]')?.className).toContain("size-11");
    expect(host.querySelector('[data-activity-media]')?.className).toContain("aspect-[16/9]");
  });

  test("renders cohesive initial loading, empty, loading-more, more, and end states", async () => {
    let host = await render({ loading: true });
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(host.textContent).toContain("Loading activity");
    await act(async () => root?.unmount()); root = null; document.body.replaceChildren();
    host = await render({ items: [] });
    expect(host.querySelector('[data-activity-empty]')?.textContent).toContain("No activity yet");
    await act(async () => root?.unmount()); root = null; document.body.replaceChildren();
    host = await render({ pageState: "loading" });
    expect(host.textContent).toContain("Loading more activity");
    await act(async () => root?.unmount()); root = null; document.body.replaceChildren();
    let loads = 0;
    host = await render({ pageState: "more", onLoadMore: () => { loads += 1; } });
    await act(async () => (host.querySelector('[data-activity-pagination] button') as HTMLButtonElement).click());
    expect(loads).toBe(1);
    await act(async () => root?.unmount()); root = null; document.body.replaceChildren();
    host = await render({ pageState: "end" });
    expect(host.textContent).toContain("caught up");
  });

  test("preserves item identity across reordering", async () => {
    const host = await render();
    const first = host.querySelector('[data-activity-id="one"]');
    await act(async () => root?.render(<ActivityFeed items={[...baseItems].reverse()} now={now} />));
    expect(host.querySelector('[data-activity-id="one"]')).toBe(first);
  });
});
