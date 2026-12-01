# Pull to Refresh

A dependency-light mobile refresh gesture for an app-owned scrolling surface. The canonical source is [`client/src/pull-to-refresh.tsx`](../../../client/src/pull-to-refresh.tsx). It stays dormant on desktop, begins only when its scroller is at the top, rejects horizontal intent, and exposes an asynchronous callback rather than deciding how an app fetches data.

## Minimal usage

```tsx
const scrollRef = useRef<HTMLElement | null>(null);

<PullToRefreshOverlay
  activeKey={route}
  getScroller={() => scrollRef.current}
  onRefresh={() => queryClient.invalidateQueries()}
  disabled={dialogOpen}
/>
<main ref={scrollRef} style={{ overscrollBehavior: "contain", WebkitOverflowScrolling: "touch" }}>
  {children}
</main>
```

`activeKey` reattaches listeners after navigation changes the active scroller. `onRefresh` may resolve or reject. The overlay prevents duplicate refreshes, shows a bounded success/error settle state, and then returns to idle. When `onRefresh` is omitted, App Template preserves its existing guarded full-page reload behavior.

## Interaction contract

- A touch must begin inside the designated scroller while `scrollTop <= 0.5`.
- The first clear horizontal intent cancels; normal desktop wheel/mouse behavior is untouched.
- Raw downward distance receives `0.5` resistance, caps at `120px`, and commits at `70px` resisted distance.
- Releasing below threshold or receiving `touchcancel` resets without refreshing.
- Scrolling away from the top mid-gesture cancels safely.
- Refreshing is single-flight. Both resolved and rejected promises visibly settle, then reset.
- Every touch, media-query, and timer listener is removed when the surface changes or unmounts.

## Keep standard

Keep top-of-scroll eligibility, intent detection, resistance/cap/threshold behavior, release and cancellation rules, duplicate suppression, teardown, and failure recovery consistent. Keep the polite screen-reader status separate from the decorative indicator. Honor `prefers-reduced-motion`, preserve 44px app controls beneath it, use safe-area placement, and disable the gesture whenever a modal, cropper, viewer, drawer, or other overlay owns touch.

Use a real scrolling element rather than `document`. Add `overscroll-behavior: contain` to avoid chaining into the page. On iOS, retain `-webkit-overflow-scrolling: touch` and test beneath the top safe area. Do not add mouse or wheel interception: pull-to-refresh is a touch enhancement, not a desktop scrolling replacement.

## Customize here

Apps own the `onRefresh` work (query invalidation, data fetch, route-aware reload), copy, success/error wording, settle duration, analytics, and cache/service-worker policy. The indicator’s icon, colors, radius, and elevation may match the destination app as long as light/dark contrast and the non-layout-shifting overlay remain intact.

## Testing

Focused helper and source-contract coverage lives in `test/pull-to-refresh.test.tsx`; explorer registration and clone-boundary wiring live in `test/standard-library.test.ts`. Test at least one real iOS-sized viewport because browser rubber-banding cannot be faithfully represented by a DOM-only runner.
