import { describe, expect, test } from "bun:test";
import { appKeyProtocol, statusEventsUrl } from "../client/src/status-events";
import { decodeAppKeyProtocol, statusEventForAction } from "../worker/src/index";

describe("feedback status WebSocket", () => {
  test("round-trips unicode passphrases through a URL-free subprotocol", () => {
    const protocol = appKeyProtocol("  duck 🐥 key  ");
    expect(protocol).toMatch(/^app-key\.[A-Za-z0-9_-]+$/);
    expect(decodeAppKeyProtocol(protocol)).toEqual({ protocol, appKey: "  duck 🐥 key  " });
    expect(decodeAppKeyProtocol("other-protocol")).toBeNull();
  });

  test("uses secure WebSockets on HTTPS", () => {
    expect(statusEventsUrl({ protocol: "https:", host: "app.example" } as Location)).toBe("wss://app.example/events");
    expect(statusEventsUrl({ protocol: "http:", host: "localhost:8787" } as Location)).toBe("ws://localhost:8787/events");
  });

  test("broadcasts only successful feedback mutations", () => {
    expect(statusEventForAction("adminSetFeedbackStatus")).toBe("feedback_changed");
    expect(statusEventForAction("appendFeedbackProgress")).toBe("feedback_changed");
    expect(statusEventForAction("submitFeedback")).toBe("feedback_changed");
    expect(statusEventForAction("feedbackStatus")).toBeNull();
    expect(statusEventForAction("health")).toBeNull();
  });

  test("feedback query no longer has an interval poll", async () => {
    const source = await Bun.file(new URL("../client/src/App.tsx", import.meta.url)).text();
    const feedbackBlock = source.slice(source.indexOf('queryKey: ["feedbackStatus"]'), source.indexOf("// LAUNCHER-ONLY-START"));
    expect(feedbackBlock).not.toContain("refetchInterval");
    expect(source).toContain("subscribeToFeedbackStatus");
  });
});
