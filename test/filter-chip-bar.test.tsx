import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FilterChipBar, normalizeFilterSelection, toggleFilterSelection, type FilterChipOption, type FilterChipSelectionMode } from "../client/src/filter-chip-bar";

let root: Root | null = null;
const options: FilterChipOption[] = [
  { id: "open", label: "Open now", count: 18 },
  { id: "nearby", label: "Nearby", count: 9, exclusiveGroup: "distance" },
  { id: "anywhere", label: "Anywhere", count: 128, exclusiveGroup: "distance" },
  { id: "reserved", label: "Reservations", count: 7, disabled: true },
  { id: "long", label: "An intentionally long label for a narrow phone" },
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

async function render(initial: string[] = ["open"], mode: FilterChipSelectionMode = "multiple", currentOptions = options) {
  const changes: string[][] = [];
  const host = document.createElement("div");
  host.style.width = "320px";
  document.body.append(host);
  root = createRoot(host);
  function Harness() {
    const [selected, setSelected] = useState(initial);
    return <FilterChipBar label="Filter places" options={currentOptions} selectedIds={selected} mode={mode} onChange={next => { changes.push(next); setSelected(next); }} />;
  }
  await act(async () => root?.render(<Harness />));
  return { host, changes };
}

function chip(host: HTMLElement, label: string) {
  return Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')).find(button => button.textContent?.includes(label))!;
}

async function key(button: HTMLButtonElement, value: string) {
  await act(async () => button.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })));
}

describe("filter chip selection helpers", () => {
  test("normalizes in option order and prunes disabled, removed, duplicate-group, and extra single selections", () => {
    expect(normalizeFilterSelection(options, ["missing", "anywhere", "open", "reserved", "nearby"])).toEqual(["open", "nearby"]);
    expect(normalizeFilterSelection(options, ["long", "open"], "single")).toEqual(["open"]);
    expect(normalizeFilterSelection(options.slice(1), ["open", "long"])).toEqual(["long"]);
  });

  test("toggles single and multiple selections and replaces exclusive siblings", () => {
    expect(toggleFilterSelection(options, ["open", "nearby"], "anywhere")).toEqual(["open", "anywhere"]);
    expect(toggleFilterSelection(options, ["open"], "open")).toEqual([]);
    expect(toggleFilterSelection(options, ["open"], "reserved")).toEqual(["open"]);
    expect(toggleFilterSelection(options, ["open"], "open", "single", false)).toEqual(["open"]);
    expect(toggleFilterSelection(options, ["open"], "nearby", "single", false)).toEqual(["nearby"]);
  });
});

describe("FilterChipBar copy-first contract", () => {
  test("exposes a labeled group, pressed/disabled states, result counts, and stable clear footprint", async () => {
    const { host, changes } = await render(["open"]);
    const group = host.querySelector<HTMLElement>('[role="group"]')!;
    expect(group.getAttribute("aria-labelledby")).toBeTruthy();
    expect(chip(host, "Open now").getAttribute("aria-pressed")).toBe("true");
    expect(chip(host, "Reservations").disabled).toBe(true);
    expect(host.querySelector('[aria-label="18 results"]')).not.toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toBe("1 selected");
    const clear = Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Clear all") as HTMLButtonElement;
    await act(async () => clear.click());
    expect(changes.at(-1)).toEqual([]);
    expect(clear.disabled).toBe(true);
    expect(clear.getAttribute("aria-hidden")).toBe("true");
  });

  test("applies controlled single/multiple and exclusive-group changes", async () => {
    const multiple = await render(["open", "nearby"]);
    await act(async () => chip(multiple.host, "Anywhere").click());
    expect(multiple.changes.at(-1)).toEqual(["open", "anywhere"]);
    await act(async () => root?.unmount());
    root = null;
    document.body.replaceChildren();
    const single = await render(["open"], "single");
    await act(async () => chip(single.host, "Nearby").click());
    expect(single.changes.at(-1)).toEqual(["nearby"]);
  });

  test("uses roving arrow/Home/End focus, skips disabled chips, and leaves Tab native", async () => {
    const { host } = await render(["open"]);
    const open = chip(host, "Open now");
    const nearby = chip(host, "Nearby");
    const long = chip(host, "intentionally long");
    expect(open.tabIndex).toBe(0);
    open.focus();
    await key(open, "ArrowRight");
    expect(document.activeElement).toBe(nearby);
    await key(nearby, "End");
    expect(document.activeElement).toBe(long);
    await key(long, "ArrowLeft");
    expect(document.activeElement).toBe(chip(host, "Anywhere"));
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(async () => long.dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(false);
  });

  test("keeps a single-line narrow overflow rail with touch and safe-area affordances", async () => {
    const { host } = await render();
    const rail = host.querySelector<HTMLElement>('[data-filter-chip-overflow] [role="group"]')!;
    expect(rail.className).toContain("overflow-x-auto");
    expect(rail.className).toContain("safe-area-inset-left");
    expect(rail.style.touchAction).toContain("pan-x");
    expect(host.querySelector('[data-filter-chip-overflow]')).not.toBeNull();
  });
});
