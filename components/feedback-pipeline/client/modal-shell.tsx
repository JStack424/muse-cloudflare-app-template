import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";

type ModalShellProps = {
  children: ReactNode;
  onClose?: () => void;
  z?: number;
  closeOnBackdrop?: boolean;
  maxWidth?: number;
  backdropPadding?: string;
  /** Visible title id used as the dialog accessible name. */
  labelledBy?: string;
  /** Preferred first control. Synchronous callers may focus it before effects. */
  initialFocusRef?: RefObject<HTMLElement | null>;
};

const modalStack: symbol[] = [];
const STACK_EVENT = "cb-modal-stack-change";

function notifyStack() { window.dispatchEvent(new Event(STACK_EVENT)); }

function setBackgroundLocked(locked: boolean) {
  const nodes: HTMLElement[] = [
    document.documentElement,
    document.body,
    ...document.querySelectorAll<HTMLElement>("[data-generated-space-root]"),
    ...document.querySelectorAll<HTMLElement>(".app-scroll-panel"),
  ];
  nodes.forEach(el => {
    if (locked) {
      if (el.dataset.cbPrevOverflow === undefined) el.dataset.cbPrevOverflow = el.style.overflow || "__unset__";
      el.style.overflow = "hidden";
    } else if (el.dataset.cbPrevOverflow !== undefined) {
      el.style.overflow = el.dataset.cbPrevOverflow === "__unset__" ? "" : el.dataset.cbPrevOverflow;
      delete el.dataset.cbPrevOverflow;
    }
  });
}

const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])";

export function ModalShell({ children, onClose, z = 60, closeOnBackdrop = true, maxWidth = 400, backdropPadding = "0 24px", labelledBy, initialFocusRef }: ModalShellProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const tokenRef = useRef(Symbol("modal"));
  const previousFocus = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  const initialFocusRefRef = useRef(initialFocusRef);
  closeRef.current = onClose;
  initialFocusRefRef.current = initialFocusRef;
  const fallbackId = useId();
  const [topmost, setTopmost] = useState(false);

  useEffect(() => {
    const token = tokenRef.current;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (modalStack.length === 0) setBackgroundLocked(true);
    modalStack.push(token);
    const syncTopmost = () => setTopmost(modalStack.at(-1) === token);
    window.addEventListener(STACK_EVENT, syncTopmost);
    syncTopmost();
    notifyStack();
    window.setTimeout(() => {
      if (modalStack.at(-1) !== token) return;
      const dialog = dialogRef.current;
      const active = document.activeElement;
      // A synchronous gesture focus (or a quick intentional control click)
      // already inside the dialog always wins; this is fallback-only.
      if (active instanceof HTMLElement && dialog?.contains(active)) return;
      const first = dialog?.querySelector<HTMLElement>(FOCUSABLE);
      (initialFocusRefRef.current?.current ?? first ?? dialog)?.focus({ preventScroll: true });
    }, 0);
    return () => {
      window.removeEventListener(STACK_EVENT, syncTopmost);
      const index = modalStack.lastIndexOf(token);
      if (index >= 0) modalStack.splice(index, 1);
      if (modalStack.length === 0) setBackgroundLocked(false);
      notifyStack();
      previousFocus.current?.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!topmost) return;
      const dialog = dialogRef.current;
      if (event.key === "Escape" && closeRef.current) { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== "Tab" || !dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => !el.hidden && el.getAttribute("aria-hidden") !== "true");
      if (!items.length) { event.preventDefault(); dialog.focus(); return; }
      const first = items[0]!, last = items.at(-1)!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [topmost]);

  const backdropStyle: CSSProperties = {
    zIndex: z, overflowY: "auto", WebkitOverflowScrolling: "touch" as any, overscrollBehavior: "contain",
    display: "flex", flexDirection: "column", alignItems: "center", padding: backdropPadding,
    scrollPaddingTop: "calc(env(safe-area-inset-top, 0px) + 8px)",
    scrollPaddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 8px)",
  };

  return (
    <div
      role="dialog"
      aria-modal={topmost ? "true" : undefined}
      aria-hidden={topmost ? undefined : "true"}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : "Dialog"}
      onClick={event => { if (topmost && closeOnBackdrop && onClose && event.target === event.currentTarget) onClose(); }}
      className="fixed inset-0 bg-black/55 backdrop-blur-sm"
      style={backdropStyle}
    >
      <div ref={dialogRef} id={fallbackId} tabIndex={-1} data-cb-dialog className="cb-ms-dialog" style={{ maxWidth, width: "100%" }} onClick={event => event.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}
