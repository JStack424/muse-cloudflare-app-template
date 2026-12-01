import { useEffect, useRef, useState } from "react";

export const PULL_TO_REFRESH_THRESHOLD = 70;
export const PULL_TO_REFRESH_MAX = 120;
export const PULL_TO_REFRESH_RESISTANCE = 0.5;
export const PULL_TO_REFRESH_INTENT_SLOP = 12;

export type PullToRefreshPhase = "idle" | "pulling" | "ready" | "refreshing" | "success" | "error";

export function resistedPull(rawDistance: number): number {
  return Math.min(PULL_TO_REFRESH_MAX, Math.max(0, rawDistance) * PULL_TO_REFRESH_RESISTANCE);
}

export function isHorizontalIntent(dx: number, dy: number): boolean {
  return Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > PULL_TO_REFRESH_INTENT_SLOP;
}

export function shouldRefresh(pull: number, disabled = false, refreshing = false): boolean {
  return !disabled && !refreshing && pull >= PULL_TO_REFRESH_THRESHOLD;
}

type Props = {
  /** Re-attaches to the current scrolling surface when navigation changes. */
  activeKey?: string;
  getScroller: () => HTMLElement | null;
  /** App-owned refresh work. Omit for the template's guarded full-page reload. */
  onRefresh?: () => void | Promise<void>;
  disabled?: boolean;
  settleMs?: number;
  labels?: Partial<Record<Exclude<PullToRefreshPhase, "idle">, string>>;
};

type Gesture = { active: boolean; startY: number; startX: number; cancelled: boolean };

const DEFAULT_LABELS: Record<Exclude<PullToRefreshPhase, "idle">, string> = {
  pulling: "Pull to refresh",
  ready: "Release to refresh",
  refreshing: "Refreshing…",
  success: "Updated",
  error: "Refresh failed. Try again.",
};

export function PullToRefreshOverlay({ activeKey = "main", getScroller, onRefresh, disabled = false, settleMs = 900, labels }: Props) {
  const [pull, setPull] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [phase, setPhase] = useState<PullToRefreshPhase>("idle");
  const [reducedMotion, setReducedMotion] = useState(false);
  const gestureRef = useRef<Gesture | null>(null);
  const pullRef = useRef(0);
  const refreshingRef = useRef(false);
  const disabledRef = useRef(disabled);
  const getScrollerRef = useRef(getScroller);
  const onRefreshRef = useRef(onRefresh);
  const settleTimerRef = useRef<number | null>(null);
  disabledRef.current = disabled;
  getScrollerRef.current = getScroller;
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    const el = getScrollerRef.current();
    if (!el || typeof window === "undefined" || !("ontouchstart" in window)) return;
    let disposed = false;

    const resetGesture = () => {
      gestureRef.current = null;
      pullRef.current = 0;
      setDragging(false);
    };
    const settle = (next: "success" | "error") => {
      if (disposed) return;
      setPhase(next);
      setPull(46);
      settleTimerRef.current = window.setTimeout(() => {
        if (disposed) return;
        setPull(0);
        setPhase("idle");
      }, Math.max(0, settleMs));
    };
    const runRefresh = async () => {
      refreshingRef.current = true;
      setPhase("refreshing");
      setPull(46);
      try {
        if (onRefreshRef.current) await onRefreshRef.current();
        else await new Promise<void>(resolve => window.setTimeout(() => { window.location.reload(); resolve(); }, 350));
        settle("success");
      } catch {
        settle("error");
      } finally {
        refreshingRef.current = false;
      }
    };
    const cancel = () => {
      resetGesture();
      setPull(0);
      if (!refreshingRef.current) setPhase("idle");
    };
    const onTouchStart = (event: TouchEvent) => {
      if (disabledRef.current || refreshingRef.current || el.scrollTop > 0.5) return;
      const target = event.target;
      const touch = event.touches[0];
      if (!touch || !(target instanceof Node) || !el.contains(target)) return;
      gestureRef.current = { active: true, startY: touch.clientY, startX: touch.clientX, cancelled: false };
      pullRef.current = 0;
    };
    const onTouchMove = (event: TouchEvent) => {
      const gesture = gestureRef.current;
      const touch = event.touches[0];
      if (!gesture?.active || gesture.cancelled || !touch) return;
      const dy = touch.clientY - gesture.startY;
      const dx = touch.clientX - gesture.startX;
      if (isHorizontalIntent(dx, dy) || el.scrollTop > 0.5) {
        gesture.cancelled = true;
        cancel();
        return;
      }
      const nextPull = resistedPull(dy > 4 ? dy : 0);
      pullRef.current = nextPull;
      setPull(previous => Math.abs(previous - nextPull) >= 1 ? nextPull : previous);
      setDragging(nextPull > 0);
      setPhase(nextPull >= PULL_TO_REFRESH_THRESHOLD ? "ready" : nextPull > 0 ? "pulling" : "idle");
    };
    const finish = (allowRefresh: boolean) => {
      const gesture = gestureRef.current;
      if (!gesture?.active) return;
      gesture.active = false;
      const committed = allowRefresh && !gesture.cancelled && shouldRefresh(pullRef.current, disabledRef.current, refreshingRef.current);
      resetGesture();
      if (committed) void runRefresh();
      else { setPull(0); setPhase("idle"); }
    };
    const onTouchEnd = () => finish(true);
    const onTouchCancel = () => finish(false);

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      disposed = true;
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
      resetGesture();
    };
  }, [activeKey, settleMs]);

  const copy = { ...DEFAULT_LABELS, ...labels };
  const visible = phase !== "idle";
  const translateY = phase === "refreshing" || phase === "success" || phase === "error" ? 12 : Math.min(pull * 0.9 - 64, 42);
  const opacity = visible ? (phase === "pulling" || phase === "ready" ? Math.min(1, pull / 42) : 1) : 0;
  const text = phase === "idle" ? "" : copy[phase];

  return (
    <>
      <div aria-live="polite" aria-atomic="true" className="sr-only">{text}</div>
      <div
        aria-hidden="true"
        data-pull-to-refresh={phase}
        className="pointer-events-none absolute inset-x-0 top-[env(safe-area-inset-top,0px)] z-40 flex justify-center"
        style={{ transform: `translateY(${translateY}px)`, opacity, transition: dragging || reducedMotion ? "none" : "transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 220ms ease" }}
      >
        <div className="flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-[12px] font-semibold text-[var(--text)] shadow-[var(--shadow-card)]">
          <span className={phase === "refreshing" && !reducedMotion ? "inline-block animate-spin text-[var(--accent)]" : "inline-block text-[var(--accent)]"}>
            {phase === "success" ? "✓" : phase === "error" ? "!" : phase === "refreshing" ? "↻" : "↓"}
          </span>
          <span className={phase === "error" ? "text-red-600 dark:text-red-300" : phase === "ready" || phase === "success" ? "text-[var(--accent)]" : "text-[var(--dim)]"}>{text}</span>
        </div>
      </div>
    </>
  );
}
