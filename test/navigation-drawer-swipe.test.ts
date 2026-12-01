import { describe, expect, test } from "bun:test";
import {
  DRAWER_BROWSER_RESERVED_PX,
  canStartDrawerSwipe,
  classifyDrawerSwipe,
  drawerSwipeProgress,
  shouldSettleDrawerOpen,
} from "../client/src/navigation-drawer-swipe";

describe("navigation drawer swipe", () => {
  test("preserves both browser-owned physical edges", () => {
    expect(canStartDrawerSwipe({ clientX: DRAWER_BROWSER_RESERVED_PX - 1, viewportWidth: 390, side: "left", pointerType: "touch", overlayOpen: false })).toBe(false);
    expect(canStartDrawerSwipe({ clientX: 30, viewportWidth: 390, side: "left", pointerType: "touch", overlayOpen: false })).toBe(true);
    expect(canStartDrawerSwipe({ clientX: 389, viewportWidth: 390, side: "right", pointerType: "touch", overlayOpen: false })).toBe(false);
    expect(canStartDrawerSwipe({ clientX: 350, viewportWidth: 390, side: "right", pointerType: "pen", overlayOpen: false })).toBe(true);
  });

  test("rejects mouse, overlays, wrong direction, and vertical intent", () => {
    expect(canStartDrawerSwipe({ clientX: 40, viewportWidth: 390, side: "left", pointerType: "mouse", overlayOpen: false })).toBe(false);
    expect(canStartDrawerSwipe({ clientX: 40, viewportWidth: 390, side: "left", pointerType: "touch", overlayOpen: true })).toBe(false);
    expect(classifyDrawerSwipe(6, 4)).toBe("pending");
    expect(classifyDrawerSwipe(-20, 1)).toBe("cancelled");
    expect(classifyDrawerSwipe(15, 20)).toBe("cancelled");
    expect(classifyDrawerSwipe(20, 4)).toBe("dragging");
  });

  test("bounds progress with resistance and settles by distance or velocity", () => {
    expect(drawerSwipeProgress(-50, 300)).toBe(0);
    expect(drawerSwipeProgress(150, 300)).toBe(0.5);
    expect(drawerSwipeProgress(600, 300)).toBeCloseTo(1.04);
    expect(shouldSettleDrawerOpen(0.34, 0.1)).toBe(true);
    expect(shouldSettleDrawerOpen(0.15, 0.5)).toBe(true);
    expect(shouldSettleDrawerOpen(0.15, 0.2)).toBe(false);
  });
});
