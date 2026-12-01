import { describe, expect, test } from "bun:test";
import { splitViewContext, withContextBullets } from "../client/src/view-context";

describe("feedback view context", () => {
  test("stores context in a trailing XML block and splits it for UI rendering", () => {
    const stored = withContextBullets("Make the title larger", [
      "route: /works/42?mode=edit",
      "page: Artwork editor",
      "selected artwork: Morning Star",
    ]);

    expect(stored).toBe(
      "Make the title larger\n\n<context>\n- route: /works/42?mode=edit\n- page: Artwork editor\n- selected artwork: Morning Star\n</context>",
    );
    expect(splitViewContext(stored)).toEqual({
      body: "Make the title larger",
      context: [
        "route: /works/42?mode=edit",
        "page: Artwork editor",
        "selected artwork: Morning Star",
      ],
    });
  });

  test("keeps malformed or embedded context tags visible as request text", () => {
    const text = "Explain <context> tags in the docs";
    expect(splitViewContext(text)).toEqual({ body: text, context: null });
  });

  test("renders legacy viewing lines as context", () => {
    expect(splitViewContext("Fix this\n[viewing: home page]")).toEqual({
      body: "Fix this",
      context: ["viewing: home page"],
    });
  });
});
