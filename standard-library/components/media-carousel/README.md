# Media Carousel

A dependency-light, controlled image carousel for galleries, feature stories, and home-page highlights. The component reserves its frame before media loads, supports mouse/keyboard/touch paging, and keeps persistence and administration in the parent app.

Canonical source: [`client/src/media-carousel.tsx`](../../../client/src/media-carousel.tsx)  
Focused coverage: [`test/media-carousel.test.tsx`](../../../test/media-carousel.test.tsx)

## Minimal usage

```tsx
const [activeId, setActiveId] = useState("welcome");

<MediaCarousel
  label="Trip highlights"
  items={[
    { id: "welcome", src: "/welcome.jpg", alt: "Friends at the trailhead", caption: "Day one" },
    { id: "lake", src: "/lake.jpg", alt: "Blue lake below the ridge" },
  ]}
  activeId={activeId}
  onActiveIdChange={setActiveId}
  autoplayMs={5000}
/>
```

`activeId` is controlled and should be a stable item ID, not an array position. If the active item is removed or the list is reordered, the component asks the parent to select the first remaining item. Empty and single-item collections are valid. `fit` is `cover` or `contain`; `aspectRatio` is any CSS aspect-ratio value. Autoplay is optional, requires at least 1000 ms, and stops for one item.

## Keep standard

- Preserve the reserved aspect-ratio frame, explicit loading state, recoverable error state, useful `alt` text, and retry action. These prevent layout shifts and dead ends.
- Keep controlled stable-ID paging, no duplicate edge callback when looping is off, and active-item normalization after list changes.
- Preserve the region/carousel semantics, announced **Item N of M** status, real 44px buttons, visible focus, Arrow Left/Right plus Home/End navigation, and ordinary Tab flow.
- Keep horizontal-distance and directional-dominance swipe thresholds, `touch-action: pan-y`, pointer-cancel cleanup, interactive-child exclusion, and post-swipe click suppression. Vertical page scrolling must remain available.
- Keep autoplay paused while the document is hidden, reduced motion is requested, focus is inside, a mouse hovers, or a pointer gesture is active. Manual paging resets its timer; item and prop changes clean up old timers.
- Preload only the active slide's immediate neighbors. Loop boundaries are deduplicated; the full collection is never fetched eagerly.
- Preserve mobile safe-area offsets and readable light/dark theme-token contrast.

## Customize here

- Image content, captions, metadata, labels, aspect ratio, `contain`/`cover`, timing, looping, colors, radii, shadows, and control icons.
- Parent-owned URL state, analytics, persistence, deep links, data fetching, and selection policy.
- App-specific overlays or actions, provided they do not steal swipe gestures or hide accessible controls.

## Boundaries

The component does not fetch collection data, upload or edit artwork, crop images, administer galleries, or store state. Those belong in app-specific code. A browser loads the active image normally; neighbor preloading uses at most two temporary `Image` objects. Set `reducedMotion` only for a local preview or when an app has already resolved its own motion preference—the default follows `prefers-reduced-motion`.
