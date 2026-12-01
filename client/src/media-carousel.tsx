import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

export type MediaCarouselItem = {
  id: string;
  src: string;
  alt: string;
  caption?: ReactNode;
  metadata?: ReactNode;
};

export type MediaCarouselFit = "contain" | "cover";

export type MediaCarouselProps = {
  items: readonly MediaCarouselItem[];
  activeId: string | null;
  onActiveIdChange: (id: string) => void;
  label?: string;
  aspectRatio?: string;
  fit?: MediaCarouselFit;
  controls?: boolean;
  indicator?: boolean;
  autoplayMs?: number | null;
  loop?: boolean;
  reducedMotion?: boolean;
  className?: string;
};

export function carouselPage(index: number, delta: number, count: number, loop = true): number {
  if (count <= 0) return 0;
  if (loop) return ((index + delta) % count + count) % count;
  return Math.max(0, Math.min(count - 1, index + delta));
}

export function boundedCarouselPreloads(index: number, count: number, loop = true): number[] {
  if (count <= 1 || index < 0 || index >= count) return [];
  return [...new Set([
    carouselPage(index, -1, count, loop),
    carouselPage(index, 1, count, loop),
  ])].filter(candidate => candidate !== index);
}

function interactiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest("button, a, input, select, textarea, [contenteditable='true']");
}

