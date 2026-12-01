import { useEffect, useId, useMemo, useRef, useState } from "react";
import { admitFiles, formatBytes, reduceUploadItems, summarizeUploads, type UploadItem, type UploadLimits } from "./attachment-upload-state";

export interface AttachmentUploaderContext {
  signal: AbortSignal;
  onProgress: (progress: number) => void;
}

export type AttachmentUploader<Result = unknown> = (file: File, context: AttachmentUploaderContext) => Promise<Result>;

export interface AttachmentUploadQueueProps<Result = unknown> {
  uploader: AttachmentUploader<Result>;
  limits: UploadLimits;
  accept?: string;
  multiple?: boolean;
  label?: string;
  helpText?: string;
  maxPreviewBytes?: number;
  onUploaded?: (item: UploadItem, result: Result) => void;
}

export function AttachmentUploadQueue<Result = unknown>({
  uploader,
  limits,
  accept,
  multiple = true,
  label = "Add attachments",
  helpText,
  maxPreviewBytes = 8 * 1024 * 1024,
  onUploaded,
}: AttachmentUploadQueueProps<Result>) {
  const inputId = useId();
  const [items, setItems] = useState<UploadItem[]>([]);
  const itemsRef = useRef(items);
  const [validationMessage, setValidationMessage] = useState("");
  const controllers = useRef(new Map<string, AbortController>());
  const previews = useRef(new Map<string, string>());
  const [previewVersion, setPreviewVersion] = useState(0);
  const idCounter = useRef(0);
  itemsRef.current = items;

  const resolvedLimits = useMemo<UploadLimits>(() => ({ ...limits, accept: limits.accept ?? parseAccept(accept) }), [accept, limits]);
  const summary = summarizeUploads(items);

  useEffect(() => () => {
    controllers.current.forEach(controller => controller.abort());
    previews.current.forEach(url => URL.revokeObjectURL(url));
    previews.current.clear();
  }, []);

  const update = (action: Parameters<typeof reduceUploadItems>[1]) => {
    setItems(current => reduceUploadItems(current, action));
  };

  const addFiles = (incoming: readonly File[]) => {
    const result = admitFiles(itemsRef.current, incoming, resolvedLimits, file => `${Date.now()}-${++idCounter.current}-${file.name}`);
    for (const item of result.items) {
      if (itemsRef.current.some(current => current.id === item.id)) continue;
      if (isPreviewable(item.file, maxPreviewBytes) && typeof URL.createObjectURL === "function") {
        previews.current.set(item.id, URL.createObjectURL(item.file));
      }
    }
    setItems(result.items);
    itemsRef.current = result.items;
    setPreviewVersion(version => version + 1);
    setValidationMessage(result.rejected.map(({ file, reason }) => `${file.name || "File"}: ${reason}`).join(" "));
  };

  const remove = (id: string) => {
    const item = itemsRef.current.find(candidate => candidate.id === id);
    if (!item || item.status === "uploading") return;
    const url = previews.current.get(id);
    if (url) URL.revokeObjectURL(url);
    previews.current.delete(id);
    update({ type: "remove", id });
    setPreviewVersion(version => version + 1);
  };

  const uploadOne = async (id: string) => {
    const before = itemsRef.current.find(item => item.id === id);
    if (!before || before.status !== "queued") return;
    const attempt = before.attempt + 1;
    const controller = new AbortController();
    controllers.current.set(id, controller);
    update({ type: "begin", id });
    try {
      const result = await uploader(before.file, {
        signal: controller.signal,
        onProgress: progress => update({ type: "progress", id, attempt, progress }),
      });
      update({ type: "succeed", id, attempt });
      onUploaded?.({ ...before, status: "succeeded", progress: 1, attempt }, result);
    } catch (error) {
      if (!controller.signal.aborted) {
        update({ type: "fail", id, attempt, error: error instanceof Error ? error.message : "Upload failed." });
      }
    } finally {
      if (controllers.current.get(id) === controller) controllers.current.delete(id);
    }
  };

  const uploadReady = () => {
    for (const item of itemsRef.current) if (item.status === "queued") void uploadOne(item.id);
  };

  const cancel = (id: string) => {
    controllers.current.get(id)?.abort();
    controllers.current.delete(id);
    update({ type: "cancel", id });
  };

  const retry = (id: string) => {
    const item = itemsRef.current.find(candidate => candidate.id === id);
    if (!item || (item.status !== "failed" && item.status !== "canceled")) return;
    const next = reduceUploadItems(itemsRef.current, { type: "retry", id });
    setItems(next);
    itemsRef.current = next;
    queueMicrotask(() => void uploadOne(id));
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    addFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <section className="space-y-3" aria-labelledby={`${inputId}-title`}>
      <div
        onDragOver={event => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
        onDrop={handleDrop}
        className="rounded-[16px] border-2 border-dashed border-[var(--border)] bg-[var(--bg)] p-4 text-center"
      >
        <h3 id={`${inputId}-title`} className="text-[14px] font-extrabold">{label}</h3>
        <p className="mt-1 text-[12px] text-[var(--dim)]">{helpText ?? `Choose${multiple ? " or drop" : ""} ${resolvedLimits.maxFiles} max · ${formatBytes(resolvedLimits.maxFileBytes)} each`}</p>
        <label htmlFor={inputId} className="mt-3 inline-flex min-h-11 cursor-pointer items-center justify-center rounded-[12px] bg-[var(--accent)] px-4 py-2 text-[13px] font-extrabold text-white focus-within:ring-2 focus-within:ring-[var(--text)]">
          Choose {multiple ? "files" : "a file"}
          <input id={inputId} type="file" accept={accept} multiple={multiple} className="sr-only" onChange={event => { addFiles(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
        </label>
      </div>

      <div aria-live="polite" className="min-h-5 text-[12px] font-semibold text-[var(--dim)]">{validationMessage || summary}</div>

      {items.length > 0 && (
        <ul className="space-y-2" aria-label="Attachment upload queue" data-preview-version={previewVersion}>
          {items.map(item => {
            const preview = previews.current.get(item.id);
            return (
              <li key={item.id} className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-[3.25rem_minmax(0,1fr)_auto]">
                <div className="grid size-[3.25rem] place-items-center overflow-hidden rounded-[10px] bg-[var(--surface-2)] text-xl" aria-hidden="true">
                  {preview ? <img src={preview} alt="" className="size-full object-cover" /> : "📎"}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-bold" title={item.file.name}>{item.file.name}</div>
                  <div className="text-[11.5px] text-[var(--dim)]">{formatBytes(item.file.size)} · {statusLabel(item)}</div>
                  <progress className="mt-2 block h-2 w-full accent-[var(--accent)]" max={1} value={item.progress} aria-label={`${item.file.name} upload progress`} />
                  {item.error && <p role="alert" className="mt-1 text-[11.5px] text-[var(--crit)]">{item.error}</p>}
                </div>
                <div className="col-span-2 flex flex-wrap justify-end gap-2 sm:col-span-1 sm:self-center">
                  {item.status === "uploading" && <button type="button" onClick={() => cancel(item.id)} className="min-h-11 rounded-[10px] border border-[var(--border)] px-3 text-[12px] font-bold">Cancel</button>}
                  {(item.status === "failed" || item.status === "canceled") && <button type="button" onClick={() => retry(item.id)} className="min-h-11 rounded-[10px] border border-[var(--accent)] px-3 text-[12px] font-bold text-[var(--accent)]">Retry</button>}
                  {item.status !== "uploading" && <button type="button" onClick={() => remove(item.id)} aria-label={`Remove ${item.file.name}`} className="min-h-11 rounded-[10px] border border-[var(--border)] px-3 text-[12px] font-bold">Remove</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <button type="button" onClick={uploadReady} disabled={!items.some(item => item.status === "queued")} className="min-h-11 w-full rounded-[12px] bg-[var(--accent)] px-4 text-[13px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-50">Upload ready files</button>
    </section>
  );
}

function parseAccept(accept?: string): string[] {
  return accept?.split(",").map(value => value.trim()).filter(Boolean) ?? [];
}

function isPreviewable(file: File, maxBytes: number): boolean {
  return file.size <= maxBytes && file.type.toLowerCase().startsWith("image/");
}

function statusLabel(item: UploadItem): string {
  if (item.status === "uploading") return `${Math.round(item.progress * 100)}%`;
  return ({ queued: "Ready", succeeded: "Uploaded", failed: "Failed", canceled: "Canceled" } as const)[item.status];
}
