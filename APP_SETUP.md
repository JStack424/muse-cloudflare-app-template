# App setup

This document records app-specific product decisions selected when the app was created. It is durable project policy, not starter copy. Read it before planning or applying app-wide or fleet-wide changes.

- Access mode: **shared**
- Home Screen install prompt: **on**

The whole app is passphrase-gated. Invited collaborators are peers and may use the app controls after signing in.

## Install-prompt invariant

The human-readable choice above and `showInstallPrompt` in `app.config.json` are the durable sources of truth. Fleet-wide work may improve the install-prompt implementation only when this app's choice is **on**. It must never turn an **off** choice on, add an install gate to this app, or treat a fleet standard as permission to change the choice. Only a later user request explicitly targeting this app may change it.

These choices were selected in App Template and applied deterministically by `scripts/bootstrap.sh`. Preserve them unless the user explicitly asks to change this app's setup. If this document and `app.config.json` ever disagree, do not enable the feature; stop and reconcile the mismatch first.
