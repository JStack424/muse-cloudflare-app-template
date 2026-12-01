const finiteOr = (value: number, fallback: number) => Number.isFinite(value) ? value : fallback;

/** The visible edge is thin; CSS expands its transparent pointer target to 44px. */
export const FEEDBACK_DRAWER_NUB_WIDTH = 22;

/** Distance that leaves exactly the chevron edge visible, independent of the drawer's controls. */
export function closedDrawerTravel(drawerWidth: number, nubWidth = FEEDBACK_DRAWER_NUB_WIDTH): number {
  return Math.max(0, finiteOr(drawerWidth, 0) - Math.max(0, finiteOr(nubWidth, FEEDBACK_DRAWER_NUB_WIDTH)));
}

/** Clamp a drawer position between fully open (0) and edge-only (maxTravel). */
export function clampDrawerDrag(position: number, maxTravel: number): number {
  const safePosition = finiteOr(position, 0);
  const safeMax = Math.max(0, finiteOr(maxTravel, 0));
  return Math.min(safeMax, Math.max(0, safePosition));
}

/** Toggle after a deliberate pull toward the other state, or a short directional flick. */
export function shouldToggleDrawer(
  position: number,
  velocityX: number,
  maxTravel: number,
  startedOpen: boolean,
): boolean {
  const safeMax = Math.max(0, finiteOr(maxTravel, 0));
  const safePosition = clampDrawerDrag(position, safeMax);
  const distance = startedOpen ? safePosition : safeMax - safePosition;
  const directionalVelocity = startedOpen
    ? Math.max(0, finiteOr(velocityX, 0))
    : Math.max(0, -finiteOr(velocityX, 0));
  const distanceThreshold = Math.min(96, Math.max(52, safeMax * 0.28));
  return distance >= distanceThreshold || (distance >= 16 && directionalVelocity >= 0.45);
}

/** Ignore tiny pointer jitter while deciding whether the rail is being swiped. */
export function draggedPastThreshold(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  threshold = 6,
): boolean {
  const dx = finiteOr(currentX, startX) - finiteOr(startX, 0);
  const dy = finiteOr(currentY, startY) - finiteOr(startY, 0);
  const safeThreshold = Math.max(0, finiteOr(threshold, 6));
  return Math.hypot(dx, dy) >= safeThreshold;
}
