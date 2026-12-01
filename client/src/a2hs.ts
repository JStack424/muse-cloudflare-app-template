/**
 * Mandatory Add-to-Home-Screen gate (feedback #7 + #9 + #94).
 *
 * Every plain browser-tab load gets a non-dismissible, step-by-step "save to
 * your Home Screen" gate BEFORE the passphrase prompt. Nothing is persisted.
 * Installed launches bypass it through display-mode detection; manual browser
 * verification may bypass only this gate with the exact `skipInstall=1` query
 * parameter. Authentication and every other product boundary remain intact.
 *
 * Detection is best-effort:
 *  - Standalone: display-mode media queries (installed PWAs on Android /
 *    desktop) plus iOS `navigator.standalone` (Home Screen web apps).
 *  - Platform: UA sniffing (with the iPadOS desktop-UA special case) so the
 *    instructions match the device in hand.
 *
 * Pure module — no React, no DOM listeners, no storage — so every rule is
 * testable headlessly. App.tsx wires it to window and renders the modal.
 */

/** Minimal browser surface used for detection — injectable for tests. */
export interface A2hsEnv {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  /** iOS only: Home Screen web apps expose navigator.standalone === true. */
  iosStandalone?: boolean;
  /** window.matchMedia when the runtime has it. */
  matchMedia?: (query: string) => { matches: boolean };
}

/** Read the live browser surface into the injectable shape. Never throws. */
export function envFromWindow(win: any): A2hsEnv {
  const nav = (win?.navigator ?? {}) as any;
  const env: A2hsEnv = {
    userAgent: typeof nav.userAgent === "string" ? nav.userAgent : "",
  };
  if (typeof nav.platform === "string" && nav.platform) env.platform = nav.platform;
  if (typeof nav.maxTouchPoints === "number") env.maxTouchPoints = nav.maxTouchPoints;
  if (nav.standalone === true) env.iosStandalone = true;
  if (typeof win?.matchMedia === "function") {
    env.matchMedia = (q: string) => win.matchMedia(q);
  }
  return env;
}

/**
 * True when the app is already running from an installed Home Screen icon.
 * Covers installed PWAs (Android Chrome / desktop) AND classic iOS Home
 * Screen web apps.
 */
export function isStandaloneDisplay(env: A2hsEnv): boolean {
  if (env.iosStandalone === true) return true;
  const mm = env.matchMedia;
  if (!mm) return false;
  for (const q of ["(display-mode: standalone)", "(display-mode: fullscreen)", "(display-mode: minimal-ui)"]) {
    try {
      if (mm(q)?.matches) return true;
    } catch {
      /* a hostile runtime shouldn't decide we're installed — keep checking */
    }
  }
  return false;
}

export type A2hsPlatform = "ios" | "android" | "other";

export function detectA2hsPlatform(env: A2hsEnv): A2hsPlatform {
  const ua = env.userAgent || "";
  if (/iP(hone|ad|od)/.test(ua)) return "ios";
  // iPadOS 13+ sends a desktop-class UA and reports platform "MacIntel"..
  // touch support is the tell.
  if (env.platform === "MacIntel" && (env.maxTouchPoints ?? 0) > 1) return "ios";
  if (/Android/.test(ua)) return "android";
  return "other";
}

export interface A2hsStep {
  emoji: string;
  text: string;
}

/** The numbered steps, matched to the device. Plain words, phone-first. */
export function a2hsSteps(platform: A2hsPlatform): A2hsStep[] {
  if (platform === "ios") {
    return [
      { emoji: "☰", text: "Tap the menu button — the three little lines — in Safari's bottom bar." },
      { emoji: "↗", text: "Tap “Share” inside that menu." },
      { emoji: "➕", text: "Tap “Add to Home Screen”." },
    ];
  }
  if (platform === "android") {
    return [
      { emoji: "⋮", text: "Tap the three-dot menu in Chrome (top right)." },
      { emoji: "➕", text: "Tap “Add to Home screen” (or “Install app”)." },
      { emoji: "✅", text: "Tap “Add” to confirm — the app is now on your Home Screen." },
    ];
  }
  return [
    { emoji: "📲", text: "Open this link on your phone — saving to the Home Screen works best there." },
    { emoji: "💻", text: "On a computer, use your browser's install option: the icon at the right end of the address bar, or the browser menu → “Install…”." },
  ];
}

/** A small extra note for the one common wrong turn, or null when none applies. */
export function a2hsHint(platform: A2hsPlatform): string | null {
  if (platform === "ios") {
    return "Adding only works in Safari — if you opened this link inside another app or browser, copy it into Safari first.";
  }
  return null;
}

/** Exact, URL-scoped verification bypass. It is never persisted or reused as identity. */
export function hasInstallVerificationBypass(search: string): boolean {
  try {
    return new URLSearchParams(search).get("skipInstall") === "1";
  } catch {
    return false;
  }
}

/**
 * Show on every ordinary browser-tab load. Installed launches and the exact
 * verification parameter bypass only this install gate.
 */
export function shouldShowA2hs(env: A2hsEnv, search = ""): boolean {
  return !isStandaloneDisplay(env) && !hasInstallVerificationBypass(search);
}
