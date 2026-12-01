/**
 * Add-to-Home-Screen prompt rules (feedback #7 + #9).
 *
 * The prompt must show in a plain browser tab on EVERY load — no dismissal
 * state is saved anywhere (#9) — and must never show inside an installed
 * Home Screen launch (iOS navigator.standalone or any display-mode media
 * query). All logic is env-injected; no real browser needed.
 */
import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  a2hsHint,
  a2hsSteps,
  detectA2hsPlatform,
  envFromWindow,
  hasInstallVerificationBypass,
  isStandaloneDisplay,
  shouldShowA2hs,
  type A2hsEnv,
} from "../client/src/a2hs";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36";
const DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

function browserEnv(over: Partial<A2hsEnv> = {}): A2hsEnv {
  return { userAgent: IPHONE_UA, platform: "iPhone", matchMedia: () => ({ matches: false }), ...over };
}

describe("isStandaloneDisplay", () => {
  test("true when any display-mode media query matches", () => {
    for (const q of ["(display-mode: standalone)", "(display-mode: fullscreen)", "(display-mode: minimal-ui)"]) {
      const env = browserEnv({ matchMedia: (query: string) => ({ matches: query === q }) });
      expect(isStandaloneDisplay(env)).toBe(true);
    }
  });

  test("true for iOS Home Screen web apps (navigator.standalone)", () => {
    expect(isStandaloneDisplay(browserEnv({ iosStandalone: true }))).toBe(true);
  });

  test("false in a plain browser tab", () => {
    expect(isStandaloneDisplay(browserEnv())).toBe(false);
  });

  test("false when matchMedia is missing", () => {
    expect(isStandaloneDisplay({ userAgent: IPHONE_UA })).toBe(false);
  });

  test("a throwing matchMedia does not decide we are installed", () => {
    const env = browserEnv({
      matchMedia: () => {
        throw new Error("nope");
      },
    });
    expect(isStandaloneDisplay(env)).toBe(false);
  });
});

describe("detectA2hsPlatform", () => {
  test("iPhone/iPad/iPod UA → ios", () => {
    expect(detectA2hsPlatform({ userAgent: IPHONE_UA })).toBe("ios");
  });

  test("iPadOS desktop-class UA (MacIntel + touch) → ios", () => {
    expect(detectA2hsPlatform({ userAgent: DESKTOP_UA, platform: "MacIntel", maxTouchPoints: 5 })).toBe("ios");
  });

  test("desktop Mac without touch → not ios", () => {
    expect(detectA2hsPlatform({ userAgent: DESKTOP_UA, platform: "MacIntel", maxTouchPoints: 0 })).toBe("other");
  });

  test("Android UA → android", () => {
    expect(detectA2hsPlatform({ userAgent: ANDROID_UA })).toBe("android");
  });

  test("desktop UA → other", () => {
    expect(detectA2hsPlatform({ userAgent: DESKTOP_UA, platform: "MacIntel" })).toBe("other");
  });
});

describe("mandatory install gate and verification bypass", () => {
  test("shows on every ordinary browser visit", () => {
    expect(shouldShowA2hs(browserEnv())).toBe(true);
    expect(shouldShowA2hs(browserEnv())).toBe(true);
  });

  test("only exact skipInstall=1 bypasses the install gate", () => {
    for (const search of ["?skipInstall=1", "?view=queue&skipInstall=1", "?skipInstall=1&view=queue"]) {
      expect(hasInstallVerificationBypass(search)).toBe(true);
      expect(shouldShowA2hs(browserEnv(), search)).toBe(false);
    }
    for (const search of ["", "?skipInstall=0", "?skipInstall=true", "?SkipInstall=1", "?skipinstall=1", "?skipInstall", "?skipInstall=%31%30"]) {
      expect(hasInstallVerificationBypass(search)).toBe(false);
      expect(shouldShowA2hs(browserEnv(), search)).toBe(true);
    }
  });

  test("installed launches bypass naturally regardless of URL", () => {
    expect(shouldShowA2hs(browserEnv({ iosStandalone: true }))).toBe(false);
    const installed = browserEnv({ matchMedia: (q: string) => ({ matches: q === "(display-mode: standalone)" }) });
    expect(shouldShowA2hs(installed, "?skipInstall=0")).toBe(false);
  });

  test("the gate has no close callback or dismiss control", () => {
    const root = resolve(import.meta.dir, "..");
    const modal = readFileSync(resolve(root, "client/src/a2hs-modal.tsx"), "utf8");
    const app = readFileSync(resolve(root, "client/src/App.tsx"), "utf8");
    expect(modal).toContain('closeOnBackdrop={false}');
    expect(modal).not.toContain("onDismiss");
    expect(modal).not.toContain('aria-label="Close"');
    expect(app).not.toContain("dismissA2hs");
    expect(app).not.toContain("setA2hsOpen");
    expect(app).toContain("window.location.search");
  });
});

