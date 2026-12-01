import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { admitFiles, fileMatchesAccept, reduceUploadItems, summarizeUploads, type UploadItem } from "../client/src/attachment-upload-state";

const file = (name: string, size: number, type = "text/plain", lastModified = 1) =>
  new File([new Uint8Array(size)], name, { type, lastModified });
const limits = { accept: ["image/*", ".pdf", "text/plain"], maxFiles: 3, maxFileBytes: 8, maxTotalBytes: 12 };

describe("attachment upload state", () => {
  test("matches MIME wildcards, exact MIME values, and extensions", () => {
    expect(fileMatchesAccept(file("a.png", 1, "image/png"), limits.accept)).toBe(true);
    expect(fileMatchesAccept(file("notes.PDF", 1, "application/octet-stream"), limits.accept)).toBe(true);
    expect(fileMatchesAccept(file("movie.mp4", 1, "video/mp4"), limits.accept)).toBe(false);
  });

  test("validates before admission and rejects duplicates and bounded totals", () => {
    const a = file("a.txt", 4);
    const first = admitFiles([], [a, a, file("big.txt", 9), file("bad.mp4", 1, "video/mp4"), file("b.txt", 8)], limits, (_f, i) => String(i));
    expect(first.items.map(item => item.file.name)).toEqual(["a.txt", "b.txt"]);
    expect(first.rejected.map(item => item.reason)).toEqual([
      "Already added.",
      "Each file must be 8 B or smaller.",
      "This file type is not accepted.",
    ]);
  });

  test("keeps deterministic transitions, clamps progress, and ignores stale completion", () => {
    const original: UploadItem[] = [{ id: "a", file: file("a.txt", 2), status: "queued", progress: 0, attempt: 0 }];
    const started = reduceUploadItems(original, { type: "begin", id: "a" });
    expect(started[0]).toMatchObject({ status: "uploading", attempt: 1 });
    const progressed = reduceUploadItems(started, { type: "progress", id: "a", attempt: 1, progress: 9 });
    expect(progressed[0]?.progress).toBe(1);
    const canceled = reduceUploadItems(progressed, { type: "cancel", id: "a" });
    expect(canceled[0]).toMatchObject({ status: "canceled", attempt: 2, progress: 0 });
    const stale = reduceUploadItems(canceled, { type: "succeed", id: "a", attempt: 1 });
    expect(stale[0]?.status).toBe("canceled");
    const retried = reduceUploadItems(stale, { type: "retry", id: "a" });
    expect(retried[0]).toMatchObject({ status: "queued", progress: 0 });
  });

  test("prevents removal while uploading and reports partial failure clearly", () => {
    const base: UploadItem[] = [
      { id: "ok", file: file("ok.txt", 1), status: "succeeded", progress: 1, attempt: 1 },
      { id: "bad", file: file("bad.txt", 1), status: "failed", progress: .4, attempt: 1, error: "Nope" },
      { id: "busy", file: file("busy.txt", 1), status: "uploading", progress: .2, attempt: 1 },
    ];
    expect(reduceUploadItems(base, { type: "remove", id: "busy" })).toHaveLength(3);
    expect(reduceUploadItems(base, { type: "remove", id: "bad" }).map(item => item.id)).toEqual(["ok", "busy"]);
    expect(summarizeUploads(base)).toBe("Uploading 1 of 3 files.");
    expect(summarizeUploads(base.slice(0, 2))).toBe("1 uploaded, 1 failed, 0 canceled.");
  });
});

describe("attachment upload queue source boundaries", () => {
  const root = resolve(import.meta.dir, "..");
  const source = readFileSync(resolve(root, "client/src/attachment-upload-queue.tsx"), "utf8");
  const app = readFileSync(resolve(root, "client/src/App.tsx"), "utf8");

  test("keeps accessible picker/drop semantics and object URL cleanup", () => {
    expect(source).toContain('type="file"');
    expect(source).toContain('aria-live="polite"');
    expect(source).toContain('aria-label="Attachment upload queue"');
    expect(source).toContain('event.dataTransfer.types.includes("Files")');
    expect(source).toContain("URL.revokeObjectURL");
  });

  test("keeps endpoints injectable", () => {
    expect(source).not.toContain("fetch(");
    expect(source).toContain("uploader: AttachmentUploader");
  });

});
