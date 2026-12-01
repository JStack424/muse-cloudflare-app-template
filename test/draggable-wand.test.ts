import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { clampDrawerDrag, closedDrawerTravel, draggedPastThreshold, FEEDBACK_DRAWER_NUB_WIDTH, shouldToggleDrawer } from "../client/src/draggable-wand";

const appSource = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const themeSource = readFileSync(new URL("../client/src/styles/components.css", import.meta.url), "utf8");

describe("feedback edge drawer", () => {
  test("clamps drawer positions between open and nub-only states", () => {
    expect(clampDrawerDrag(-30, 220)).toBe(0);
    expect(clampDrawerDrag(84, 220)).toBe(84);
    expect(clampDrawerDrag(999, 220)).toBe(220);
    expect(clampDrawerDrag(Number.NaN, Number.POSITIVE_INFINITY)).toBe(0);
  });

  test("toggles in both directions for a deliberate distance or directional flick", () => {
    expect(shouldToggleDrawer(70, 0.1, 218, true)).toBe(true);
    expect(shouldToggleDrawer(20, 0.6, 218, true)).toBe(true);
    expect(shouldToggleDrawer(20, 0.2, 218, true)).toBe(false);
    expect(shouldToggleDrawer(148, -0.1, 218, false)).toBe(true);
    expect(shouldToggleDrawer(198, -0.6, 218, false)).toBe(true);
    expect(shouldToggleDrawer(198, 0.6, 218, false)).toBe(false);
  });

  test("distinguishes tiny pointer jitter from a swipe", () => {
    expect(draggedPastThreshold(10, 10, 13, 13)).toBe(false);
    expect(draggedPastThreshold(10, 10, 17, 10)).toBe(true);
  });

  test("renders a closed-by-default safe-area edge rail with an accessible nub", () => {
    expect(appSource).toContain("const [feedbackDrawerOpen, setFeedbackDrawerOpen] = useState(false)");
    expect(appSource).toContain("data-feedback-drawer");
    expect(appSource).toContain('role="toolbar"');
    expect(appSource).toContain('aria-label="App controls"');
    expect(appSource).toContain('aria-label={feedbackDrawerOpen ? "Hide app controls" : "Show app controls"}');
    expect(FEEDBACK_DRAWER_NUB_WIDTH).toBe(22);
    expect(appSource).toContain('`translate3d(calc(100% - ${FEEDBACK_DRAWER_NUB_WIDTH}px), 0, 0)`');
    expect(appSource).toContain('right: "env(safe-area-inset-right, 0px)"');
    expect(appSource).not.toContain('right: "calc(env(safe-area-inset-right, 0px) + 4px)"');
    expect(appSource).toContain('bottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)"');
  });

  test("keeps a clipped 22px chevron edge with a 44px pointer target", () => {
    const drawerStart = appSource.indexOf('data-feedback-drawer');
    const drawerEnd = appSource.indexOf('<span className="sr-only">Swipe left', drawerStart);
    const drawer = appSource.slice(drawerStart, drawerEnd);
    const nub = drawer.indexOf('ref={feedbackDrawerNubRef}');
    const surface = drawer.indexOf('className="feedback-drawer-surface');
    const controls = drawer.indexOf('id="feedback-edge-drawer-controls"');

    expect(nub).toBeGreaterThan(-1);
    expect(surface).toBeGreaterThan(nub);
    expect(controls).toBeGreaterThan(surface);
    expect(108 - closedDrawerTravel(108)).toBe(22);
    expect(212 - closedDrawerTravel(212)).toBe(22);
    expect(drawer).toContain('className="feedback-edge-drawer fixed z-[90] max-w-[calc(100vw-8px)]"');
    expect(drawer).toContain('right: "env(safe-area-inset-right, 0px)"');
    expect(drawer).not.toContain('right: "calc(env(safe-area-inset-right, 0px) + 4px)"');
    expect(drawer).toContain('id="feedback-edge-drawer-controls" className="flex items-center gap-2 py-1 pl-1 pr-[4px]"');
    expect(drawer).toContain("overflow-hidden rounded-l-2xl border border-r-0");
    expect(drawer).toContain("p-0");
    expect(drawer).toContain('className="feedback-drawer-nub absolute inset-y-0 -left-[22px] z-10 grid w-11');
    expect(drawer).toContain("bg-transparent");
    expect(drawer).toContain("translate-x-[11px]");
    expect(drawer).toContain('className="w-[22px] shrink-0 self-stretch"');
    expect(themeSource).not.toContain(".feedback-drawer-nub::after");
    expect(drawer).toContain('data-feedback-shortcuts');
    expect(drawer).not.toContain('showOwnerFeedbackShortcuts');
    expect(drawer).toContain('aria-label="Modify the app"');
    expect(drawer).not.toContain('calc(100% - 32px)');
    expect(appSource).toContain("closedDrawerTravel(width)");
    expect(appSource).toContain("closedDrawerTravel(feedbackDrawerRef.current?.getBoundingClientRect().width ?? 0)");
    expect(appSource).not.toContain("width - 32");
  });

  test("supports swipe, Escape, snap-back, and reduced motion", () => {
    expect(appSource).toContain("onPointerMove={moveFeedbackDrawerSwipe}");
    expect(appSource).toContain("shouldToggleDrawer(position, gesture.velocityX, travel, gesture.startedOpen)");
    expect(appSource).toContain('event.key !== "Escape"');
    expect(appSource).toContain("closeFeedbackDrawer(true)");
    expect(appSource).toContain("const movingTowardOtherState = gesture.startedOpen ? dx > 0 : dx < 0");
    expect(appSource).toContain("setFeedbackDrawerOpen(!gesture.startedOpen)");
    expect(appSource).toContain("setFeedbackDrawerDrag(0)");
    expect(appSource).toContain('touchAction: "pan-y"');
    expect(themeSource).toContain('.feedback-edge-drawer[data-dragging="true"]');
    expect(themeSource).toContain("transition: none");
    expect(themeSource).toContain(".feedback-edge-drawer { transition-duration: 1ms; }");
  });
});
