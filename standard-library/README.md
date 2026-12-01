# Standard Library

This folder is the durable catalog for App Template's copy-first component library. It travels with every generated app. Components will be added incrementally as working source plus documentation, examples, and tests—not as a shared npm dependency.

The App Template launcher includes a launcher-only visual explorer for browsing these entries. Generated apps strip that explorer, but retain the component source and its notes so each app can copy, compose, and adapt the patterns locally.

## Entry contract

Each component gets a folder under `standard-library/components/<component-name>/` containing:

- `README.md` — purpose, usage, and boundaries;
- a live source implementation or a precise pointer to its canonical source under `client/src/`;
- a minimal copy/paste example;
- **Keep standard** — interaction, accessibility, state, data, and failure behavior that should remain consistent;
- **Customize here** — visual styling, copy, and composition intended to fit the destination app;
- tests or a pointer to the focused regression coverage.

Start from [`COMPONENT_TEMPLATE.md`](./COMPONENT_TEMPLATE.md). Repository-wide philosophy and contributor rules live in [`../AGENTS.md`](../AGENTS.md).

## Catalog

- [Owner-managed access](./components/owner-managed-access/README.md) — owner-only batch account creation with one-time credential handoff, rotation, revocation, and a hardened Worker/D1 contract.
- [Activity Feed](./components/activity-feed/README.md) — semantic activity entries with actors, timestamps, media and image fallbacks, unread emphasis, deep links, and complete loading/empty/pagination states.
- [Media Carousel](./components/media-carousel/README.md) — stable, accessible slides with bounded preloading, swipe paging, and optional autoplay.
- [Filter Chip Bar](./components/filter-chip-bar/README.md) — controlled single/multi-select filters with exclusive groups, counts, keyboard navigation, and phone-safe horizontal overflow.
- [Attachment Upload Queue](./components/attachment-upload-queue/README.md) — bounded file selection, previews, validation, progress, cancellation, retry, and partial-failure messaging.
- [Pull to Refresh](./components/pull-to-refresh/README.md) — top-only mobile refresh gesture with safe intent detection, async outcomes, and accessible status.
- [Modal](./components/modal/README.md) — accessible, mobile-safe dialog composition with fixed chrome, a scrolling body, and optional actions.
- [Combobox](./components/combobox/README.md) — accessible autocomplete with local or debounced async suggestions, keyboard navigation, and mobile-safe results.
- [Photo Cropper](./components/photo-cropper/README.md) — touch-first square/round cropping with bounded gestures and deterministic Blob output.
- [Fullscreen Media Viewer](./components/fullscreen-media-viewer/README.md) — accessible image lightbox with safe dismissal, captions, controlled paging, and bounded swipe navigation.
- [Navigation Drawer](./components/navigation-drawer/README.md) — controlled modal navigation with button access, safe edge gestures, focus management, and active-route semantics.
- [Version Update Toast](./components/version-update-toast/README.md) — polite, controlled update notice with guarded cache-busting refresh and service-worker-optional integration.
