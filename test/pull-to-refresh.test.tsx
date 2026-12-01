import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  PULL_TO_REFRESH_MAX,
  PULL_TO_REFRESH_THRESHOLD,
  isHorizontalIntent,
  resistedPull,
  shouldRefresh,
} from "../client/src/pull-to-refresh";

const source = readFileSync(resolve(import.meta.dir, "../client/src/pull-to-refresh.tsx"), "utf8");

describe("pull-to-refresh gesture contract", () => {
  test("applies resistance, floor, and cap", () => {
    expect(resistedPull(-20)).toBe(0);
    expect(resistedPull(100)).toBe(50);
    expect(resistedPull(10_000)).toBe(PULL_TO_REFRESH_MAX);
  });

  test("distinguishes horizontal intent from vertical pulls", () => {
    expect(isHorizontalIntent(13, 5)).toBe(true);
    expect(isHorizontalIntent(12, 1)).toBe(false);
    expect(isHorizontalIntent(10, 40)).toBe(false);
  });

  test("commits only at threshold while enabled and idle", () => {
    expect(shouldRefresh(PULL_TO_REFRESH_THRESHOLD - 1)).toBe(false);
    expect(shouldRefresh(PULL_TO_REFRESH_THRESHOLD)).toBe(true);
    expect(shouldRefresh(PULL_TO_REFRESH_THRESHOLD, true)).toBe(false);
    expect(shouldRefresh(PULL_TO_REFRESH_THRESHOLD, false, true)).toBe(false);
  });

  test("keeps async outcomes, cancellation, cleanup, and accessibility explicit", () => {
    expect(source).toContain('el.scrollTop > 0.5');
    expect(source).toContain('touchcancel');
    expect(source).toContain('removeEventListener("touchmove"');
    expect(source).toContain('await onRefreshRef.current()');
    expect(source).toContain('settle("success")');
    expect(source).toContain('settle("error")');
    expect(source).toContain('aria-live="polite"');
    expect(source).toContain('prefers-reduced-motion: reduce');
    expect(source).toContain('!("ontouchstart" in window)');
  });
});
