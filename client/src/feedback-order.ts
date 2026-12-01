export type QueueLane = "blocked" | "needs_permission" | "in_progress" | "handoff" | "planning" | "plan_ready" | "batching" | "submitted" | "outbox";

export const QUEUE_SECTION_ORDER = ["attention", "progress", "up_next", "later"] as const;
export type QueueSection = typeof QUEUE_SECTION_ORDER[number];

export function queueSection(status: string): QueueSection {
  if (status === "blocked" || status === "needs_permission") return "attention";
  if (status === "in_progress" || status === "handoff") return "progress";
  if (status === "planning" || status === "plan_ready" || status === "batching") return "up_next";
  return "later";
}

export function queueLaneRank(status: string): number {
  return QUEUE_SECTION_ORDER.indexOf(queueSection(status));
}

/** Fixed product section order, then oldest request first inside each section. */
export function sortQueueLanes<T extends { status: string; createdAt: number; stableKey?: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => queueLaneRank(a.status) - queueLaneRank(b.status) || a.createdAt - b.createdAt || String(a.stableKey ?? "").localeCompare(String(b.stableKey ?? "")));
}

export function splitQueueSections<T extends { status: string; createdAt: number; stableKey?: string }>(items: readonly T[]): { attention: T[]; normal: T[] } {
  const sorted = sortQueueLanes(items);
  return { attention: sorted.filter(item => queueSection(item.status) === "attention"), normal: sorted.filter(item => queueSection(item.status) !== "attention") };
}
