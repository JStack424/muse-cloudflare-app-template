# Fullscreen Media Viewer

A copy-first, image-focused lightbox with full-viewport containment, captions, safe dismissal, optional previous/next navigation, and touch-friendly swipe paging. The reusable source is [`client/src/fullscreen-media-viewer.tsx`](../../../client/src/fullscreen-media-viewer.tsx). It owns presentation and interaction only; galleries, fetching, analytics, authorization, and deep-link state stay in the app.

## Minimal usage

```tsx
const [active, setActive] = useState<number | null>(null);
const items = photos.map(photo => ({
  src: photo.displayUrl,
  alt: photo.alt,
  title: photo.title,
  caption: photo.caption,
  metadata: <time dateTime={photo.takenAt}>{formatDate(photo.takenAt)}</time>,
}));

{active !== null && <FullscreenMediaViewer
  items={items}
  index={active}
  onIndexChange={setActive}
  onClose={() => setActive(null)}
/>}
```

`index` is controlled. Set `navigation={false}` for a single-item viewer. `wrap={false}` clamps navigation and disables the relevant edge button; wrapping is the default. Empty `items` renders nothing. The item contract accepts `src`, meaningful `alt`, and optional `title`, `caption`, or React `metadata`.

## Keep standard

- Preserve modal semantics, visible close control, Escape dismissal, trapped focus, focus return, and background scroll locking.
- Keep meaningful image alternatives, polite position/loading status, actionable error fallback, and 44px keyboard-visible controls.
- Keep media contained without cropping. Reserve a stable full stage while images load so controls and captions do not jump.
- Preserve all four safe-area edges, `100dvh`, bounded caption scrolling, dark-overlay contrast, and reduced-motion handling.
- Horizontal swipe must clearly beat vertical movement, must ignore nested controls, and must clean up on pointer cancel/lost capture. Keep `pinch-zoom` available rather than blocking browser zoom.
- Keep navigation policy explicit: controlled index plus deliberate wrap or clamp behavior.

## Customize here

Change color tokens, gradients, radii, icons, wording, caption composition, metadata content, and transition styling. Apps decide how media records are fetched, cached, authorized, preloaded, or deep-linked. If you add video, downloads, sharing, zoom controls, or gesture recognizers, preserve the same focus, dismissal, safe-area, and nested-control boundaries.

## Media and loading guidance

Supply display-sized sources and let the browser cache adjacent items; the component intentionally does not fan out or preload an unbounded collection. If an app preloads, bound it to the previous/current/next items. Remote sources must allow normal browser image loading. Broken media shows a readable fallback while retaining title, caption, and metadata.

Regression coverage: `test/fullscreen-media-viewer.test.tsx`, `test/standard-library.test.ts`, and `test/new-app-clone.test.sh`.
