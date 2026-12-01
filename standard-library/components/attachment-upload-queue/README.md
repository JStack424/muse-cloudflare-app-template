# Attachment Upload Queue

A copy-first attachment picker and queue for apps that need local previews, bounded validation, visible progress, cancellation, retry, and honest partial-failure messaging. The reusable source is [`client/src/attachment-upload-queue.tsx`](../../../client/src/attachment-upload-queue.tsx); its pure state and validation model is [`client/src/attachment-upload-state.ts`](../../../client/src/attachment-upload-state.ts).

This component does **not** know an endpoint, auth scheme, storage provider, retry policy, or app-specific metadata. The app injects a Promise-based uploader with an `AbortSignal` and bounded progress callback.

## Minimal usage

```tsx
<AttachmentUploadQueue
  accept="image/*,.pdf"
  limits={{
    accept: ["image/*", ".pdf"],
    maxFiles: 6,
    maxFileBytes: 10 * 1024 * 1024,
    maxTotalBytes: 30 * 1024 * 1024,
  }}
  uploader={(file, { signal, onProgress }) =>
    uploadAttachment(file, { signal, onProgress })
  }
  onUploaded={(item, result) => saveReference(item.id, result)}
/>
```

The `accept` input hint and `limits.accept` validation should agree. Native pickers may still return unexpected files, so validation remains authoritative. Keep `multiple` enabled for a queue or disable it for a single attachment. Mobile browsers use the same native input to offer camera/photo-library choices when the `accept` rules permit them; use a separate `capture`-configured wrapper only when your app intentionally wants camera-first behavior.

## Uploader contract

`uploader(file, { signal, onProgress })` must reject on failure, stop work when `signal` aborts, and call `onProgress` with any finite value—the queue clamps it to 0–1. Successful results are passed to `onUploaded`; the queue does not persist them. An attempt token ignores late progress or completion from a canceled or retried operation. Retry is manual by default, keeping cost and policy visible.

Validation happens before previews or upload work. Duplicate identity is `name + size + lastModified + type`. Accepted local images receive object URLs only below `maxPreviewBytes`; every URL is revoked on removal or unmount. Keep limits conservative because selected `File` objects and decoded image previews consume browser memory.

## Accessibility and mobile

- Keep the native file input available behind a visible, keyboard-operable label; drag/drop is progressive enhancement, never the only path.
- Only intercept drag events that contain files so page gestures and text dragging keep working.
- Preserve 44px controls, visible focus, filename text, progress labels, an `aria-live` aggregate, and per-item `role="alert"` errors.
- Keep preview dimensions reserved to prevent layout shift; non-images use a filename/type fallback.
- Test narrow phones, iOS photo-library selection, dark mode, reduced motion, large filenames, VoiceOver/TalkBack, cancel during progress, and partial failure.

## Keep standard

- Validate type, count, per-file bytes, total bytes, empties, and duplicates before allocating preview/upload work.
- Explicit `queued → uploading → succeeded | failed | canceled` transitions with normalized progress and stale-result suppression.
- Removal only when an item is not uploading; cancellation aborts first; retry creates a fresh attempt.
- Honest aggregate copy that preserves successful siblings when others fail or cancel.
- Object-URL cleanup, bounded previews, dependency-light source, and no hidden network or persistence behavior.

## Customize here

- Accepted file types, count/byte limits, and image preview ceiling.
- Uploader endpoint, request shape, authentication, server response, app metadata, concurrency, and retry policy.
- Labels, icons, card styling, thumbnail shape, queue placement, and post-success behavior.
- Persistence or background upload belongs outside this component; if added, define storage quotas and recovery semantics explicitly.

## Testing

Run `bun test test/attachment-upload-queue.test.ts test/standard-library.test.ts`. Coverage locks validation boundaries, duplicate identity, deterministic state transitions, progress clamping, stale completion suppression, retry/cancel/removal rules, partial-failure summaries, accessible input/drop semantics, object-URL cleanup source, explorer registration, and no-network demo boundaries.
