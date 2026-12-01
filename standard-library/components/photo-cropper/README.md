# Photo Cropper

A dependency-light, touch-first image crop flow for avatars, profile photos, and square thumbnails. The reusable source is [`client/src/photo-cropper.tsx`](../../../client/src/photo-cropper.tsx). It accepts a local `Blob`/`File` or image URL and returns a deterministic `Blob`; it knows nothing about uploads, accounts, or app storage.

## Minimal usage

```tsx
const [file, setFile] = useState<File | null>(null);
{file && <PhotoCropper
  source={file}
  shape="round"
  outputSize={512}
  onCancel={() => setFile(null)}
  onUse={async ({ blob, width, height }) => {
    await uploadAvatar(blob); // your backend boundary
    console.log(width, height); // always 512 × 512 here
    setFile(null);
  }}
/>}
```

Props include `shape` (`square` or `round`), `outputSize` (clamped to 64–4096 px), `initialZoom`, `maxZoom`, `mimeType`, `quality`, external `busy`, and cancel/use actions. The default PNG output preserves a round crop's transparent corners; if an app chooses JPEG, document that its encoder cannot preserve transparency.

## Keep standard

- Crop geometry stays covered and bounded at every zoom. `photoCropSourceRect` is the single deterministic source-of-truth for preview/export coordinates.
- Drag, two-pointer pinch, and the labeled slider all work. Pointer cancel/lost-capture resets gesture baselines; pointer capture is best-effort for older iOS.
- Image decode and zero-size failures appear as an actionable alert. Object URLs are always revoked.
- Output width and height exactly match `outputSize`; generated object URLs belong to the consumer and must also be revoked.
- Cancel/backdrop/Escape and Use are disabled while rendering or while external `busy` is true. Loading is announced politely.
- Controls remain at least 44px, focus is visible, dialog content fits `100dvh`, footer respects safe areas, and colors use theme tokens. There are no required animations, so reduced-motion users do not receive gesture feedback that depends on motion.

## Customize here

Change the title, instructional copy, mask styling, radii, button treatment, and how the returned Blob is previewed or uploaded. Apps may choose a different output size, quality, MIME type, or allowed file policy. Keep product validation (file type/size), authorization, persistence, retries, and upload progress outside this component.

## Image ownership and CORS

Prefer `File`/`Blob` input from a file picker. A remote URL must permit canvas use from this origin; otherwise browser canvas security can reject export. Proxying arbitrary URLs is intentionally out of scope. The component decodes without network fallbacks and never uploads by itself.

## Tests

`test/photo-cropper.test.tsx` covers geometry, bounds, loading/error/busy semantics, controls, and cleanup. `test/standard-library.test.ts` covers explorer/docs wiring, and `test/new-app-clone.test.sh` proves the launcher playground/sample asset is removed while reusable source and documentation survive.
