# 8. Mobile, PWA, and Icons

A web app is not complete because it looks right in a desktop browser.

## Mobile layout

Check at minimum:

- narrow portrait phone;
- larger phone;
- tablet portrait and landscape if relevant;
- virtual keyboard open;
- long labels and error messages;
- safe-area insets;
- touch target sizes;
- scroll containers and modals;
- light and dark modes;
- slow/offline conditions if promised.

Avoid layout shift from temporary banners, loading indicators, and install prompts. Keep critical controls reachable without accidental overlap.

## Install gates

An install prompt should never weaken authentication or authorization. A manual-verification bypass, if used, must suppress only the install interstitial.

Document the exact bypass and its limited purpose. Do not let a generic “skip” parameter bypass login, role checks, or data boundaries.

Mandatory install experiences are usually high-friction; add them only when the product actually requires installation.

## All icon surfaces

An icon/logo change is one coordinated release. Search and update every surface:

- in-app/header logo;
- browser favicon;
- Apple touch icon;
- Android/PWA icons;
- web app manifest name, icons, theme, and background colors;
- masked/monochrome icon variants where used;
- duplicate source and build-public icon directories;
- social/share preview images if part of the product.

Then verify the deployed HTML, manifest, and asset URLs.

## PWA manifest

Review:

- `name` and `short_name`;
- start URL and scope;
- display mode;
- theme/background colors in light and dark contexts;
- icon dimensions, MIME types, and purpose;
- version/cache behavior;
- app identity matching the page.

## Service worker and caching

Caching can make a successful deployment appear stale. Record:

- what is precached;
- runtime cache rules;
- update strategy;
- how old clients are prompted or refreshed;
- offline fallback behavior;
- how to invalidate a broken asset;
- whether data APIs are ever cached.

Do not cache authenticated or private responses in a shared cache.

## iOS home-screen caching

iOS can retain old home-screen icons aggressively. Even after live assets are correct, the user may need to delete and re-add the home-screen app. State that as a client-cache limitation, not proof the deployment failed.

## Live verification

After deployment:

1. fetch the live HTML and confirm icon/manifest references;
2. fetch each referenced asset and confirm status, content type, and expected dimensions;
3. inspect the manifest from production;
4. open on real mobile hardware where the experience matters;
5. test install/update behavior;
6. verify authentication is unchanged with and without any install bypass;
7. note platform cache caveats.

## Accessibility

Include:

- keyboard navigation;
- visible focus;
- semantic controls;
- labels and descriptions;
- color contrast in every theme;
- reduced motion where appropriate;
- screen-reader-friendly status updates;
- error messages associated with fields.

A visually attractive PWA can still be unusable if modals trap scrolling, buttons vanish in dark mode, or state changes are conveyed only by color.
