# Modal

A copy-first application dialog with a visible title, top-right close control, optional primary and secondary actions, and a body that is the **only** scrolling region. The shell sizes to short content and caps itself inside the viewport and safe areas when content grows.

Canonical source: [`client/src/app-modal.tsx`](../../../client/src/app-modal.tsx), composed on [`client/src/modal-shell.tsx`](../../../client/src/modal-shell.tsx).

## Minimal usage

```tsx
<AppModal
  open={open}
  title="Archive note?"
  onClose={() => setOpen(false)}
  secondaryAction={{ label: "Cancel", onClick: () => setOpen(false) }}
  primaryAction={{ label: "Archive", onClick: archiveNote }}
>
  <p>You can restore it later from History.</p>
</AppModal>
```

## Props

| Prop | Meaning |
| --- | --- |
| `open` | Mounts the modal when true. |
| `title` | Required visible and accessible dialog title. |
| `onClose` | Close-button, Escape, and optional backdrop callback. |
| `children` | Body content; this region alone scrolls. |
| `primaryAction` / `secondaryAction` | Optional `{ label, onClick, disabled?, busy?, busyLabel? }`. The footer is omitted when both are absent. |
| `maxWidth` | Visual width cap; defaults to 520px. |
| `closeOnBackdrop` | Defaults true; turn off for destructive or irreversible flows. |
| `z` | Stack level; defaults above the template's shared controls. |

## Keep standard

- Preserve `ModalShell` focus trapping, focus return, scroll lock, Escape handling, and topmost-dialog semantics.
- Keep the visible title and 44px close/action targets.
- Keep header and footer fixed; only `data-app-modal-body` may scroll.
- Preserve the full-screen overlay, outer safe-area margin, `100dvh` height cap, iOS momentum scrolling, and contained overscroll.
- Keep secondary before primary in reading order and keep both actions in one horizontal row at every viewport size. On narrow screens, present actions share the available width; on wider screens, controls remain compact and end-aligned.

## Customize here

Adapt color tokens, radius, spacing, width, copy, icons, and button treatment to the app. Do not copy the launcher's visual styling blindly; the behavior contract matters more than identical paint.

## Accessibility, mobile, and dark mode

`ModalShell` provides dialog semantics and associates the visible heading through `aria-labelledby`. Busy actions are disabled and expose `aria-busy`. Styling uses app theme tokens, so verify contrast in both themes. Test short and long content on a narrow iOS viewport and with reduced motion.

Regression coverage: `test/app-modal.test.tsx`, `test/standard-library.test.ts`, `test/feedback-ui-pattern.test.ts`, and `test/new-app-clone.test.sh`.
