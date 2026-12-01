import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { formatQueueSubmittedTime } from "../client/src/queue-submitted-time";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("queue submission timestamps", () => {
  test("formats a valid timestamp with a local date and time", () => {
    const value = new Date(2026, 7, 21, 1, 42).getTime();
    const result = formatQueueSubmittedTime(value, new Date(2026, 7, 22).getTime());
    expect(result).not.toBeNull();
    expect(result?.label).toContain("21");
    expect(result?.dateTime).toBe(new Date(value).toISOString());
  });

  test("includes the year for a prior-year submission", () => {
    const result = formatQueueSubmittedTime(
      new Date(2025, 8, 19, 14, 30).getTime(),
      new Date(2026, 7, 21).getTime(),
    );
    expect(result?.label).toContain("2025");
  });

  test("omits missing or invalid values instead of falling back", () => {
    expect(formatQueueSubmittedTime(null)).toBeNull();
    expect(formatQueueSubmittedTime(Number.NaN)).toBeNull();
    expect(formatQueueSubmittedTime(-1)).toBeNull();
  });

  test("renders immutable created_at values for every queue card type present", () => {
    const app = read("../client/src/App.tsx");
    const expectedCount = app.includes("{newAppOpen && (") ? 2 : 1;
    expect(app.match(/<QueueSubmittedAt value=\{r\.created_at\}\s*\/>/g)?.length).toBe(expectedCount);
    expect(app).not.toContain("<QueueSubmittedAt value={r.updated_at}");
    const worker = read("../worker/src/index.ts");
    expect(worker).toMatch(/f\.blocked_reason,\s*f\.created_at,\s*COALESCE\(f\.created_at,f\.id\) AS created_at_sort,\s*f\.last_updated,/);
    if (expectedCount === 2) {
      expect(worker).toMatch(/n\.blocked_reason,\s*n\.created_at,\s*COALESCE\(n\.created_at,n\.id\) AS created_at_sort,\s*n\.last_updated,/);
    }
  });
});
