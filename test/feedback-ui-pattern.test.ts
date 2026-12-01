import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const appSource = readFileSync(resolve(import.meta.dir, "../client/src/App.tsx"), "utf8");
const themeSource = readFileSync(resolve(import.meta.dir, "../client/src/styles/components.css"), "utf8");
const contextSource = readFileSync(resolve(import.meta.dir, "../client/src/view-context.ts"), "utf8");
const isLauncher = appSource.includes("{newAppOpen && (");

describe("standard feedback surface", () => {
  test("keeps history and queue actions beside Send in the wand composer", () => {
    const composerStart = appSource.indexOf("{fbOpen && (");
    const composerEnd = appSource.indexOf("</ModalShell>", composerStart);
    const composer = appSource.slice(composerStart, composerEnd);

    expect(composerStart).toBeGreaterThan(-1);
    expect(composer).toContain(">History</button>");
    expect(composer).toContain("Queue{outboxItems.length + combinedCount");
    expect(composer).toContain("fbBusy ? \"Sending…\" : \"Send\"");
  });

  test("wires the drawer wand to synchronous composer focus", () => {
    const wandStart = appSource.indexOf('aria-label="Modify the app"');
    const wandEnd = appSource.indexOf("</button>", wandStart);
    const wand = appSource.slice(wandStart, wandEnd);
    const composerStart = appSource.indexOf("{fbOpen && (");
    const composerEnd = appSource.indexOf("</ModalShell>", composerStart);
    const composer = appSource.slice(composerStart, composerEnd);

    expect(wand).toContain("openFeedbackComposerSynchronously");
    expect(composer).toContain("initialFocusRef={feedbackTextareaRef}");
    expect(composer).toContain("<StableFeedbackTextarea ref={feedbackTextareaRef}");
    expect(composer).not.toContain("<StableFeedbackTextarea key=");
  });

  test("keeps History and truthful Queue controls in the edge drawer without header chrome", () => {
    const drawerStart = appSource.indexOf("Feedback lives in a quiet edge drawer");
    const drawerEnd = appSource.indexOf("{fbOpen && (", drawerStart);
    const drawer = appSource.slice(drawerStart, drawerEnd);

    expect(appSource).not.toContain("<header");
    expect(appSource).not.toContain('aria-label="Open menu"');
    expect(drawer).toContain('<div data-feedback-shortcuts');
    expect(appSource).not.toContain('showOwnerFeedbackShortcuts');
    expect(drawer).toContain('aria-label="Open History"');
    expect(drawer).toContain("setChangelogOpen(true)");
    expect(drawer).toContain("setFbStatusOpen(true)");
    const wand = drawer.indexOf('aria-label="Modify the app"');
    const queue = drawer.indexOf("setFbStatusOpen(true)", wand);
    const history = drawer.indexOf('aria-label="Open History"', queue);
    expect(wand).toBeGreaterThan(-1);
    expect(queue).toBeGreaterThan(wand);
    expect(history).toBeGreaterThan(queue);
    expect(drawer).toContain("queueCount > 0 &&");
    expect(drawer).toContain('fbPillState === "loading"');
    expect(drawer).toContain('role="toolbar"');
    expect(drawer).toContain('aria-expanded={feedbackDrawerOpen}');
    expect(appSource).toContain('"📭"');
    expect(drawer).not.toContain("(fbPillState || outboxItems.length > 0)");
    expect(drawer).toContain('id="feedback-edge-drawer-controls" className="flex items-center gap-2 py-1 pl-1 pr-[4px]"');
    expect(drawer).toContain('<div data-feedback-shortcuts className="contents">');
    expect(drawer).toContain('className="grid size-[52px] shrink-0 place-items-center rounded-full border');
    // The drawer holds one round button per surface: the shared History
    // button, plus the launcher-only app-creation-history button when this
    // is the launcher. Clones have only the shared one, so both button
    // counts below step down by one there.
    const launcherHistoryButton = drawer.includes('aria-label="Open app creation history"');
    expect(drawer.match(/className="grid size-11 shrink-0 place-items-center rounded-full border/g)).toHaveLength(launcherHistoryButton ? 2 : 1);
    expect(drawer).toContain('className="flex min-h-11 min-w-11 shrink-0 items-center justify-center');
    expect(drawer.match(/(?:size-\[52px\]|size-11|min-h-11 min-w-11)/g)).toHaveLength(launcherHistoryButton ? 4 : 3);
    expect(drawer).not.toContain("size-14");
    expect(drawer).not.toContain('bg-[#18202E]');
  });

  test("keeps the composer compact, collapsed, and keyboard-safe", () => {
    const composerStart = appSource.indexOf("{fbOpen && (");
    const composerEnd = appSource.indexOf("</ModalShell>", composerStart);
    const composer = appSource.slice(composerStart, composerEnd);

    expect(composer).toContain("data-composer-modal");
    expect(composer).toContain("max-h-[calc(100dvh-");
    expect(composer).toContain("data-modal-header");
    expect(composer).toContain("data-modal-scroll-body");
    expect(composer).toContain("flex-1 min-h-0 overflow-y-auto");
    expect(composer).toContain("data-modal-footer");
    expect(composer).toContain('rows={4} className="w-full');
    expect(composer).toContain("text-[16px]");
    expect(composer).toContain("Context that will be sent");
    expect(composer).not.toMatch(/<details[^>]*\sopen(?:[=>\s])/);
    expect(composer).not.toContain("Describe the change you want.");
    expect(composer.indexOf("data-modal-footer")).toBeGreaterThan(composer.indexOf("data-modal-scroll-body"));
  });

  test("keeps the access-mode explanation with its privacy dropdown", () => {
    if (!isLauncher) {
      expect(appSource).not.toContain('value={newAppAccessMode}');
      return;
    }
    const launcherStart = appSource.indexOf("{newAppOpen && (");
    const launcherEnd = appSource.indexOf("{/* LAUNCHER-ONLY-END */}", launcherStart);
    const launcher = appSource.slice(launcherStart, launcherEnd);
    const accessSelect = launcher.indexOf('value={newAppAccessMode}');
    const accessExplanation = launcher.indexOf('newAppAccessMode === "public"');
    const installPrompt = launcher.indexOf("Home Screen prompt");

    expect(launcherStart).toBeGreaterThan(-1);
    expect(accessSelect).toBeGreaterThan(-1);
    expect(accessExplanation).toBeGreaterThan(accessSelect);
    expect(accessExplanation).toBeLessThan(installPrompt);
  });

  test("hands accepted online and offline submissions directly to the queue", () => {
    const sendStart = appSource.indexOf("const sendFeedback = async () => {");
    const launcherBoundary = appSource.indexOf("// LAUNCHER-ONLY-START", sendStart);
    const sendEnd = launcherBoundary >= 0
      ? launcherBoundary
      : appSource.indexOf("const [statusAgeNow", sendStart);
    const send = appSource.slice(sendStart, sendEnd);

    expect(sendStart).toBeGreaterThan(-1);
    expect(sendEnd).toBeGreaterThan(sendStart);
    expect(send.match(/setFbStatusOpen\(true\)/g)).toHaveLength(1);
    expect(send.match(/setFbOpen\(false\)/g)).toHaveLength(1);
    expect(send).not.toContain("setTimeout(");
  });

  test("confirms manual queue and history refreshes with a full-turn icon animation", () => {
    expect(appSource).toContain("queueRefreshSpinning ? \"refresh-icon-spin\"");
    expect(appSource).toContain("historyRefreshSpinning ? \"refresh-icon-spin\"");
    expect(appSource).toContain("new Promise(resolve => window.setTimeout(resolve, 650))");
    expect(themeSource).toContain("animation: refresh-icon-turn 650ms ease-in-out both");
    expect(themeSource).toContain("transform: rotate(360deg)");
  });

  test("keeps the queue modal within the viewport with fixed chrome and one scrolling body", () => {
    const queueStart = appSource.indexOf("{fbStatusOpen && (");
    const queueEnd = appSource.indexOf("{changelogOpen && (", queueStart);
    const queue = appSource.slice(queueStart, queueEnd);

    expect(queue).toContain("data-queue-modal");
    expect(queue).toContain("max-h-[calc(100dvh-");
    expect(queue).toContain("data-modal-header");
    expect(queue).toContain("data-modal-scroll-body");
    expect(queue).toContain("flex-1 min-h-0 overflow-y-auto");
    expect(queue).toContain("data-modal-footer");
    expect(queue).toContain("sticky bottom-0");
  });

  test("shows only the latest progress as timestamp followed by note", () => {
    const queueStart = appSource.indexOf("{fbStatusOpen && (");
    const queueEnd = appSource.indexOf("{changelogOpen && (", queueStart);
    const queue = appSource.slice(queueStart, queueEnd);

    expect(queueStart).toBeGreaterThan(-1);
    expect(queue).toContain("const latestProgress = r.progress?.at(-1) ?? null");
    expect(queue).toContain("{fmtTime(latestProgress[0])}");
    expect(queue).toContain("{latestProgress[1]}");
    expect(queue.indexOf("{fmtTime(latestProgress[0])}")).toBeLessThan(queue.indexOf("{latestProgress[1]}"));
    expect(queue).not.toContain("progress.slice(");
    expect(queue).not.toContain("• step");
  });

  test("supports bounded private file attachments in the standard wand composer", () => {
    expect(appSource).toContain("📎 Add files");
    expect(appSource).toContain("MAX_FEEDBACK_FILES = 8");
    expect(appSource).toContain("MAX_FEEDBACK_FILE_BYTES = 50 * 1024 * 1024");
    expect(appSource).toContain("appendDurableOutboxItem(");
    expect(appSource).toContain("withViewContext(fbText)");
    expect(appSource).toContain("r.attachments.map(file => file.name)");
  });

  test("captures route context in XML and renders it separately from request text", () => {
    expect(appSource).toContain("withViewContext(fbText)");
    expect(appSource).toContain("withContextBullets(body, [...uploaded.map(attachmentContext)");
    expect(appSource).toContain("const { body, context } = splitViewContext(r.text)");
    expect(appSource).toContain('<details className="group mt-2');
    expect(appSource).toContain("<summary");
    expect(appSource).not.toContain("<details open");
    expect(appSource).toContain("Expand or collapse");
    expect(contextSource).toContain("<context>");
    expect(contextSource).toContain("`route: ${route}`");
  });

});
