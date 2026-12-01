import { DEFAULT_APP_THEME, resolveAppTheme, type AppThemeId } from "./theme-registry";

export const THEME_STORAGE_KEY = "app-template:theme:v1";

type StorageLike = Pick<Storage, "getItem" | "setItem">;
type ThemeRoot = Pick<HTMLElement, "dataset">;
type ThemeWindow = Pick<Window, "addEventListener" | "removeEventListener">;

function browserStorage(): StorageLike | null {
  try { return window.localStorage; } catch { return null; }
}

export function readThemePreference(storage: StorageLike | null = browserStorage()): AppThemeId {
  try { return resolveAppTheme(storage?.getItem(THEME_STORAGE_KEY)); } catch { return DEFAULT_APP_THEME; }
}

export function applyThemePreference(theme: unknown, root: ThemeRoot = document.documentElement): AppThemeId {
  const resolved = resolveAppTheme(theme);
  root.dataset.appTheme = resolved;
  return resolved;
}

export function initializeThemePreference(options: { storage?: StorageLike | null; root?: ThemeRoot } = {}): AppThemeId {
  return applyThemePreference(readThemePreference(options.storage), options.root);
}

export function saveThemePreference(theme: unknown, options: { storage?: StorageLike | null; root?: ThemeRoot } = {}): AppThemeId {
  const resolved = applyThemePreference(theme, options.root);
  try { (options.storage === undefined ? browserStorage() : options.storage)?.setItem(THEME_STORAGE_KEY, resolved); } catch { /* Preference remains active for this page. */ }
  return resolved;
}

export function subscribeToThemePreference(
  onTheme: (theme: AppThemeId) => void,
  target: ThemeWindow = window,
  root: ThemeRoot = document.documentElement,
): () => void {
  const listener = (event: Event) => {
    const storageEvent = event as StorageEvent;
    if (storageEvent.key !== THEME_STORAGE_KEY) return;
    const theme = applyThemePreference(storageEvent.newValue, root);
    onTheme(theme);
  };
  target.addEventListener("storage", listener);
  return () => target.removeEventListener("storage", listener);
}
