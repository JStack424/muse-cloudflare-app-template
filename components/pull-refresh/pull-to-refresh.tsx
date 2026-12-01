import { useEffect, useRef, useState } from "react";

// ---- pull-to-refresh angles / distances ----
const THRESHOLD = 70; // px of resisted pull needed to trigger a refresh
const MAX_PULL = 120; // hard cap on resisted pull distance
const RESISTANCE = 0.5; // raw drag px * this = visual pull (feels physical)

type Props = {
  // Re-attach listeners when the active key changes (template uses one scroller, kept for parity)
  activeKey?: string;
  getScroller: () => HTMLElement | null;
  disabled?: boolean;
};

type Gesture = {
  active: boolean;
  startY: number;
  startX: number;
  cancelled: boolean;
};

export function PullToRefreshOverlay({ activeKey = "main", getScroller, disabled }: Props) {
  const [pull, setPull] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const gestureRef = useRef<Gesture | null>(null);
  const pullRef = useRef(0);
  const refreshingRef = useRef(false);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const getScrollerRef = useRef(getScroller);
  getScrollerRef.current = getScroller;

  useEffect(() => {
    const el = getScrollerRef.current();
    if (!el) return;
    if (typeof window === "undefined" || !("ontouchstart" in window)) return; // desktop no-op

    const onTouchStart = (e: TouchEvent) => {
      if (disabledRef.current || refreshingRef.current) return;
      if (el.scrollTop > 0.5) return; // only when scrolled exactly to top
      const t = e.target;
      if (!(t instanceof Node) || !el.contains(t)) return; // touches must begin inside THIS scroller (modals are outside)
      const touch = e.touches[0];
      if (!touch) return;
      gestureRef.current = { active: true, startY: touch.clientY, startX: touch.clientX, cancelled: false };
      pullRef.current = 0;
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = gestureRef.current;
      if (!g || !g.active || g.cancelled) return;
      const touch = e.touches[0];
      if (!touch) return;
      const dy = touch.clientY - g.startY;
      const dx = touch.clientX - g.startX;

      // Sideways intent (for example swiping the filter pill row) kills the gesture.
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 12) {
        g.cancelled = true;
        pullRef.current = 0;
        setPull(0);
        setDragging(false);
        return;
      }
      // The gesture turned into a real vertical scroll — let the scroller have it.
      if (el.scrollTop > 0.5) {
        g.cancelled = true;
        pullRef.current = 0;
        setPull(0);
        setDragging(false);
        return;
      }
      if (dy > 4) {
        const p = Math.min(MAX_PULL, dy * RESISTANCE);
        pullRef.current = p;
        // Only re-render when the integer pixel changes enough to matter.
        setPull(prev => (Math.abs(prev - p) >= 1 ? p : prev));
        setDragging(true);
      } else if (pullRef.current !== 0) {
        pullRef.current = 0;
        setPull(0);
      }
    };

    const finish = (allowRefresh: boolean) => {
      const g = gestureRef.current;
      if (!g || !g.active) return;
      g.active = false;
      const p = pullRef.current;
      pullRef.current = 0;
      setDragging(false);
      if (allowRefresh && p >= THRESHOLD && !refreshingRef.current && !disabledRef.current) {
        refreshingRef.current = true;
        setRefreshing(true);
        setPull(46); // indicator rest position while spinning (maps to visible translate below)
        // Hard refresh: pull-to-refresh reloads the whole page (fresh HTML/JS/CSS +
        // fresh data), not just a background data refetch. Session key persists in
        // localStorage and the active tab survives via the URL hash, so the reload
        // lands back where the user was.
        setTimeout(() => {
          window.location.reload();
        }, 350);
      } else {
        setPull(0);
      }
    };

    const onTouchEnd = () => finish(true);
    const onTouchCancel = () => finish(false);

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
      gestureRef.current = null;
      pullRef.current = 0;
    };
  }, [activeKey]);

  const translateY = refreshing ? 12 : Math.min(pull * 0.9 - 64, 42);
  const opacity = refreshing ? 1 : Math.min(1, pull / 42);
  const ready = pull >= THRESHOLD;

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 z-40 flex justify-center"
      style={{
        transform: `translateY(${translateY}px)`,
        opacity,
        transition: dragging ? "none" : "transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 220ms ease",
      }}
    >
      <div className="flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-[12px] font-semibold text-[var(--text)] shadow-[var(--shadow-card)]">
        {refreshing ? (
          <>
            <span className="inline-block animate-spin text-[var(--accent)]">↻</span>
            <span className="text-[var(--dim)]">Refreshing…</span>
          </>
        ) : ready ? (
          <>
            <span className="inline-block text-[var(--accent)]" style={{ transform: "rotate(180deg)", transition: "transform 150ms ease" }}>↓</span>
            <span className="text-[var(--accent)]">Release to refresh</span>
          </>
        ) : (
          <>
            <span
              className="inline-block text-[var(--dim)]"
              style={{ transform: `rotate(${Math.min(1, pull / THRESHOLD) * 180}deg)`, transition: "transform 120ms ease" }}
            >
              ↓
            </span>
            <span className="text-[var(--dim)]">Pull to refresh</span>
          </>
        )}
      </div>
    </div>
  );
}
