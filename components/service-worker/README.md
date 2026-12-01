# Shared service worker — fast repeat loads and an offline-opening shell

**Status:** canonical fleet component
**Version:** 1.0.0
**Files:** `sw.js` (the worker), `register.ts` (registration snippet)
**First rollout:** Ice Cream Boys — `fleet-updates/2026-10-19-shared-service-worker-ice-cream-boys.md`

A service worker is a small script the browser keeps installed on the device after the first visit. It sits between the app and the network. This component uses it for exactly two things: making repeat opens fast, and letting the app open at all when the network is gone. Push notifications, where an app has them, are merged into the same file — a scope can only ever have one worker.

## Behavior contract (v1)

- **One version-keyed cache.** All cached content lives in a single cache named `<slug>-shell-<deploy stamp>`. The stamp is the app's existing deploy version (the same value written to `APP_VERSION` and served as the `x-app-version` header), stamped into the worker by the deploy pipeline on every deploy.
- **Static build assets are cache-first.** Same-origin JS/CSS/icons/fonts/manifest requests are served from the cache when present. Build asset filenames are content-hashed, so a cached URL can never go stale; a new deploy references new URLs, fetched once and cached at runtime.
- **Navigations are network-first.** A page load always tries the network first — a fresh deploy's shell is picked up on the next load — and falls back to the cached shell only when the network fails, so the app opens offline or in a dead zone.
- **Data is never cached.** The fetch handler does not intercept non-GET requests, cross-origin requests, or the app's data/media routes (`NETWORK_ONLY_PREFIXES`: API/actions endpoints, event streams, internal routes, and user media/photos such as `/media/` and `/feedback-attachments/`). Those requests behave exactly as if no worker existed: live when online, failed when offline — never silently stale.
- **Cleanup is prefix-scoped.** On activate, the worker deletes only its own older `<slug>-shell-*` caches. App-owned caches (for example Ice Cream Boys' push badge-count cache, `icb-push-state-v1`) are state, not shell versions, and are never deleted by this component.
- **Purely event-driven.** The worker responds to `install` / `activate` / `fetch` (plus merged push events) only. No polling, no timers, no background sync, no periodic update checks by app code. (The browser's own worker-update check on navigation/registration is platform behavior, not app polling.)

## Preconditions

- The app shell HTML must be a public static document. App authentication happens over API calls, never baked into the HTML — true for every template-family app. An app that server-renders per-user or secret content into its HTML must not adopt navigation caching.
- `/sw.js` must be served as JavaScript from the app root. Verification of any rollout must check the response **body** is the worker script, not just a 200 — SPA fallbacks happily return the HTML shell for `/sw.js` on apps that have no worker file.

## Integration

1. Copy `sw.js` to the app's served worker location (template apps: `client/public/sw.js`). If the repo carries a duplicate copy (e.g. Ice Cream Boys keeps `client/sw.js` identical to `client/public/sw.js`), keep the copies identical, as today.
2. Replace the placeholders: `__APP_SLUG__` with the app slug, and leave `__APP_VERSION__` on the marked `// @service-worker-version` line for the deploy pipeline to stamp (step 4). Set `NETWORK_ONLY_PREFIXES` to the app's real data/media routes and `SHELL_URLS` to shell entry points that actually exist (a 404 in the precache list fails the whole install).
3. **Merge push, don't duplicate.** If the app already has a push-only worker, paste its `push` / `notificationclick` / push-related `message` handlers into the merge zone in `sw.js`, verbatim, including their helpers and app-owned cache usage. Remove the old worker's `install`/`activate` listeners — the component's handlers already preserve `skipWaiting()` + `clients.claim()`. There must be exactly one install and one activate listener set in the merged file.
4. **Stamp the version on deploy.** Extend the app's `scripts/deploy.sh` stamp step (which already rewrites `client/src/version.ts` and `worker/src/version.ts`) to also rewrite the marked version line in the worker file(s) with the same stamp. Byte-changed `/sw.js` on every deploy is what makes the browser install the new worker and its fresh cache.
5. **Register on app load.** Use `register.ts`, OR — if the app already registers the same `/sw.js` for push — keep that single registration and only ensure it also runs on normal app load, not solely when notification UI opens. First-visit registration is what makes second visits fast.
6. Serve `/sw.js` without a long-lived HTTP cache (no `immutable` / long `max-age`); the browser caps worker update checks at 24h regardless, and a short/no-cache header keeps deploy-day updates prompt.

## Update semantics — why nobody gets stranded on a stale version

- Every deploy changes both the app version stamp and the `/sw.js` bytes, so the browser installs a new worker whose cache name is new. Activation deletes the previous version's shell cache (prefix-scoped, above) and claims open clients, preserving the immediate-activation behavior the push workers already had.
- The apps' existing **update-badge** flow is untouched and stays the user-facing update path: API responses are never intercepted, so the `x-app-version` comparison in `api.ts` detects a new deploy exactly as before; when the person reloads, the navigation is network-first, so they land on the new shell and its new hashed assets — never on the cached old shell while online. The cache only ever answers when the network itself fails.
- Worst case after a deploy: an already-open tab keeps running the version it loaded (same as today, worker or not) until its next reload, at which point network-first navigation moves it forward. There is no state in which the cache serves an old shell to an online navigation.

## Capacity design

- **Where computation runs:** entirely in the browser, on the visitor's device, inside the worker's event handlers. This component adds zero server-side compute, zero database reads/writes, and zero new endpoints.
- **What crosses the network:** the worker script itself (one small static file; Ice Cream Boys already serves and registers one today for push). After the first visit, hashed build assets and icons are served from Cache Storage instead of the network, so repeat loads move strictly *fewer* bytes and requests than today. Navigations still make exactly one network fetch, as today. API/data/media traffic is byte-for-byte the app's existing behavior — not intercepted, not duplicated, not retried.
- **Polling:** none. No timers, intervals, background sync, or push-driven wakeups beyond the platform's own push delivery an app already had.
- **Cache bounds:** one cache per deploy version, containing only the app shell HTML and the same-origin static build assets/icons/fonts the app itself requested — bounded by the app's own build output (single-digit MB for this fleet). Old versions are deleted on activate, so at most one stale version can transiently coexist during an update. No user media, no API responses, no per-user data — nothing with an unbounded growth path is ever written.
- **Worst case:** a device that never returns keeps one version's shell in Cache Storage until the browser evicts it under storage pressure (origin storage is browser-quota-managed). A pathological deploy loop could churn cache names, but each activation still converges to exactly one live version cache.

## Verification

One-line test: load the app twice with DevTools open — the second load serves `/assets/*` from "ServiceWorker", and with the network throttled to Offline a reload still renders the app shell.

Full checklist per rollout lives in the app rollout spec; the invariants to prove are: offline shell opens, repeat-load assets come from cache, a version-bump deploy swaps cleanly with no stale shell and the old shell cache is gone, push notifications still arrive (where applicable) and any app-owned state cache survives activation, and no API/data response ever appears in Cache Storage.

## Rollback

Redeploy the previous worker file (for push apps, the original push-only `sw.js`). The app immediately returns to its pre-component behavior; any leftover `<slug>-shell-*` caches become inert (nothing reads them) and are reclaimed by browser storage pressure or by a later component activation.
