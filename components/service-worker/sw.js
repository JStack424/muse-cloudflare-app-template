/**
 * <App name> service worker — shared fleet component "service-worker" v1.0.0.
 * Canonical source: standard-library/components/service-worker/sw.js
 * Spec: standard-library/components/service-worker/README.md
 *
 * What this worker does (v1 — deliberately small and safe):
 *  - Caches the app shell and same-origin static build assets in ONE
 *    version-keyed cache, so repeat opens are fast and the app still
 *    opens when the network is gone.
 *  - Navigations are network-first, falling back to the cached shell
 *    offline, so a fresh deploy is picked up on the next load and nobody
 *    is stranded on a stale shell.
 *  - NEVER intercepts API/data requests, non-GET requests, event streams,
 *    or user media/photos. Those behave exactly as if no worker existed.
 *  - Push notifications live in this same file (a scope can have only one
 *    worker). If the app already has a push-only worker, its handlers move
 *    into the marked merge zone below, verbatim.
 *
 * Purely event-driven: no polling, no timers, no background sync.
 *
 * Adoption placeholders (replace once when copying into an app):
 *  - __APP_SLUG__    — the app's slug; prefixes every cache this component
 *                      owns, so version cleanup can never touch another
 *                      cache (see activate).
 *  - __APP_VERSION__ — the app's deploy stamp, the SAME value the deploy
 *                      pipeline writes to APP_VERSION / the x-app-version
 *                      response header. The pipeline rewrites the marked
 *                      line below on every deploy (the source keeps the
 *                      placeholder), so every deploy gets a fresh cache.
 */

const APP_VERSION = "__APP_VERSION__"; // @service-worker-version — stamped by the deploy pipeline
const CACHE_PREFIX = "__APP_SLUG__-shell-";
const SHELL_CACHE = CACHE_PREFIX + APP_VERSION;

// Precached on install: the shell entry points only. Hashed build assets
// are added at runtime (cache-first) the first time the app requests them.
const SHELL_URLS = ["/", "/index.html", "/manifest.webmanifest"];

// Path prefixes that are ALWAYS network-only. The fetch handler does not
// intercept these at all (no respondWith): live data, actions/writes,
// event streams, internal endpoints, and user media/photos pass straight
// to the network, exactly as before this worker existed. ADOPTERS: set
// this list to your app's real data/media routes before shipping.
const NETWORK_ONLY_PREFIXES = [
  "/api/",
  "/actions",
  "/events",
  "/media/",
  "/feedback-attachments/",
  "/debug/",
  "/__internal/",
];

// Same-origin static assets eligible for cache-first serving.
const STATIC_DESTINATIONS = new Set(["script", "style", "image", "font"]);
const STATIC_PATH =
  /\.(?:js|mjs|css|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|webmanifest)$/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            // Version cleanup is scoped to THIS component's prefix only.
            // Any other cache is app-owned state (e.g. Ice Cream Boys'
            // push badge-count cache) and is NEVER deleted here.
            .filter((name) => name.startsWith(CACHE_PREFIX) && name !== SHELL_CACHE)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isNetworkOnly(url) {
  return NETWORK_ONLY_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

function isStaticAsset(request, url) {
  if (url.pathname === "/sw.js") return false; // the worker script itself is never cached
  if (STATIC_DESTINATIONS.has(request.destination)) return true;
  return STATIC_PATH.test(url.pathname);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return; // writes are never intercepted

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // cross-origin: browser default
  if (isNetworkOnly(url)) return; // API/data/media/streams: browser default (live)

  // Navigations: network-first, so a fresh deploy's shell (and the new
  // hashed asset URLs it references) is picked up immediately; fall back
  // to the cached shell when the network fails so the app opens offline.
  // The shell is a public static document (app auth happens over the API,
  // never in the HTML), so caching it leaks nothing per-user.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            event.waitUntil(
              caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy))
            );
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE);
          return (
            (await cache.match(request)) ||
            (await cache.match("/")) ||
            (await cache.match("/index.html")) ||
            Response.error()
          );
        })
    );
    return;
  }

  // Static build assets: cache-first. Build asset filenames are
  // content-hashed, so a cached URL can never go stale; a new deploy
  // references new URLs, which are fetched once and cached at runtime.
  if (isStaticAsset(request, url)) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response && response.ok) {
          event.waitUntil(cache.put(request, response.clone()));
        }
        return response;
      })
    );
  }
  // Everything else: no respondWith — plain network, exactly as before.
});

// ======================================================================
// BEGIN APP MERGE ZONE — push notifications
//
// If this app already has a push-only /sw.js, paste its `push`,
// `notificationclick`, and any push-related `message` handlers here
// VERBATIM (including any badge/state helpers they use, and any
// app-owned Cache Storage entries they keep — version cleanup above
// never touches caches outside CACHE_PREFIX).
//
// Do NOT copy the old worker's `install`/`activate` listeners: this
// file's install/activate above already preserve the standard
// skipWaiting() + clients.claim() behavior. Exactly one install and
// one activate listener set may exist in the merged file.
//
// Apps with no push support leave this zone empty.
// ======================================================================
// END APP MERGE ZONE
// ======================================================================
