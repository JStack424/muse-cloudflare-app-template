import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PhotoCropper, clampCropOffset, clampCropZoom, photoCropSourceRect } from "../client/src/photo-cropper";

let root: Root | null = null;

beforeAll(() => {
  if (typeof document === "undefined") GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function installDecodedImage(width = 1200, height = 800) {
  const NativeImage = globalThis.Image;
  class DecodedImage {
    onload: null | (() => void) = null;
    onerror: null | (() => void) = null;
    decoding = "async";
    naturalWidth = width;
    naturalHeight = height;
    async decode() {}
    set src(_value: string) { queueMicrotask(() => this.onload?.()); }
  }
  Object.defineProperty(globalThis, "Image", { configurable: true, writable: true, value: DecodedImage });
  return () => Object.defineProperty(globalThis, "Image", { configurable: true, writable: true, value: NativeImage });
}

async function renderCropper(props: Partial<React.ComponentProps<typeof PhotoCropper>> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const cancel: string[] = [];
  await act(async () => {
    root?.render(<PhotoCropper source="/sample.svg" onCancel={() => cancel.push("cancel")} onUse={() => {}} {...props} />);
    await Promise.resolve();
  });
  return { host, cancel };
}

describe("Photo Cropper geometry", () => {
  test("clamps invalid zoom and normalized offsets", () => {
    expect(clampCropZoom(Number.NaN)).toBe(1);
    expect(clampCropZoom(9, 3)).toBe(3);
    expect(clampCropOffset({ x: -4, y: 2 })).toEqual({ x: -1, y: 1 });
  });

  test("produces bounded portrait and landscape source rectangles", () => {
    expect(photoCropSourceRect({ width: 1200, height: 800 }, 1, { x: 0, y: 0 })).toEqual({ x: 200, y: 0, size: 800 });
    expect(photoCropSourceRect({ width: 800, height: 1200 }, 2, { x: 1, y: -1 })).toEqual({ x: 0, y: 800, size: 400 });
    expect(() => photoCropSourceRect({ width: 0, height: 10 }, 1, { x: 0, y: 0 })).toThrow("no usable pixels");
  });
});

describe("Photo Cropper interaction contract", () => {
  test("announces loading, labels the slider, and exposes round/square previews", async () => {
    const restore = installDecodedImage();
    try {
      const { host } = await renderCropper({ shape: "round" });
      await act(async () => { await Promise.resolve(); });
      expect(host.querySelector('[data-photo-crop-stage]')?.getAttribute("aria-label")).toBe("Round crop preview");
      expect(host.querySelector('input[aria-label="Photo zoom"]')).not.toBeNull();
      expect(host.textContent).toContain("Drag to position");
    } finally { restore(); }
  });

  test("locks cancel and use while externally busy", async () => {
    const restore = installDecodedImage();
    try {
      const { host } = await renderCropper({ busy: true, shape: "square" });
      await act(async () => { await Promise.resolve(); });
      expect(host.querySelector('[data-photo-crop-stage]')?.getAttribute("aria-label")).toBe("Square crop preview");
      const buttons = [...host.querySelectorAll<HTMLButtonElement>("button")];
      expect(buttons.every(button => button.disabled)).toBe(true);
      expect(host.textContent).toContain("Preparing…");
    } finally { restore(); }
  });

  test("revokes object URLs and cancel stays available after decode", async () => {
    const restoreImage = installDecodedImage();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const revoked: string[] = [];
    Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: () => "blob:test" });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: (url: string) => revoked.push(url) });
    try {
      const { host, cancel } = await renderCropper({ source: new Blob(["image"], { type: "image/png" }) });
      await act(async () => { await Promise.resolve(); });
      await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
      expect(cancel).toEqual(["cancel"]);
      await act(async () => root?.unmount());
      root = null;
      expect(revoked).toEqual(["blob:test"]);
    } finally {
      restoreImage();
      Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: originalCreate });
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: originalRevoke });
    }
  });

  test("contains pointer, pinch, cancellation, and deterministic output safeguards", async () => {
    const source = await Bun.file(new URL("../client/src/photo-cropper.tsx", import.meta.url)).text();
    expect(source).toContain("onPointerCancel={pointerEnd}");
    expect(source).toContain("onLostPointerCapture={pointerEnd}");
    expect(source).toContain("next.distance / priorDistance");
    expect(source).toContain("canvas.width = outputSize");
    expect(source).toContain('options.shape === "round"');
    expect(source).toContain("URL.revokeObjectURL(objectUrl)");
  });
});
