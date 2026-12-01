# Version Update Toast

A controlled, copy-first update notice for apps that can detect a newer deployed client. It works with an API response header, websocket event, periodic version check, or service worker because detection is deliberately outside the visual component.

## Copy this file

- `client/src/version-update-toast.tsx`
- `client/src/version-update-toast-integration.tsx` when using the template response-header signal
- The `.version-update-toast` / `.version-update-spinner` rules and reduced-motion overrides from `client/src/theme.css`

The file includes `VersionUpdateToast` (portable presentation), URL helpers, and `AppVersionUpdateToast` (the template's optional response-header integration).

## Minimal usage

```tsx
const [updateReady, setUpdateReady] = useState(false);

<VersionUpdateToast
  visible={updateReady}
  appTitle="Field Notes"
  onDismiss={() => setUpdateReady(false)}
  onRefresh={() => location.replace(cacheBustedVersionUrl(location.href))}
/>
```

`visible`, `onDismiss`, and `onRefresh` are the complete required contract. No service worker is required. For the included API client, `AppVersionUpdateToast` subscribes to `onUpdateAvailable`, whose state is set when an `x-app-version` response header differs from the loaded `APP_VERSION`. A service worker can instead set the same application state from `updatefound`, `controllerchange`, or an app-specific message.

## Keep standard

- Controlled visibility and app-owned detection; the visual component never polls, fetches, or assumes a service worker.
- A polite, atomic live region with an explicit accessible update label and separate busy status.
- At least 44px keyboard/touch controls, visible focus, labeled dismiss, and disabled actions after refresh commits.
- Duplicate-refresh protection and a paint delay before navigation so busy feedback is perceivable.
- Cache marker replacement (never accumulation), preservation of pathname/query/hash, and marker cleanup with `history.replaceState` after boot.
- Subscription cleanup, safe fallbacks when history/storage/navigation APIs are restricted, and session-only dismissal.
- Safe-area placement, non-blocking stacking below dialogs, readable token-based light/dark contrast, narrow-screen wrapping, and reduced-motion behavior.

## Customize here

- Event source: API header, push event, websocket, release manifest, or service worker.
- App title, message length, refresh/busy labels, top/bottom placement, iconography, colors, and elevation.
- Analytics around show, dismiss, or refresh. Keep analytics outside the reusable component.
- Whether a future mismatch may reopen a dismissed notice. The template does; it does not persist dismissal across visits.
- Navigation strategy after refresh. `cacheBustedVersionUrl` is the safe default for cached PWA shells.

## Integration notes

Render the toast near the app root, outside modal containers. Its `z-[70]` layer stays above ordinary content while standard dialogs use higher layers. When a service worker controls the app, wait for your chosen readiness signal before setting `visible`; the component does not call `skipWaiting` or reload automatically. If the app has unsaved work, make `onRefresh` save or confirm before replacing the document.

Focused behavior coverage lives in `test/version-update-toast.test.tsx`; catalog, explorer context, docs, and generated-clone boundaries are covered by `test/standard-library.test.ts` and `test/new-app-clone.test.sh`.
