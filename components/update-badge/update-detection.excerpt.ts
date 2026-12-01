// EXCERPT — update detection, from app-template client/src/api.ts (2026-08-14, was lines 58-99).
// API responses carry x-app-version (worker: json() sets it from APP_VERSION); client compares
// against its compile-time APP_VERSION and notifies listeners. callAction() invokes
// recordVersionFromResponse(res) on every response — wire that call where the app parses responses.
import { APP_VERSION } from "./version";

let updateCache: boolean = (() => {
  try {
    const v = localStorage.getItem(VERSION_STORAGE);
    return !!v && v !== APP_VERSION;
  } catch {
    return false;
  }
})();

const updateListeners = new Set<(u: boolean) => void>();

export function updateAvailable(): boolean {
  return updateCache;
}

export function onUpdateAvailable(cb: (u: boolean) => void): () => void {
  updateListeners.add(cb);
  return () => updateListeners.delete(cb);
}

function recordVersionFromResponse(res: Response): void {
  const serverV = res.headers.get("x-app-version");
  if (!serverV) return;
  const next = serverV !== APP_VERSION;
  if (next === updateCache) {
    try {
      localStorage.setItem(VERSION_STORAGE, serverV);
    } catch {
      /* ignore */
    }
    return;
  }
  updateCache = next;
  try {
    localStorage.setItem(VERSION_STORAGE, serverV);
  } catch {
    /* ignore */
  }
  updateListeners.forEach(cb => {
    try {
