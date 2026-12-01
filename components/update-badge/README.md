# update-badge

**What it is.** A red dot (#ef4444) on the header app logo when the running client is older than the server's version. The Worker's `json()` stamps every response `x-app-version: <APP_VERSION>`; the client compares that with its compile-time `APP_VERSION`, caches the result in localStorage (`cloudbase_app_server_version` — survives restarts), and lights the dot + a "Reload app" menu row + "v&lt;hash&gt; • update available" footer. Detection refreshes on every API call and when a sleeping tab becomes visible again.

**Source of truth:** app-template (2026-08-14).

- `update-detection.excerpt.ts` — client-side detection machinery from `client/src/api.ts` (cache, listeners, `updateAvailable`, `onUpdateAvailable`, `recordVersionFromResponse`).
- `update-badge.excerpt.tsx` — the App.tsx pieces: `hasUpdate` state wiring, visibility-change refresh, badge dot JSX, menu Reload row + version line.

## Integrate

1. Worker: emit `x-app-version` on every response (already in `json()` in the template worker).
2. Client: add the detection block to `api.ts`; call `recordVersionFromResponse(res)` on every response.
3. App.tsx: the state wiring + badge JSX from `update-badge.excerpt.tsx`. The badge needs nothing from the server beyond the header.

**1-line deployment gotcha:** versions only differ when `client/src/version.ts` + `worker/src/version.ts` are stamped per deploy — see `deploy-pipeline`.

**1-line test:** bump `APP_VERSION`, rebuild — a dot appears and the menu shows "update available"; reload clears it.