export function MediaCarousel({
  items,
  activeId,
  onActiveIdChange,
  label = "Media carousel",
  aspectRatio = "16 / 9",
  fit = "cover",
  controls = true,
  indicator = true,
  autoplayMs = null,
  loop = true,
  reducedMotion,
  className = "",
}: MediaCarouselProps) {
  const resolvedIndex = Math.max(0, items.findIndex(item => item.id === activeId));
  const item = items[resolvedIndex];
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [retryKey, setRetryKey] = useState(0);
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.visibilityState === "hidden");
  const [motionReduced, setMotionReduced] = useState(() => reducedMotion ?? (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches));
  const [timerEpoch, setTimerEpoch] = useState(0);
  const pointer = useRef<{ id: number; x: number; y: number; target: EventTarget | null } | null>(null);
  const suppressClick = useRef(false);
  const canPage = items.length > 1;

  useEffect(() => {
    if (items.length && !items.some(candidate => candidate.id === activeId)) onActiveIdChange(items[0]!.id);
  }, [activeId, items, onActiveIdChange]);
  useEffect(() => { setLoadState("loading"); setRetryKey(0); }, [item?.src]);
  useEffect(() => {
    if (reducedMotion !== undefined) { setMotionReduced(reducedMotion); return; }
    if (typeof matchMedia !== "function") return;
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setMotionReduced(media.matches);
    update(); media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, [reducedMotion]);
  useEffect(() => {
    const update = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  const preloadIndexes = useMemo(() => boundedCarouselPreloads(resolvedIndex, items.length, loop), [items.length, loop, resolvedIndex]);
  useEffect(() => {
    if (typeof Image === "undefined") return;
    const preloads = preloadIndexes.map(index => { const image = new Image(); image.src = items[index]!.src; return image; });
    return () => { for (const image of preloads) image.src = ""; };
  }, [items, preloadIndexes]);

  const move = (delta: number, manual = true) => {
    if (!canPage) return;
    const next = carouselPage(resolvedIndex, delta, items.length, loop);
    if (next === resolvedIndex) return;
    if (manual) setTimerEpoch(value => value + 1);
    onActiveIdChange(items[next]!.id);
  };
  const goTo = (index: number) => {
    if (!items[index] || index === resolvedIndex) return;
    setTimerEpoch(value => value + 1);
    onActiveIdChange(items[index]!.id);
  };

  useEffect(() => {
    if (!autoplayMs || autoplayMs < 1000 || !canPage || motionReduced || focused || hovered || interacting || hidden) return;
    const timer = window.setTimeout(() => move(1, false), autoplayMs);
    return () => window.clearTimeout(timer);
  }, [activeId, autoplayMs, canPage, focused, hidden, hovered, interacting, items.length, loop, motionReduced, timerEpoch]);

  if (!item) return <div data-media-carousel-empty role="status" className={`grid min-h-36 place-items-center rounded-[16px] border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 text-sm text-[var(--dim)] ${className}`}>No media yet.</div>;

  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!canPage || interactiveTarget(event.target) || (event.pointerType === "mouse" && event.button !== 0)) return;
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, target: event.target };
    setInteracting(true);
  };
  const pointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = pointer.current;
    pointer.current = null; setInteracting(false);
    if (!start || start.id !== event.pointerId || interactiveTarget(start.target)) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) >= 52 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      suppressClick.current = true;
      move(dx < 0 ? 1 : -1);
    }
  };
  const cancelPointer = () => { pointer.current = null; setInteracting(false); };

  return (
    <section
      data-media-carousel
      role="region"
      aria-roledescription="carousel"
      aria-label={label}
      tabIndex={0}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}
      onPointerEnter={event => { if (event.pointerType === "mouse") setHovered(true); }}
      onPointerLeave={event => { if (event.pointerType === "mouse") setHovered(false); cancelPointer(); }}
      onPointerDown={pointerDown}
      onPointerUp={pointerEnd}
      onPointerCancel={cancelPointer}
      onLostPointerCapture={cancelPointer}
      onClickCapture={event => { if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; } }}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || interactiveTarget(event.target) && event.target !== event.currentTarget) return;
        if (event.key === "ArrowLeft") { event.preventDefault(); move(-1); }
        if (event.key === "ArrowRight") { event.preventDefault(); move(1); }
        if (event.key === "Home") { event.preventDefault(); goTo(0); }
        if (event.key === "End") { event.preventDefault(); goTo(items.length - 1); }
      }}
      className={`relative overflow-hidden rounded-[18px] border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-card)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${className}`}
      style={{ touchAction: "pan-y", paddingLeft: "env(safe-area-inset-left, 0px)", paddingRight: "env(safe-area-inset-right, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
    >
      <div className="relative w-full overflow-hidden bg-black/90" style={{ aspectRatio }}>
        {loadState === "loading" && <div role="status" aria-live="polite" className="absolute inset-0 grid place-items-center text-sm font-bold text-white/75">Loading image…</div>}
        {loadState === "error" ? (
          <div role="alert" className="absolute inset-0 grid place-items-center p-5 text-center text-white">
            <div><div aria-hidden="true" className="text-3xl">◫</div><p className="mt-2 font-extrabold">Image unavailable</p><button type="button" onClick={() => { setLoadState("loading"); setRetryKey(key => key + 1); }} className="mt-3 min-h-11 rounded-full border border-white/30 bg-white/10 px-4 font-bold focus-visible:ring-2 focus-visible:ring-white">Retry</button></div>
          </div>
        ) : (
          <img key={`${item.src}:${retryKey}`} src={item.src} alt={item.alt} draggable={false} onLoad={() => setLoadState("ready")} onError={() => setLoadState("error")} className={`h-full w-full select-none ${fit === "contain" ? "object-contain" : "object-cover"} ${motionReduced ? "" : "transition-opacity duration-200"} ${loadState === "ready" ? "opacity-100" : "opacity-0"}`} />
        )}
        {controls && canPage && <>
          <button type="button" onClick={() => move(-1)} disabled={!loop && resolvedIndex === 0} aria-label="Previous slide" className="absolute left-[max(.75rem,env(safe-area-inset-left,0px))] top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full border border-white/25 bg-black/55 text-2xl text-white disabled:opacity-30 focus-visible:ring-2 focus-visible:ring-white">‹</button>
          <button type="button" onClick={() => move(1)} disabled={!loop && resolvedIndex === items.length - 1} aria-label="Next slide" className="absolute right-[max(.75rem,env(safe-area-inset-right,0px))] top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full border border-white/25 bg-black/55 text-2xl text-white disabled:opacity-30 focus-visible:ring-2 focus-visible:ring-white">›</button>
        </>}
      </div>
      {(indicator || item.caption || item.metadata) && <div className="px-4 py-3">
        {indicator && <p role="status" aria-live="polite" className="text-[11px] font-extrabold uppercase tracking-[.1em] text-[var(--dim-2)]">Item {resolvedIndex + 1} of {items.length}</p>}
        {item.caption && <div className="mt-1 text-[14px] leading-relaxed">{item.caption}</div>}
        {item.metadata && <div className="mt-1 text-[12px] text-[var(--dim)]">{item.metadata}</div>}
      </div>}
    </section>
  );
}
