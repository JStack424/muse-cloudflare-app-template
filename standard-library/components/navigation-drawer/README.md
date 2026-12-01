# Navigation Drawer

A controlled, copy-first modal navigation shell with a dependable button path and an optional touch/pen edge-swipe adapter. The app owns routes, menu data, authentication, analytics, and the `open` state.

## Copy these files

- `client/src/navigation-drawer.tsx`
- `client/src/navigation-drawer-swipe.ts`

## Minimal usage

```tsx
const rootRef = useRef<HTMLElement>(null);
const [open, setOpen] = useState(false);
const dragProgress = useNavigationDrawerSwipe({
  rootRef,
  side: "left",
  disabled: open,
  open,
  onOpen: () => setOpen(true),
});

<main ref={rootRef}>{/* app */}</main>
<button type="button" onClick={() => setOpen(true)}>Menu</button>
<NavigationDrawer
  open={open}
  dragProgress={dragProgress}
  onClose={() => setOpen(false)}
  items={items}
  activeId={route}
  onNavigate={navigate}
/>
```

The visible button is the primary, universal entry point. The gesture is an enhancement for touch and pen input. It deliberately leaves the outer 24px to the browser so iOS back navigation remains available. A swipe starts only from a noninteractive target in the activation strip, waits for horizontal intent, rejects vertical motion, and settles using bounded distance/velocity rules. `pointercancel`, lost capture, resize, disable, and unmount all clear transient state.

## Keep standard

- Controlled `open`, `onClose`, `activeId`, and `onNavigate` boundaries; route changes stay outside the component.
- Modal dialog name, initial focus, focus containment, Escape/backdrop/close-button dismissal, focus return, body scroll lock, and cleanup.
- `aria-current="page"`, disabled-item semantics, at least 44px controls, and a normal button path for keyboard and screen-reader users.
- Browser-reserved physical edge, interactive/nested-control exclusion, horizontal intent lock, bounded progress with mild over-travel resistance, and deterministic distance/velocity settle.
- Safe-area top/bottom padding, independently scrolling menu content, overscroll containment, readable dark-mode tokens, and stable overlay layering.
- Reduced-motion mode removes nonessential transitions; it does not remove controls or state feedback.

## Customize here

- Left/right side and width (keep enough viewport visible for orientation and dismissal).
- Menu records, labels, descriptions, icons, grouping, footer content, and app-specific navigation callback.
- Surface colors, border, radius, elevation, and motion curve using the destination app's tokens.
- Whether edge swipe is enabled. Disable it where a canvas, map, cropper, or competing horizontal gesture owns that region.
- `backgroundRef` may point to the app content sibling when you want the component to apply `inert` and `aria-hidden`; do not point it at an ancestor containing the drawer.

## Behavior notes

The drawer does not fetch, persist, or inspect routes. It never suppresses zoom and does not install listeners beyond the supplied root. The swipe adapter ignores buttons, links, form controls, editable content, and anything marked `data-drawer-swipe-ignore`. Page scrolling remains available until horizontal intent wins. Dark mode is inherited from the app's `--surface`, `--bg`, `--text`, `--dim`, `--border`, `--accent`, and `--accent-soft` tokens.

Focused coverage lives in `test/navigation-drawer-swipe.test.ts` and `test/navigation-drawer.test.tsx`; the launcher catalog and clone-stripping boundary are covered by `test/standard-library.test.ts`.
