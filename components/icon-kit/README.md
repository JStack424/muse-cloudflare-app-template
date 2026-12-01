# icon-kit

**What it is.** The app-icon rule plus a starter asset set. An icon change is an **all-entry-point change**: if ANY surface keeps the old icon, the change didn't happen.

## The checklist (every surface, one deploy)

- [ ] `client/public/icons/` — apple-touch-icon.png, favicon-16.png, favicon-32.png, favicon.ico, icon-192.png, icon-512.png
- [ ] Duplicate bundled copies — template apps ALSO ship `client/icons/` (same six files). Update BOTH dirs.
- [ ] `client/public/manifest.webmanifest` — icons array (192/512/apple-touch) + `name`, `short_name`, `theme_color`, `background_color`
- [ ] Header logo — `<img src="/icons/icon-192.png">` in App.tsx, with the initials fallback
- [ ] Verify the live site: `/manifest.webmanifest` JSON + a fetched PNG from both icon paths 200; if anything 404s or serves the old image, redeploy
- [ ] iOS home-screen icons cache hard — after changing, tell the user: remove the home-screen shortcut and re-add to see the new icon

## Assets

- `icons/` — the six starter PNGs/ICO from app-template (generic blue rounded square). Replace per app; keep sizes: 192, 512 (maskable), 180 apple-touch, 16/32/ico favicons.
- `manifest.webmanifest` — starter manifest (rewrite `name`/`short_name`/colors per app).

**1-line test:** `for f in icon-192.png icon-512.png apple-touch-icon.png favicon.ico; do curl -sf https://<app>.workers.dev/icons/$f -o /dev/null && echo "ok $f"; done` — all four must fetch 200 identically from both `client/public/icons/` and `client/icons/` after build.
