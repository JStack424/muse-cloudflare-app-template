# Activity Feed

Copy `client/src/activity-feed.tsx` into an app to present a chronological stream of actions without coupling the UI to an API, event vocabulary, routing system, or read-state store.

## Minimal usage

```tsx
<ActivityFeed
  items={activityItems}
  pageState={hasNextPage ? "more" : "end"}
  onLoadMore={hasNextPage ? loadNextPage : undefined}
/>
```

Each `ActivityItem` has a stable `id`, `actor`, plain-language `action`, optional `target`, and `timestamp`. Optional fields add a group label, metadata strings, image media, unread/emphasized treatment, and either an `href` or `onActivate`. Prefer `href` for real navigation so browser behavior remains native. Map app-specific events into this presentation shape before rendering; keep fetching, cursors, routing policy, analytics, persistence, and read-state mutations in the parent.

`ActivityFeed` renders semantic ordered lists and `<time dateTime>` values. Its visible timestamp is concise and relative for recent events; the exact localized date and time remains available in the title and accessible label. Pass a stable `now` in snapshots/tests. Invalid timestamps safely fall back to the Unix epoch instead of breaking rendering.

Avatar initials and reserved image geometry keep rows stable when images fail. Media failures retain the supplied alt description and show a readable fallback. Loading skeletons, the empty state, and the loading-more/end row are cohesive states of the same component; they do not start network requests.

## Keep standard

- Stable item IDs, semantic ordered lists, machine-readable times, and readable absolute-time disclosure.
- Native links and buttons for activation; inert rows stay out of the tab order. Do not add custom Enter/Space handlers that duplicate native activation.
- Unread meaning expressed with both text and visual emphasis, visible focus rings, 44px actor/action geometry, narrow-screen wrapping, and reduced-motion handling.
- Avatar/media fallback behavior and reserved geometry that prevents layout shift.
- Presentation-only boundaries: no fetching, storage, routing decisions, event-to-copy mapping, or pagination cursor logic.

## Customize here

- Actor/action/target copy, event vocabulary, grouping labels, metadata chips, empty-state wording, and load-more wording.
- Colors, spacing, radius, media aspect ratio, and how strongly unread or emphasized rows appear, while preserving contrast and focus visibility.
- Parent composition: query hooks, cursor state, deep-link destinations, unread persistence, and event normalization.
- Whether a product uses grouped sections, media, metadata, or pagination at all.

## Data and state notes

Use serializable timestamps from your API, then map actors and actions into `ActivityItem[]`. Keep action text human-readable and avoid assembling punctuation in CSS. `loading` is for the initial skeleton; `pageState="loading"` is for an already-populated feed fetching its next page. `pageState="more"` only enables the button when `onLoadMore` exists. Image URLs are rendered as provided and never fetched by component code beyond the browser’s normal `<img>` behavior.
