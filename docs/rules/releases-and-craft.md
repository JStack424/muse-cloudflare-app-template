# Releases and craft

## Git from day one

Always initialize a git repo at the start of every coding project. Commit as work progresses, and always commit before any deploy or major change. The deploy pipeline refuses to deploy source that is not fully committed.

## Changelogs list public versions only

Never add changelog entries for local test candidates. A changelog gets an entry only when a version becomes public. When a public release folds in changes developed across unpublished candidates, summarize that whole public delta inside the public version's own entry instead of keeping separate candidate entries.

## Icons: every surface, one deploy

For any app icon/logo update, update EVERY icon surface in the same deploy: header/logo source, browser favicon, iOS `apple-touch-icon`, Android/PWA icons, manifest icons/name/theme, and every duplicate icon directory copied into the build. Search for icon refs before shipping, verify the live HTML/manifest/icon assets after deploy, and tell the owner iOS may need delete + re-add because home-screen icons cache hard.

## Google Maps only

Use Google Maps Platform for maps, places, search, directions, and geocoding — never OpenStreetMap/Overpass, and never add OSM as a fallback. If Google Maps is unavailable, show a clear error instead. Keep browser-visible Maps JavaScript credentials separate from server-side Places/Geocoding credentials, with appropriate restrictions, and never expose their values.

## Install gate

Every app must be installable — valid manifest (name, `display: standalone`), quality icons (including 192/512, maskable where supported), apple-touch-icon/favicon, and good standalone behavior — regardless of its install-gate choice. The gate decision (mandatory vs. none) follows the creation-time `showInstallPrompt` choice in `APP_SETUP.md` / `app.config.json`. When the install interstitial is enabled, it is mandatory: no X, Close, Cancel, Skip, backdrop, Escape, browser-back, gesture, persisted dismissal, or generic modal-shell close path. The URL parameter `?skipInstall=1` (or `&skipInstall=1`) is the only bypass, and it suppresses only the install interstitial — never auth or another gate. Apps created with the prompt off must have no install popup/gate at all and must open freely in a browser.

## Test ZIPs (when handing a build to someone to test live)

Include a clearly labeled bullet-list test plan in the same message as the ZIP. State the expected result for each item and the rollback version when relevant, so the package and test plan stay together. Every ZIP must use the canonical `{author}-{name}-{version}.zip` filename with no suffix.