describe("steps & hints", () => {
  test("iOS steps walk through menu → Share → Add to Home Screen (iOS 27, corrected)", () => {
    const steps = a2hsSteps("ios");
    expect(steps.length).toBe(3);
    // iOS 27 moved Share inside the Page Menu (three-lines button) in
    // Safari's bottom bar; the old square-with-up-arrow button is gone.
    // Corrected Nov 26, 2026: Share is its own step 2, and the old
    // top-corner Add/Done step is removed entirely.
    expect(steps[0].emoji).toBe("☰");
    expect(steps[0].text).toContain("three little lines");
    expect(steps[0].text).toContain("menu button");
    expect(steps[0].text).toContain("bottom bar");
    expect(steps[0].text).not.toContain("Share");
    expect(steps[1].text).toContain("Share");
    expect(steps[1].text).toContain("inside that menu");
    expect(steps[2].text).toContain("Add to Home Screen");
    const joined = steps.map(s => s.text).join(" ");
    expect(joined).toContain("Share");
    expect(joined).toContain("Add to Home Screen");
    expect(joined).not.toContain("square with an up arrow");
    expect(joined).not.toContain("Share button");
    expect(joined).not.toContain("top corner");
    expect(joined).not.toContain("Scroll the list");
    expect(joined).not.toContain("Done");
  });

  test("Android steps walk through menu → Add to Home screen → confirm", () => {
    const steps = a2hsSteps("android");
    expect(steps.length).toBe(3);
    const joined = steps.map(s => s.text).join(" ");
    expect(joined).toContain("menu");
    expect(joined).toContain("Add to Home screen");
  });

  test("non-mobile gets phone-first guidance", () => {
    const steps = a2hsSteps("other");
    expect(steps.length).toBeGreaterThan(0);
    expect(steps[0].text.toLowerCase()).toContain("phone");
  });

  test("iOS gets the Safari-only hint; others get none", () => {
    expect(a2hsHint("ios")).toContain("Safari");
    expect(a2hsHint("android")).toBeNull();
    expect(a2hsHint("other")).toBeNull();
  });
});

describe("envFromWindow", () => {
  test("reads a window-like object defensively", () => {
    const win = {
      navigator: { userAgent: IPHONE_UA, platform: "iPhone", maxTouchPoints: 5, standalone: true },
      matchMedia: (q: string) => ({ matches: q.includes("standalone") }),
    };
    const env = envFromWindow(win);
    expect(env.userAgent).toBe(IPHONE_UA);
    expect(env.iosStandalone).toBe(true);
    expect(env.matchMedia?.("(display-mode: standalone)").matches).toBe(true);
  });

  test("survives a window with nothing on it", () => {
    const env = envFromWindow({});
    expect(env.userAgent).toBe("");
    expect(env.iosStandalone).toBeUndefined();
    expect(env.matchMedia).toBeUndefined();
    expect(isStandaloneDisplay(env)).toBe(false);
    expect(detectA2hsPlatform(env)).toBe("other");
  });
});
