export type QueueSubmittedTime = {
  label: string;
  dateTime: string;
  title: string;
};

/** Format an immutable server submission time in the viewer's local timezone. */
export function formatQueueSubmittedTime(value: number | null | undefined, now = Date.now()): QueueSubmittedTime | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const submitted = new Date(value);
  const current = new Date(now);
  if (Number.isNaN(submitted.getTime()) || Number.isNaN(current.getTime())) return null;
  const includeYear = submitted.getFullYear() !== current.getFullYear();
  return {
    label: submitted.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      ...(includeYear ? { year: "numeric" as const } : {}),
      hour: "numeric",
      minute: "2-digit",
    }),
    dateTime: submitted.toISOString(),
    title: submitted.toLocaleString(),
  };
}
