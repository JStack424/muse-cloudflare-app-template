import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  openFeedbackComposerSynchronously,
  StableFeedbackTextarea,
  useInitialFeedbackFocus,
} from "../client/src/feedback-focus";

let root: Root | null = null;

beforeAll(() => {
  if (typeof document === "undefined") GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
    root = null;
  }
  document.body.replaceChildren();
});

function FocusHarness() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [historyOpens, setHistoryOpens] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  useInitialFeedbackFocus(open, textareaRef);

  return <>
    <button data-testid="wand" onClick={() => openFeedbackComposerSynchronously(() => setOpen(true), textareaRef)}>Wand</button>
    {open && <div role="dialog">
      <StableFeedbackTextarea
        data-testid="feedback-textarea"
        ref={textareaRef}
        value={draft}
        onChange={event => setDraft(event.currentTarget.value)}
      />
      <button data-testid="history" onClick={() => setHistoryOpens(value => value + 1)}>History {historyOpens}</button>
    </div>}
  </>;
}

async function renderHarness() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<FocusHarness />));
  return host;
}

async function typeCharacter(textarea: HTMLTextAreaElement, character: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(textarea, textarea.value + character);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("feedback composer focus contract", () => {
  test("wand click synchronously mounts the textarea and leaves it active", async () => {
    const host = await renderHarness();
    const wand = host.querySelector<HTMLButtonElement>('[data-testid="wand"]')!;

    await act(async () => wand.click());

    const textarea = host.querySelector<HTMLTextAreaElement>('[data-testid="feedback-textarea"]');
    expect(textarea).not.toBeNull();
    expect(document.activeElement).toBe(textarea);
  });

  test("typing character by character preserves the exact textarea node and activeElement", async () => {
    const host = await renderHarness();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="wand"]')!.click());
    const original = host.querySelector<HTMLTextAreaElement>('[data-testid="feedback-textarea"]')!;

    for (const character of "focus") {
      await typeCharacter(original, character);
      expect(host.querySelector('[data-testid="feedback-textarea"]')).toBe(original);
      expect(document.activeElement).toBe(original);
    }
    expect(original.value).toBe("focus");
  });

  test("intentional controls can take focus without a render forcing it back", async () => {
    const host = await renderHarness();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="wand"]')!.click());
    const history = host.querySelector<HTMLButtonElement>('[data-testid="history"]')!;

    history.focus();
    await act(async () => history.click());

    expect(document.activeElement).toBe(history);
    expect(history.textContent).toBe("History 1");
  });
});
