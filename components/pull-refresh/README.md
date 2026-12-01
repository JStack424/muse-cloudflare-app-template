# pull-refresh

**What it is.** Native-feeling pull-to-refresh overlay for touch devices: resisted drag (0.5×), 70px threshold, 120px cap, sideways-swipe cancel, spinner at rest, then full `window.location.reload()` (fresh HTML/JS/CSS + data — passphrase and tab survive via localStorage/URL hash). No effect on desktop (`ontouchstart` guard). Touches must start inside the single scroller; modals never steal the gesture.

**Source of truth:** app-template `client/src/pull-to-refresh.tsx` (2026-08-14). Copy verbatim.

## Integrate

1. `cp components/pull-refresh/pull-to-refresh.tsx <app>/client/src/pull-to-refresh.tsx`
2. In App root: `<PullToRefreshOverlay getScroller={() => scrollerRef.current} />` — pass a ref to the one scroll container; add `disabled` when a state must suppress it.
3. Requires theme CSS vars `--border`, `--surface`, `--text`, `--dim`, `--accent`, `--shadow-card` and a relative-positioned root so the overlay can sit `absolute inset-x-0 top-0`.

**1-line test:** on a touch device, pull down from scrolled-to-top past the threshold → spinner → reload lands back where you were.
