export type QueueLane = "in_progress" | "batching" | "submitted" | "needs_permission" | "blocked" | "outbox";

/** One global ordering contract shared by server, launcher, and local lanes. */
export function queueLaneRank(status: string): number {
  if (status === "in_progress") return 0;
  if (status === "batching") return 1;
  if (status === "submitted") return 2;
  if (status === "needs_permission") return 3;
  if (status === "blocked") return 4;
  return 5; // local outbox / Will send
}

export function sortQueueLanes<T extends { status: string; createdAt: number; stableKey?: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) =>
    queueLaneRank(a.status) - queueLaneRank(b.status)
    || a.createdAt - b.createdAt
    || String(a.stableKey ?? "").localeCompare(String(b.stableKey ?? ""))
  );
}
