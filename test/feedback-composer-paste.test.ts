import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { filesFromClipboard } from "../client/src/feedback-paste";

function clipboardItems(...items: Array<{ kind: string; type: string; file: File | null }>): DataTransferItemList {
  return {
    length: items.length,
    ...Object.fromEntries(items.map((item, index) => [index, {
      kind: item.kind,
      type: item.type,
      getAsFile: () => item.file,
    }])),
  } as unknown as DataTransferItemList;
}

describe("feedback composer clipboard files", () => {
  test("collects image and non-image files while ignoring text, html, and null files", () => {
    const screenshot = new File(["png"], "clipboard.png", { type: "image/png" });
    const document = new File(["pdf"], "notes.pdf", { type: "application/pdf" });
    expect(filesFromClipboard(clipboardItems(
      { kind: "string", type: "text/plain", file: null },
      { kind: "string", type: "text/html", file: null },
      { kind: "file", type: "image/png", file: screenshot },
      { kind: "file", type: "application/pdf", file: document },
      { kind: "file", type: "image/jpeg", file: null },
    ))).toEqual([screenshot, document]);
  });

  test("leaves ordinary text-only paste untouched", () => {
    expect(filesFromClipboard(clipboardItems(
      { kind: "string", type: "text/plain", file: null },
      { kind: "string", type: "text/uri-list", file: null },
    ))).toEqual([]);
  });

  test("routes pasted files through the existing attachment intake", () => {
    const source = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
    expect(source).toContain("filesFromClipboard(event.clipboardData?.items)");
    expect(source).toContain("event.preventDefault();\n                  addFeedbackFiles(files);");
    expect(source).toContain("Choose or paste files here");
  });
});
