export type UploadStatus = "queued" | "uploading" | "succeeded" | "failed" | "canceled";

export interface UploadLimits {
  accept?: readonly string[];
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}

export interface UploadItem {
  id: string;
  file: File;
  status: UploadStatus;
  progress: number;
  attempt: number;
  error?: string;
}

export interface RejectedFile {
  file: File;
  reason: string;
}

export function attachmentIdentity(file: Pick<File, "name" | "size" | "lastModified" | "type">): string {
  return [file.name, file.size, file.lastModified, file.type].join("::");
}

export function fileMatchesAccept(file: Pick<File, "name" | "type">, accept: readonly string[] = []): boolean {
  if (!accept.length) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase().split(";", 1)[0]!.trim();
  return accept.some(raw => {
    const rule = raw.trim().toLowerCase();
    if (!rule) return false;
    if (rule.startsWith(".")) return name.endsWith(rule);
    if (rule.endsWith("/*")) return type.startsWith(rule.slice(0, -1));
    return type === rule;
  });
}

export function admitFiles(
  current: readonly UploadItem[],
  incoming: readonly File[],
  limits: UploadLimits,
  createId: (file: File, index: number) => string,
): { items: UploadItem[]; rejected: RejectedFile[] } {
  const items = [...current];
  const rejected: RejectedFile[] = [];
  const identities = new Set(items.map(item => attachmentIdentity(item.file)));
  let totalBytes = items.reduce((sum, item) => sum + item.file.size, 0);

  incoming.forEach((file, index) => {
    const reject = (reason: string) => rejected.push({ file, reason });
    const identity = attachmentIdentity(file);
    if (identities.has(identity)) return reject("Already added.");
    if (!file.size) return reject("Empty files cannot be uploaded.");
    if (!fileMatchesAccept(file, limits.accept)) return reject("This file type is not accepted.");
    if (items.length >= limits.maxFiles) return reject(`Choose up to ${limits.maxFiles} files.`);
    if (file.size > limits.maxFileBytes) return reject(`Each file must be ${formatBytes(limits.maxFileBytes)} or smaller.`);
    if (totalBytes + file.size > limits.maxTotalBytes) return reject(`Files can total up to ${formatBytes(limits.maxTotalBytes)}.`);
    identities.add(identity);
    totalBytes += file.size;
    items.push({ id: createId(file, index), file, status: "queued", progress: 0, attempt: 0 });
  });

  return { items, rejected };
}

export type UploadAction =
  | { type: "begin"; id: string }
  | { type: "progress"; id: string; attempt: number; progress: number }
  | { type: "succeed"; id: string; attempt: number }
  | { type: "fail"; id: string; attempt: number; error: string }
  | { type: "cancel"; id: string }
  | { type: "retry"; id: string }
  | { type: "remove"; id: string };

export function reduceUploadItems(items: readonly UploadItem[], action: UploadAction): UploadItem[] {
  if (action.type === "remove") {
    const item = items.find(candidate => candidate.id === action.id);
    return item && item.status !== "uploading" ? items.filter(candidate => candidate.id !== action.id) : [...items];
  }
  return items.map(item => {
    if (item.id !== action.id) return item;
    if (action.type === "begin") {
      if (item.status !== "queued") return item;
      return { ...item, status: "uploading", progress: 0, attempt: item.attempt + 1, error: undefined };
    }
    if (action.type === "cancel") {
      if (item.status !== "uploading") return item;
      return { ...item, status: "canceled", progress: 0, attempt: item.attempt + 1, error: undefined };
    }
    if (action.type === "retry") {
      if (item.status !== "failed" && item.status !== "canceled") return item;
      return { ...item, status: "queued", progress: 0, error: undefined };
    }
    if (action.attempt !== item.attempt || item.status !== "uploading") return item;
    if (action.type === "progress") return { ...item, progress: clampProgress(action.progress) };
    if (action.type === "succeed") return { ...item, status: "succeeded", progress: 1, error: undefined };
    if (action.type === "fail") return { ...item, status: "failed", error: action.error || "Upload failed." };
    return item;
  });
}

export function summarizeUploads(items: readonly UploadItem[]): string {
  if (!items.length) return "No files selected.";
  const count = (status: UploadStatus) => items.filter(item => item.status === status).length;
  const succeeded = count("succeeded");
  const failed = count("failed");
  const canceled = count("canceled");
  const active = count("uploading");
  const queued = count("queued");
  if (active) return `Uploading ${active} of ${items.length} files.`;
  if (failed || canceled) return `${succeeded} uploaded, ${failed} failed, ${canceled} canceled${queued ? `, ${queued} ready` : ""}.`;
  if (succeeded === items.length) return `${succeeded} ${succeeded === 1 ? "file" : "files"} uploaded.`;
  return `${queued} ${queued === 1 ? "file" : "files"} ready to upload.`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
}

function clampProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  return Math.max(0, Math.min(1, progress));
}
