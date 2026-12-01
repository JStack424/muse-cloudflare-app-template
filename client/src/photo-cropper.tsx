import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ModalShell } from "./modal-shell";

export type CropShape = "square" | "round";
export type CropOffset = { x: number; y: number };
export type CropImageSize = { width: number; height: number };
export type PhotoCropResult = {
  blob: Blob;
  width: number;
  height: number;
  shape: CropShape;
  mimeType: string;
  sourceRect: CropSourceRect;
};
export type CropSourceRect = { x: number; y: number; size: number };

export const PHOTO_CROP_MIN_ZOOM = 1;
export const PHOTO_CROP_MAX_ZOOM = 4;

export function clampCropZoom(value: number, maxZoom = PHOTO_CROP_MAX_ZOOM): number {
  return Math.min(Math.max(PHOTO_CROP_MIN_ZOOM, Number.isFinite(value) ? value : PHOTO_CROP_MIN_ZOOM), Math.max(PHOTO_CROP_MIN_ZOOM, maxZoom));
}

export function clampCropOffset(offset: CropOffset): CropOffset {
  return {
    x: Math.max(-1, Math.min(1, Number.isFinite(offset.x) ? offset.x : 0)),
    y: Math.max(-1, Math.min(1, Number.isFinite(offset.y) ? offset.y : 0)),
  };
}

/** Converts normalized UI offsets into a deterministic square source rectangle. */
export function photoCropSourceRect(image: CropImageSize, zoom: number, offset: CropOffset, maxZoom = PHOTO_CROP_MAX_ZOOM): CropSourceRect {
  if (!(image.width > 0) || !(image.height > 0)) throw new Error("The image has no usable pixels.");
  const safeZoom = clampCropZoom(zoom, maxZoom);
  const safeOffset = clampCropOffset(offset);
  const size = Math.min(image.width, image.height) / safeZoom;
  const travelX = Math.max(0, (image.width - size) / 2);
  const travelY = Math.max(0, (image.height - size) / 2);
  return {
    x: Math.max(0, Math.min(image.width - size, (image.width - size) / 2 - safeOffset.x * travelX)),
    y: Math.max(0, Math.min(image.height - size, (image.height - size) / 2 - safeOffset.y * travelY)),
    size,
  };
}

async function decodeImage(source: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.decoding = "async";
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("That image could not be opened."));
    image.src = source;
  });
  if (!(image.naturalWidth > 0) || !(image.naturalHeight > 0)) throw new Error("The image has no usable pixels.");
  try { await image.decode(); } catch { /* onload already proved this browser decoded it */ }
  return image;
}

function canvasBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error("This browser could not create the cropped image.")),
    mimeType,
    quality,
  ));
}

export async function renderPhotoCrop(
  image: HTMLImageElement,
  options: { zoom: number; offset: CropOffset; outputSize: number; shape: CropShape; mimeType?: string; quality?: number; maxZoom?: number },
): Promise<PhotoCropResult> {
  const outputSize = Math.max(64, Math.min(4096, Math.round(options.outputSize)));
  const mimeType = options.mimeType ?? "image/png";
  const sourceRect = photoCropSourceRect(
    { width: image.naturalWidth, height: image.naturalHeight },
    options.zoom,
    options.offset,
    options.maxZoom,
  );
  const canvas = document.createElement("canvas");
  canvas.width = outputSize;
  canvas.height = outputSize;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not prepare the crop.");
  if (options.shape === "round") {
    context.beginPath();
    context.arc(outputSize / 2, outputSize / 2, outputSize / 2, 0, Math.PI * 2);
    context.clip();
  }
  context.drawImage(image, sourceRect.x, sourceRect.y, sourceRect.size, sourceRect.size, 0, 0, outputSize, outputSize);
  const blob = await canvasBlob(canvas, mimeType, options.quality);
  return { blob, width: outputSize, height: outputSize, shape: options.shape, mimeType: blob.type || mimeType, sourceRect };
}

