import { useEffect, useId, useRef, type RefObject } from "react";
import type { NavigationDrawerSide } from "./navigation-drawer-swipe";

export type NavigationDrawerItem = {
  id: string;
  label: string;
  description?: string;
  disabled?: boolean;
};

export type NavigationDrawerProps = {
  open: boolean;
  onClose: () => void;
  items: NavigationDrawerItem[];
  activeId?: string;
  onNavigate: (id: string) => void;
  title?: string;
  side?: NavigationDrawerSide;
  width?: number;
  dragProgress?: number | null;
  reducedMotion?: boolean;
  backgroundRef?: RefObject<HTMLElement | null>;
};

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusableWithin(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(element => !element.hidden && element.getAttribute("aria-hidden") !== "true");
}

/** Controlled, copy-first modal navigation drawer. Routing and item data stay app-owned. */
export function NavigationDrawer({
  open,
  onClose,
  items,
  activeId,
  onNavigate,
  title = "Navigation",
  side = "left",
  width = 320,
  dragProgress = null,
  reducedMotion = false,
  backgroundRef,
}: NavigationDrawerProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const dragging = dragProgress !== null && !open;
  const reveal = open ? 1 : Math.max(0, Math.min(1, dragProgress ?? 0));
  const visible = open || dragging;

  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    const previousOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";

    const background = backgroundRef?.current ?? null;
    const previousAriaHidden = background ? background.getAttribute("aria-hidden") : null;
    const previousInert = background?.inert ?? false;
    if (background) {
      background.inert = true;
      background.setAttribute("aria-hidden", "true");
    }

    const frame = requestAnimationFrame(() => focusableWithin(panelRef.current)[0]?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = focusableWithin(panelRef.current);
      if (!focusable.length) { event.preventDefault(); panelRef.current?.focus(); return; }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      document.body.style.overscrollBehavior = previousOverscroll;
      if (background) {
        background.inert = previousInert ?? false;
        if (previousAriaHidden === null) background.removeAttribute("aria-hidden");
        else background.setAttribute("aria-hidden", previousAriaHidden);
      }
      requestAnimationFrame(() => openerRef.current?.isConnected && openerRef.current.focus());
    };
  }, [backgroundRef, onClose, open]);

  if (!visible) return null;
  const signed = side === "left" ? -1 : 1;
  const translate = signed * (1 - reveal) * 100;

  return (
    <div data-navigation-drawer-root className="fixed inset-0 z-[110] isolate" aria-hidden={dragging ? "true" : undefined}>
      <button
        type="button"
        tabIndex={open ? 0 : -1}
        aria-label="Close navigation"
        onClick={onClose}
        className="absolute inset-0 bg-black/45 backdrop-blur-[1px]"
        style={{ opacity: reveal, transition: dragging || reducedMotion ? "none" : "opacity 180ms ease", touchAction: "manipulation" }}
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal={open ? "true" : undefined}
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`absolute inset-y-0 flex max-w-[calc(100vw-3rem)] flex-col border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-[0_0_45px_rgba(0,0,0,.28)] ${side === "left" ? "left-0 border-r" : "right-0 border-l"}`}
        style={{ width: Math.max(240, Math.min(480, width)), transform: `translate3d(${translate}%,0,0)`, transition: dragging || reducedMotion ? "none" : "transform 180ms cubic-bezier(.2,.8,.2,1)", overscrollBehavior: "contain" }}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))]">
          <h2 id={titleId} className="text-[17px] font-extrabold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close navigation" className="grid size-11 place-items-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-[18px] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">✕</button>
        </header>
        <nav aria-label={title} className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3" style={{ WebkitOverflowScrolling: "touch", overscrollBehavior: "contain" }}>
          {items.map(item => (
            <button
              key={item.id}
              type="button"
              disabled={item.disabled}
              aria-current={item.id === activeId ? "page" : undefined}
              onClick={() => { onNavigate(item.id); onClose(); }}
              className={`min-h-11 w-full rounded-[12px] px-3 py-2.5 text-left focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-45 ${item.id === activeId ? "bg-[var(--accent-soft)] font-extrabold text-[var(--text)]" : "text-[var(--dim)] hover:bg-[var(--bg)] hover:text-[var(--text)]"}`}
              style={{ touchAction: "manipulation" }}
            >
              <span className="block text-[14px] leading-snug">{item.label}</span>
              {item.description && <span className="mt-0.5 block text-[11.5px] font-normal leading-snug text-[var(--dim-2)]">{item.description}</span>}
            </button>
          ))}
        </nav>
        <footer className="shrink-0 border-t border-[var(--border)] px-4 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pt-3 text-[11.5px] text-[var(--dim-2)]">Button and keyboard access always remain available.</footer>
      </aside>
    </div>
  );
}
