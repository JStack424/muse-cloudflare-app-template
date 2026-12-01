/**
 * Service-worker registration — shared fleet component "service-worker" v1.0.0.
 * Canonical source: standard-library/components/service-worker/register.ts
 *
 * Register the worker once, on app load, so the shell/asset cache starts
 * filling on the very first visit (repeat opens are the fast ones).
 *
 * If the app ALREADY registers the same "/sw.js" for push notifications
 * (e.g. Ice Cream Boys' client/src/push.ts), do NOT add this as a second
 * registration — one registration per worker URL is all a scope can have,
 * and the existing one covers caching too. In that case the only change
 * is timing: make sure the existing registration also runs on normal app
 * load, not only when the notifications UI is opened.
 */
export function registerServiceWorker(swUrl = "/sw.js"): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  const start = () => {
    navigator.serviceWorker.register(swUrl, { scope: "/" }).catch(() => {
      /* Caching is an enhancement: the app works normally without it. */
    });
  };
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}
