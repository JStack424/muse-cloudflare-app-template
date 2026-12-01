import { forwardRef, useLayoutEffect, type ComponentPropsWithoutRef, type RefObject } from "react";
import { flushSync } from "react-dom";

/**
 * Mount the composer and focus its textarea before the initiating pointer/click
 * gesture returns. Mobile browsers require this synchronous focus to open the
 * software keyboard.
 */
export function openFeedbackComposerSynchronously(
  mountComposer: () => void,
  textareaRef: RefObject<HTMLTextAreaElement | null>,
) {
  flushSync(mountComposer);
  textareaRef.current?.focus({ preventScroll: true });
}

/** One-shot fallback for non-pointer openings; it never refocuses while typing. */
export function useInitialFeedbackFocus(
  open: boolean,
  textareaRef: RefObject<HTMLTextAreaElement | null>,
) {
  useLayoutEffect(() => {
    if (!open || !textareaRef.current) return;
    if (document.activeElement !== textareaRef.current) {
      textareaRef.current.focus({ preventScroll: true });
    }
  }, [open, textareaRef]);
}

/**
 * A module-level component type keeps the textarea's React identity stable.
 * Its DOM node survives every controlled-value render while the composer stays
 * mounted; no text-derived key or nested component factory is involved.
 */
export const StableFeedbackTextarea = forwardRef<
  HTMLTextAreaElement,
  ComponentPropsWithoutRef<"textarea">
>(function StableFeedbackTextarea(props, ref) {
  return <textarea {...props} ref={ref} />;
});
