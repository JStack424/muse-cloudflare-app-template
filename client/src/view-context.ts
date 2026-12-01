/**
 * Context attached to feedback requests.
 *
 * The route is read at send time so routed apps never need to synchronize it.
 * Screens can add richer app-specific details with setFeedbackPageContext().
 * Stored context uses the same trailing <context> block as the earlier portfolio app so builders
 * can read it while queue/history UI renders it separately from the request.
 */

let pageContext: string[] = [];

function clean(items: string[]): string[] {
  return items
    .map((item) => item.replace(/[\r\n]+/g, " ").trim())
    .filter(Boolean);
}

/** Replace the app-specific details attached to future feedback requests. */
export function setFeedbackPageContext(
  context: string | string[] | null,
): void {
  pageContext =
    context == null ? [] : clean(Array.isArray(context) ? context : [context]);
}

/** Current route plus any app-specific page details. */
export function getFeedbackContext(): string[] {
  if (typeof window === "undefined") return [...pageContext];
  const { pathname, search, hash } = window.location;
  const route = `${pathname || "/"}${search}${hash}`;
  const title = document.title.trim();
  return clean([
    `route: ${route}`,
    ...(title ? [`page: ${title}`] : []),
    ...pageContext,
  ]).filter((item, index, all) => all.indexOf(item) === index);
}

/** Append a machine-readable block without cluttering the request body. */
export function withContextBullets(text: string, bullets: string[]): string {
  const safe = clean(bullets);
  if (!safe.length) return text.trim();
  return `${text.trim()}\n\n<context>\n${safe.map((item) => `- ${item}`).join("\n")}\n</context>`;
}

export function withViewContext(
  text: string,
  extraContext: string[] = [],
): string {
  return withContextBullets(text, [...getFeedbackContext(), ...extraContext]);
}

export interface SplitFeedbackText {
  /** The request as the person wrote it, with context removed. */
  body: string;
  /** Context bullets with their leading dash removed. */
  context: string[] | null;
}

const CONTEXT_TAG_RE = /\n*<context>\s*\n([\s\S]*?)\n?\s*<\/context>\s*$/;
const LEGACY_VIEWING_RE = /\n+\[viewing: ([^\]\n]+)\]\s*$/;

/** Split current XML context and the older legacy [viewing: …] format. */
export function splitViewContext(text: string): SplitFeedbackText {
  const tagged = text.match(CONTEXT_TAG_RE);
  if (tagged) {
    const bullets = tagged[1]
      .split("\n")
      .map((line) => line.trim().replace(/^-\s*/, ""))
      .filter(Boolean);
    return {
      body: text.slice(0, tagged.index).trimEnd(),
      context: bullets.length ? bullets : null,
    };
  }
  const legacy = text.match(LEGACY_VIEWING_RE);
  if (legacy) {
    return {
      body: text.slice(0, legacy.index).trimEnd(),
      context: [`viewing: ${legacy[1]}`],
    };
  }
  return { body: text, context: null };
}
