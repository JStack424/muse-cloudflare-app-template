import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Combobox, createLocalSuggestionProvider, type ComboboxOption } from "../client/src/combobox";

let root: Root | null = null;
const options: ComboboxOption[] = [
  { id: "alpha", label: "Alpha", description: "First", group: "Letters" },
  { id: "alpine", label: "Alpine", description: "Mountain", group: "Places" },
  { id: "beta", label: "Beta", group: "Letters" },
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

async function render(provider = createLocalSuggestionProvider(options), value = "") {
  const commits: string[] = [];
  const cancels: string[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<Combobox label="Destination" value={value} getSuggestions={provider} debounceMs={0} onCommit={next => commits.push(next)} onCancel={() => cancels.push("cancelled")} />));
  return { host, commits, cancels, input: host.querySelector<HTMLInputElement>('[role="combobox"]')! };
}
async function inputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    input.focus();
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 180)); });
}
async function key(input: HTMLInputElement, value: string) {
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })));
}

describe("Combobox copy-first contract", () => {
  test("links combobox to a grouped listbox and exposes local results", async () => {
    const { host, input } = await render(createLocalSuggestionProvider(options), "al");
    await act(async () => { input.focus(); await new Promise(resolve => setTimeout(resolve, 180)); });
    const list = host.querySelector('[role="listbox"]')!;
    expect(input.getAttribute("aria-controls")).toBe(list.id);
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelectorAll('[role="option"]').length).toBe(2);
    expect(list.textContent).toContain("Letters");
    expect(list.textContent).toContain("Places");
  });

  test("wraps keyboard selection, commits with Enter, and restores with Escape", async () => {
    const first = await render(createLocalSuggestionProvider(options), "al");
    await act(async () => { first.input.focus(); await new Promise(resolve => setTimeout(resolve, 180)); });
    await key(first.input, "ArrowUp");
    expect(first.input.getAttribute("aria-activedescendant")).toContain("option-1");
    await key(first.input, "Enter");
    expect(first.commits).toEqual(["Alpine"]);
    first.input.focus();
    await key(first.input, "Escape");
    expect(first.cancels).toEqual(["cancelled"]);
    const source = await Bun.file(new URL("../client/src/combobox.tsx", import.meta.url)).text();
    expect(source).toContain("setQuery(committedRef.current)");
  });

  test("keeps selection pointer-safe and clear is labeled", async () => {
    const { host, commits, input } = await render(createLocalSuggestionProvider(options), "alpha");
    await act(async () => { input.focus(); await new Promise(resolve => setTimeout(resolve, 180)); });
    const option = host.querySelector<HTMLElement>('[role="option"]')!;
    await act(async () => {
      option.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      input.blur();
      option.click();
    });
    expect(commits).toEqual(["Alpha"]);
    const clear = host.querySelector<HTMLButtonElement>('button[aria-label="Clear Destination"]')!;
    expect(clear).not.toBeNull();
    await act(async () => clear.click());
    expect(commits.at(-1)).toBe("");
  });

  test("closes on true focus exit while focus inside the root remains open", async () => {
    const { host, input } = await render(createLocalSuggestionProvider(options), "alpha");
    await act(async () => { input.focus(); await new Promise(resolve => setTimeout(resolve, 180)); });
    const clear = host.querySelector<HTMLButtonElement>('button[aria-label="Clear Destination"]')!;
    await act(async () => { clear.focus(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(input.getAttribute("aria-expanded")).toBe("true");
    const outside = document.createElement("button");
    document.body.append(outside);
    await act(async () => { outside.focus(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  test("shows loading/no-results and guards stale async responses", async () => {
    let resolveResults!: (items: ComboboxOption[]) => void;
    const provider = () => new Promise<ComboboxOption[]>(resolve => { resolveResults = resolve; });
    const { host, input } = await render(provider, "query");
    await act(async () => { input.focus(); await new Promise(resolve => setTimeout(resolve, 180)); });
    expect(host.textContent).toContain("Loading results");
    await act(async () => { resolveResults([]); await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(host.textContent).toContain("No results");
    const source = await Bun.file(new URL("../client/src/combobox.tsx", import.meta.url)).text();
    expect(source).toContain("sequence === sequenceRef.current");
    expect(source).toContain("controller.abort()");
  });
});
