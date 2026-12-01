# Retheming a clone

`theme.css` is the default visual identity and the public semantic contract for colors, type, radii, shadows, and motion. Optional selectable palettes live in `themes/` and override only the color values under a stable `:root[data-app-theme="…"]` selector.

- `index.css` is the single imported entry point and controls stylesheet order. Import each palette sheet once there.
- `theme-registry.ts` is the typed list of allowed ids, labels, preview swatches, and the configured default.
- `theme-preference.ts` validates ids, applies the palette before React mounts, stores one versioned local preference defensively, and synchronizes tabs.
- `theme-picker.tsx` is the reusable accessible control. Apps decide where it belongs; clones do not gain forced global theme chrome.
- `base.css` owns browser, safe-area, accessibility, scrolling, and reduced-motion behavior. These are product contracts, not branding.
- `components.css` owns reusable appearance recipes. Component JSX may keep layout utilities and dynamic state, but must use semantic variables or `.ui-*` recipes for appearance. Do not add brand hex colors to TSX.

## Add a palette

1. Copy one sheet in `themes/`, choose a unique lowercase id, and update its selector.
2. Supply every color token in both light and `prefers-color-scheme: dark` blocks: background/surfaces, text/dim values, border, accent/soft/on-accent, focus ring, critical/warning/success, planning/handoff, overlays, and both shadows.
3. Import the sheet in `index.css` and register it once in `theme-registry.ts`.
4. Check readable contrast, visible focus, 44px picker targets, modal/status/feedback controls, reload persistence, cross-tab sync, and both OS color modes.
5. Recheck that ordinary and `?skipInstall=1` flows preserve the app's configured install and authentication gates.

Unknown, stale, or removed stored ids always fall back to `DEFAULT_APP_THEME`. Storage failures leave the current page usable. Palette choice is local presentation state only and must never change authentication, install policy, or server data.