type PhotoCropperProps = {
  source: Blob | string;
  shape?: CropShape;
  outputSize?: number;
  initialZoom?: number;
  maxZoom?: number;
  mimeType?: string;
  quality?: number;
  busy?: boolean;
  title?: string;
  onCancel: () => void;
  onUse: (result: PhotoCropResult) => void | Promise<void>;
};

export function PhotoCropper({
  source,
  shape = "round",
  outputSize = 512,
  initialZoom = 1,
  maxZoom = PHOTO_CROP_MAX_ZOOM,
  mimeType = "image/png",
  quality,
  busy = false,
  title = "Frame your photo",
  onCancel,
  onUse,
}: PhotoCropperProps) {
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(() => clampCropZoom(initialZoom, maxZoom));
  const [offset, setOffset] = useState<CropOffset>({ x: 0, y: 0 });
  const [error, setError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const previousCenter = useRef<{ x: number; y: number } | null>(null);
  const previousDistance = useRef<number | null>(null);

  useEffect(() => {
    const objectUrl = typeof source === "string" ? null : URL.createObjectURL(source);
    const url = typeof source === "string" ? source : objectUrl!;
    let cancelled = false;
    pointers.current.clear();
    previousCenter.current = null;
    previousDistance.current = null;
    setSourceUrl(url);
    setImage(null);
    setZoom(clampCropZoom(initialZoom, maxZoom));
    setOffset({ x: 0, y: 0 });
    setError(null);
    void decodeImage(url).then(next => { if (!cancelled) setImage(next); }).catch(reason => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : "The image could not be opened.");
    });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [source, initialZoom, maxZoom]);

  const imageStyle = useMemo(() => {
    if (!image) return undefined;
    const width = image.naturalWidth / Math.min(image.naturalWidth, image.naturalHeight) * 100 * zoom;
    const height = image.naturalHeight / Math.min(image.naturalWidth, image.naturalHeight) * 100 * zoom;
    return {
      left: `calc(50% + ${offset.x * Math.max(0, (width - 100) / 2)}%)`,
      top: `calc(50% + ${offset.y * Math.max(0, (height - 100) / 2)}%)`,
      width: `${width}%`,
      height: `${height}%`,
      transform: "translate(-50%, -50%)",
    };
  }, [image, offset, zoom]);

  const gestureMetrics = () => {
    const values = [...pointers.current.values()];
    if (!values.length) return { center: null, distance: null };
    const center = {
      x: values.reduce((sum, point) => sum + point.x, 0) / values.length,
      y: values.reduce((sum, point) => sum + point.y, 0) / values.length,
    };
    const distance = values.length < 2 ? null : Math.hypot(values[0]!.x - values[1]!.x, values[0]!.y - values[1]!.y);
    return { center, distance };
  };
  const syncGesture = () => {
    const metrics = gestureMetrics();
    previousCenter.current = metrics.center;
    previousDistance.current = metrics.distance;
  };
  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!image || busy || rendering || (event.pointerType === "mouse" && event.button !== 0)) return;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* iOS capture is best-effort */ }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    syncGesture();
  };
  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId) || busy || rendering) return;
    event.preventDefault();
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const next = gestureMetrics();
    const priorCenter = previousCenter.current;
    const priorDistance = previousDistance.current;
    previousCenter.current = next.center;
    previousDistance.current = next.distance;
    if (next.center && priorCenter) {
      const bounds = event.currentTarget.getBoundingClientRect();
      setOffset(current => clampCropOffset({
        x: current.x + (next.center!.x - priorCenter.x) / Math.max(1, bounds.width / 2),
        y: current.y + (next.center!.y - priorCenter.y) / Math.max(1, bounds.height / 2),
      }));
    }
    if (next.distance != null && priorDistance != null && priorDistance > 0) {
      const ratio = next.distance / priorDistance;
      if (Number.isFinite(ratio)) setZoom(current => clampCropZoom(current * ratio, maxZoom));
    }
  };
  const pointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    syncGesture();
  };

  const commit = async () => {
    if (!image || busy || rendering) return;
    setRendering(true);
    setError(null);
    try {
      await onUse(await renderPhotoCrop(image, { zoom, offset, outputSize, shape, mimeType, quality, maxZoom }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The cropped image could not be created.");
    } finally {
      setRendering(false);
    }
  };
  const locked = busy || rendering;

  return (
    <ModalShell z={190} maxWidth={440} closeOnBackdrop={!locked} onClose={locked ? undefined : onCancel} labelledBy="photo-crop-title" backdropPadding="max(8px, env(safe-area-inset-top, 0px)) max(8px, env(safe-area-inset-right, 0px)) max(8px, env(safe-area-inset-bottom, 0px)) max(8px, env(safe-area-inset-left, 0px))">
      <div data-photo-cropper className="flex max-h-[calc(100dvh-16px)] flex-col overflow-hidden rounded-[20px] border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-card)]">
        <header className="shrink-0 border-b border-[var(--border)] px-5 py-4">
          <h2 id="photo-crop-title" className="text-[18px] font-extrabold">{title}</h2>
          <p className="mt-1 text-[12.5px] text-[var(--dim)]">Drag to position. Pinch or use the zoom slider.</p>
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5">
          <div
            data-photo-crop-stage
            className={`relative mx-auto aspect-square w-full max-w-[320px] touch-none select-none overflow-hidden bg-black ${shape === "round" ? "rounded-full" : "rounded-[16px]"}`}
            onPointerDown={pointerDown}
            onPointerMove={pointerMove}
            onPointerUp={pointerEnd}
            onPointerCancel={pointerEnd}
            onLostPointerCapture={pointerEnd}
            aria-label={`${shape === "round" ? "Round" : "Square"} crop preview`}
          >
            {sourceUrl && imageStyle && <img src={sourceUrl} alt="Crop preview" draggable={false} className="pointer-events-none absolute max-w-none" style={imageStyle} />}
            {!image && !error && <div role="status" aria-live="polite" className="absolute inset-0 grid place-items-center text-sm font-bold text-white/80">Opening image…</div>}
            <div aria-hidden="true" className={`pointer-events-none absolute inset-0 border-[3px] border-white/90 shadow-[0_0_0_999px_rgba(0,0,0,0.46)] ${shape === "round" ? "rounded-full" : "rounded-[16px]"}`} />
          </div>
          <label className="mt-4 flex min-h-11 items-center gap-3 text-[13px] font-bold">
            <span>Zoom</span>
            <input data-photo-crop-zoom type="range" min={PHOTO_CROP_MIN_ZOOM} max={maxZoom} step="0.01" value={zoom} disabled={!image || locked} onChange={event => setZoom(clampCropZoom(Number(event.target.value), maxZoom))} className="h-11 min-w-0 flex-1 accent-[var(--accent)]" aria-label="Photo zoom" />
            <output className="w-10 text-right tabular-nums text-[var(--dim)]">{zoom.toFixed(1)}×</output>
          </label>
          {error && <p role="alert" className="mt-2 text-[12.5px] font-semibold text-[var(--crit)]">{error}</p>}
        </div>
        <footer className="flex shrink-0 gap-2 border-t border-[var(--border)] px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
          <button type="button" disabled={locked} onClick={onCancel} className="min-h-11 flex-1 rounded-[12px] border border-[var(--border)] bg-[var(--bg)] px-4 font-bold disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-[var(--accent)]">Cancel</button>
          <button type="button" disabled={!image || locked} onClick={() => void commit()} className="min-h-11 flex-[1.35] rounded-[12px] bg-[var(--accent)] px-4 font-extrabold text-white disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-[var(--text)]">{locked ? "Preparing…" : "Use crop"}</button>
        </footer>
      </div>
    </ModalShell>
  );
}
