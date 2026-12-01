import { useEffect, useRef, useState, type RefObject } from "react";

export type NavigationDrawerSide = "left" | "right";
export type DrawerSwipeIntent = "pending" | "dragging" | "cancelled";

export const DRAWER_BROWSER_RESERVED_PX = 24;
export const DRAWER_ACTIVATION_PX = 72;
export const DRAWER_INTENT_PX = 10;
export const DRAWER_DISTANCE_THRESHOLD = 0.34;
export const DRAWER_FAST_VELOCITY = 0.45;
export const DRAWER_FAST_PROGRESS = 0.14;

const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, summary, [role="button"], [contenteditable="true"], [data-drawer-swipe-ignore]';

export function isInteractiveDrawerSwipeTarget(target: EventTarget | null): boolean {
  return typeof Element !== "undefined" && target instanceof Element && !!target.closest(INTERACTIVE_SELECTOR);
}

export function canStartDrawerSwipe({
  clientX,
  viewportWidth,
  side,
  pointerType,
  overlayOpen,
}: {
  clientX: number;
  viewportWidth: number;
  side: NavigationDrawerSide;
  pointerType: string;
  overlayOpen: boolean;
}): boolean {
  if ((pointerType !== "touch" && pointerType !== "pen") || overlayOpen || viewportWidth <= 0) return false;
  if (side === "left") return clientX >= DRAWER_BROWSER_RESERVED_PX && clientX <= DRAWER_ACTIVATION_PX;
  return clientX <= viewportWidth - DRAWER_BROWSER_RESERVED_PX && clientX >= viewportWidth - DRAWER_ACTIVATION_PX;
}

export function classifyDrawerSwipe(dxTowardOpen: number, dy: number): DrawerSwipeIntent {
  if (Math.max(Math.abs(dxTowardOpen), Math.abs(dy)) < DRAWER_INTENT_PX) return "pending";
  if (dxTowardOpen <= 0 || Math.abs(dy) >= Math.abs(dxTowardOpen)) return "cancelled";
  return "dragging";
}

/** Slight resistance after the drawer is fully revealed; output remains bounded for rendering. */
export function drawerSwipeProgress(distance: number, drawerWidth: number): number {
  const ratio = Math.max(0, distance) / Math.max(1, drawerWidth);
  if (ratio <= 1) return ratio;
  return Math.min(1.04, 1 + (ratio - 1) * 0.08);
}

export function shouldSettleDrawerOpen(progress: number, velocityPxPerMs: number): boolean {
  return progress >= DRAWER_DISTANCE_THRESHOLD || (progress >= DRAWER_FAST_PROGRESS && velocityPxPerMs >= DRAWER_FAST_VELOCITY);
}

type ActiveGesture = {
  pointerId: number;
  startX: number;
  startY: number;
  startedAt: number;
  intent: DrawerSwipeIntent;
  distance: number;
};

export type UseNavigationDrawerSwipeOptions = {
  rootRef: RefObject<HTMLElement | null>;
  side?: NavigationDrawerSide;
  drawerWidth?: number;
  disabled?: boolean;
  open?: boolean;
  onOpen: () => void;
};

/**
 * Optional edge-swipe adapter. Keep a visible button as the primary path.
 * The outer 24px stay browser-owned for iOS history navigation.
 */
export function useNavigationDrawerSwipe({
  rootRef,
  side = "left",
  drawerWidth = 320,
  disabled = false,
  open = false,
  onOpen,
}: UseNavigationDrawerSwipeOptions): number | null {
  const [progress, setProgress] = useState<number | null>(null);
  const gestureRef = useRef<ActiveGesture | null>(null);
  const latestRef = useRef({ disabled, open, side, drawerWidth, onOpen });
  latestRef.current = { disabled, open, side, drawerWidth, onOpen };

  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof window === "undefined") return;

    const reset = () => {
      gestureRef.current = null;
      setProgress(null);
    };
    const finish = (allowOpen: boolean) => {
      const gesture = gestureRef.current;
      if (!gesture) return;
      const elapsed = Math.max(1, performance.now() - gesture.startedAt);
      const normalized = drawerSwipeProgress(gesture.distance, latestRef.current.drawerWidth);
      const velocity = gesture.distance / elapsed;
      const shouldOpen = allowOpen && gesture.intent === "dragging" && shouldSettleDrawerOpen(normalized, velocity);
      gestureRef.current = null;
      if (shouldOpen) latestRef.current.onOpen();
      requestAnimationFrame(() => setProgress(null));
    };
    const onPointerDown = (event: PointerEvent) => {
      const options = latestRef.current;
      if (options.disabled || options.open || isInteractiveDrawerSwipeTarget(event.target)) return;
      if (!canStartDrawerSwipe({
        clientX: event.clientX,
        viewportWidth: window.innerWidth,
        side: options.side,
        pointerType: event.pointerType,
        overlayOpen: !!document.querySelector('[aria-modal="true"]'),
      })) return;
      gestureRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startedAt: performance.now(), intent: "pending", distance: 0 };
      root.setPointerCapture?.(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      const gesture = gestureRef.current;
      const options = latestRef.current;
      if (!gesture || gesture.pointerId !== event.pointerId || options.disabled) return;
      const rawDx = event.clientX - gesture.startX;
      const towardOpen = options.side === "left" ? rawDx : -rawDx;
      const dy = event.clientY - gesture.startY;
      if (gesture.intent === "pending") gesture.intent = classifyDrawerSwipe(towardOpen, dy);
      if (gesture.intent === "cancelled") { reset(); return; }
      if (gesture.intent !== "dragging") return;
      event.preventDefault();
      gesture.distance = Math.max(0, towardOpen);
      setProgress(drawerSwipeProgress(gesture.distance, options.drawerWidth));
    };
    const onPointerUp = (event: PointerEvent) => {
      if (gestureRef.current?.pointerId === event.pointerId) finish(true);
    };
    const onPointerCancel = (event: PointerEvent) => {
      if (gestureRef.current?.pointerId === event.pointerId) finish(false);
    };
    root.addEventListener("pointerdown", onPointerDown);
    root.addEventListener("pointermove", onPointerMove, { passive: false });
    root.addEventListener("pointerup", onPointerUp);
    root.addEventListener("pointercancel", onPointerCancel);
    root.addEventListener("lostpointercapture", onPointerCancel);
    window.addEventListener("resize", reset);
    return () => {
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerup", onPointerUp);
      root.removeEventListener("pointercancel", onPointerCancel);
      root.removeEventListener("lostpointercapture", onPointerCancel);
      window.removeEventListener("resize", reset);
      reset();
    };
  }, [rootRef, disabled]);

  useEffect(() => { if (disabled || open) { gestureRef.current = null; setProgress(null); } }, [disabled, open]);
  return progress;
}
