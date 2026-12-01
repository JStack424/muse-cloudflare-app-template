import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ModalShell } from "./modal-shell";

export type FullscreenMediaItem = {
  src: string;
  alt: string;
  title?: string;
  caption?: string;
  metadata?: ReactNode;
};

type FullscreenMediaViewerProps = {
  items: readonly FullscreenMediaItem[];
  index: number;
  onIndexChange?: (index: number) => void;
  onClose: () => void;
  navigation?: boolean;
  wrap?: boolean;
  label?: string;
};

export function mediaViewerIndex(index: number, delta: number, count: number, wrap = true): number {
  if (count <= 0) return 0;
  if (wrap) return ((index + delta) % count + count) % count;
  return Math.max(0, Math.min(count - 1, index + delta));
}

function isInteractive(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest("button, a, input, select, textarea, [contenteditable='true']");
}

export function FullscreenMediaViewer({
  items,
  index,
  onIndexChange,
  onClose,
  navigation = true,
  wrap = true,
  label = "Media viewer",
}: FullscreenMediaViewerProps) {
  const safeIndex = Math.max(0, Math.min(items.length - 1, index));
  const item = items[safeIndex];
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const pointer = useRef<{ id: number; x: number; y: number; target: EventTarget | null } | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const canNavigate = navigation && items.length > 1 && !!onIndexChange;

  useEffect(() => setLoadState("loading"), [item?.src]);

  const move = (delta: number) => {
    if (!canNavigate) return;
    const next = mediaViewerIndex(safeIndex, delta, items.length, wrap);
    if (next !== safeIndex) onIndexChange(next);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!canNavigate || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "ArrowLeft") { event.preventDefault(); move(-1); }
      if (event.key === "ArrowRight") { event.preventDefault(); move(1); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  if (!item) return null;

  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!canNavigate || isInteractive(event.target) || (event.pointerType === "mouse" && event.button !== 0)) return;
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, target: event.target };
  };
  const pointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = pointer.current;
    pointer.current = null;
    if (!start || start.id !== event.pointerId || isInteractive(start.target)) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.25) move(dx < 0 ? 1 : -1);
  };

  return (
    <ModalShell
      z={200}
      maxWidth={1600}
      labelledBy={titleId}
      initialFocusRef={closeRef}
      onClose={onClose}
      backdropPadding="0"
    >
      <div
        data-fullscreen-media-viewer
        className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#090b10] text-white"
        onPointerDown={pointerDown}
        onPointerUp={pointerEnd}
        onPointerCancel={() => { pointer.current = null; }}
        onLostPointerCapture={() => { pointer.current = null; }}
        style={{ touchAction: "pan-y pinch-zoom" }}
      >
        <header className="absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 bg-gradient-to-b from-black/75 to-transparent px-[max(1rem,env(safe-area-inset-left,0px))] pt-[max(1rem,env(safe-area-inset-top,0px))] pb-10">
          <div className="min-w-0 pt-2">
            <h2 id={titleId} className="truncate text-[16px] font-extrabold">{item.title || label}</h2>
            {items.length > 1 && <p className="mt-0.5 text-[12px] font-semibold text-white/75" aria-live="polite">{safeIndex + 1} of {items.length}</p>}
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close media viewer" className="grid size-11 shrink-0 place-items-center rounded-full border border-white/25 bg-black/45 text-[22px] font-bold text-white backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">×</button>
        </header>

        <div className="relative flex min-h-0 flex-1 items-center justify-center px-[max(0.5rem,env(safe-area-inset-left,0px))] pt-[max(4.75rem,env(safe-area-inset-top,0px))] pb-2">
          <div data-media-stage className="relative flex h-full w-full items-center justify-center overflow-hidden">
            {loadState === "loading" && <div role="status" aria-live="polite" className="absolute inset-0 grid place-items-center text-sm font-bold text-white/75">Loading image…</div>}
            {loadState === "error" ? (
              <div role="alert" className="mx-6 max-w-sm rounded-[16px] border border-white/20 bg-white/10 p-5 text-center">
                <div aria-hidden="true" className="text-3xl">◫</div>
                <p className="mt-2 font-extrabold">Image unavailable</p>
                <p className="mt-1 text-sm text-white/70">The rest of this item is still available below.</p>
              </div>
            ) : (
              <img
                key={item.src}
                src={item.src}
                alt={item.alt}
                draggable={false}
                onLoad={() => setLoadState("ready")}
                onError={() => setLoadState("error")}
                className={`max-h-full max-w-full select-none object-contain transition-opacity duration-150 motion-reduce:transition-none ${loadState === "ready" ? "opacity-100" : "opacity-0"}`}
              />
            )}
          </div>

          {canNavigate && <>
            <button type="button" onClick={() => move(-1)} disabled={!wrap && safeIndex === 0} aria-label="Previous image" className="absolute left-[max(0.75rem,env(safe-area-inset-left,0px))] top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/55 text-2xl text-white backdrop-blur-sm disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">‹</button>
            <button type="button" onClick={() => move(1)} disabled={!wrap && safeIndex === items.length - 1} aria-label="Next image" className="absolute right-[max(0.75rem,env(safe-area-inset-right,0px))] top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/55 text-2xl text-white backdrop-blur-sm disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">›</button>
          </>}
        </div>

        {(item.caption || item.metadata) && (
          <footer className="max-h-[34dvh] shrink-0 overflow-y-auto overscroll-contain border-t border-white/15 bg-black/70 px-[max(1rem,env(safe-area-inset-left,0px))] pt-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] backdrop-blur-sm">
            <div className="mx-auto max-w-3xl">
              {item.caption && <p className="text-[14px] leading-relaxed text-white">{item.caption}</p>}
              {item.metadata && <div className="mt-2 text-[12.5px] leading-relaxed text-white/70">{item.metadata}</div>}
            </div>
          </footer>
        )}
      </div>
    </ModalShell>
  );
}
