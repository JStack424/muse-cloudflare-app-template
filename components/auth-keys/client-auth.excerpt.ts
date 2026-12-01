// EXCERPT — per-person passphrase auth, client side, from app-template client/src/api.ts (2026-08-14).
// Key lives in localStorage; sent as x-app-key; worker replies x-app-who with the identity.

// ---- Part 1: key + identity storage (was lines 1-57) ----
/**
 * Standalone action client for a Cloudflare-hosted Cloudbase app.
 *
 * Wire shape: POST { action, args, actionCallId } to ./actions. Success
 * returns { data }; handler validation returns { error }; transport/auth
 * failures use non-2xx statuses where possible.
 *
 * Auth: each collaborator gets a personal passphrase. The selected key lives
 * in localStorage and is sent as x-app-key on every call. The Worker replies
 * x-app-who with the key identity so requests can be scoped server-side.
 */

const KEY_STORAGE = "cloudbase_app_key";
const WHO_STORAGE = "cloudbase_app_who";
const VERSION_STORAGE = "cloudbase_app_server_version";

export type AppWho = string | null;

export function getAppKey(): string | null {
  try {
    const v = localStorage.getItem(KEY_STORAGE);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

export function setAppKey(value: string) {
  try {
    const v = value.trim();
    if (v) localStorage.setItem(KEY_STORAGE, v);
    else localStorage.removeItem(KEY_STORAGE);
  } catch {
    /* storage unavailable — ignore */
  }
}

let whoCache: AppWho = (() => {
  try {
    const v = localStorage.getItem(WHO_STORAGE);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
})();

const whoListeners = new Set<(w: AppWho) => void>();

export function currentWho(): AppWho {
  return whoCache;
}

export function onWhoChange(cb: (w: AppWho) => void): () => void {
  whoListeners.add(cb);
  return () => whoListeners.delete(cb);
}


// ---- Part 2: record identity from response headers (was lines 100-125) ----
      cb(next);
    } catch {
      /* listener error — ignore */
    }
  });
}

function recordWhoFromResponse(res: Response): void {
  const w = res.headers.get("x-app-who");
  const next: AppWho = w && /^[a-z0-9][a-z0-9_-]{0,31}$/i.test(w) ? w.trim().toLowerCase() : null;
  if (next === whoCache) return;
  whoCache = next;
  try {
    if (next) localStorage.setItem(WHO_STORAGE, next);
    else localStorage.removeItem(WHO_STORAGE);
  } catch {
    /* storage unavailable — ignore */
  }
  whoListeners.forEach(cb => {
    try {
      cb(next);
    } catch {
      /* listener error — ignore */
    }
  });
}

// ---- Part 3: key goes on every request as x-app-key (was lines 151-158) ----

async function callAction<T = any>(name: string, args: unknown): Promise<T> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  const key = getAppKey();
  if (key) headers["x-app-key"] = key;

