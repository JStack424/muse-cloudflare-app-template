import { describe, expect, test } from "bun:test";
import { formatStatusAge } from "../client/src/status-age";

describe("status age", () => {
  const now = 2_000_000_000_000;
  test("formats boundaries and clamps clock skew", () => {
    expect(formatStatusAge(now, now)).toBe("just now");
    expect(formatStatusAge(now - 59_999, now)).toBe("just now");
    expect(formatStatusAge(now - 60_000, now)).toBe("1m");
    expect(formatStatusAge(now - 72 * 60_000, now)).toBe("1h 12m");
    expect(formatStatusAge(now - 48 * 60 * 60_000, now)).toBe("2d");
    expect(formatStatusAge(now + 10_000, now)).toBe("just now");
  });
  test("omits missing or invalid timestamps", () => {
    expect(formatStatusAge(null, now)).toBeNull();
    expect(formatStatusAge(0, now)).toBeNull();
    expect(formatStatusAge(Number.NaN, now)).toBeNull();
  });
});
