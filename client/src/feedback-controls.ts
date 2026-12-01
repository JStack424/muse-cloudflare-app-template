/**
 * Server-backed feedback can be cancelled until implementation starts.
 * Planning and Plan ready use scoped plan salvage; unknown and future states
 * fail closed so an active request never regains a
 * Cancel control accidentally.
 */
export function canCancelServerFeedback(status: string | null | undefined): boolean {
  return status === null || status === "" || status === "submitted" || status === "planning" || status === "plan_ready";
}
