# Mandatory install gate with a browser-verification bypass

**Status:** canonical fleet contract
**Version:** 1.0.0
**Parameter:** `skipInstall=1`

Some apps intentionally require a person using a normal browser tab to add the app to their Home Screen before continuing. That gate should be truly mandatory for ordinary visitors, while browser-based verification still needs a reliable way to reach the real app for screenshots, visual inspection, and interaction testing.

## Standard behavior

When an app has an Add-to-Home-Screen or install interstitial:

- Show it on a normal non-standalone browser load unless the exact query parameter `skipInstall=1` is present.
- The ordinary gate is non-dismissible. It has no X, Close, Cancel, Skip, Continue anyway, or Not now control.
- Backdrop taps, Escape, browser-back routing, swipes, and generic modal-shell defaults must not close it.
- Declining or dismissing a browser-native install prompt does not unlock the app. Keep the app's own instructions visible.
- Do not save a dismissal flag in localStorage, sessionStorage, cookies, IndexedDB, or server state.
- Installed/standalone launches remain unaffected and do not show the gate.
- `skipInstall=1` suppresses only the install gate. It must not bypass passphrases, authentication, permissions, onboarding, feature gates, privacy controls, or any other behavior.
- Treat malformed or alternate values as absent. Only the exact value `1` bypasses the gate.
- Do not write the parameter into persistent app state, analytics, feedback records, or logs. It is a non-secret verification switch, not an identity signal.

If an app has no install gate, do not add one merely to adopt this component. Record the standard in its contributor guidance so a future gate uses the same contract.

## Verification URL

Use the app's normal HTTPS URL and append:

```text
?skipInstall=1
```

If the URL already has a query string, append:

```text
&skipInstall=1
```

Example:

```text
https://example.workers.dev/?skipInstall=1
```

The bypass is URL-scoped and non-persistent. Removing it or opening the ordinary URL restores the normal install gate.

## Integration

Copy `verification-bypass.ts` into the app's client source or fold the same exact predicate into its existing `a2hs.ts` / install-gate module:

```ts
const bypassInstallGate = hasInstallVerificationBypass(window.location.search);
const showInstallGate = !isStandalone && !bypassInstallGate;
```

Do not render the install dialog at all when the bypass is active. Hiding it only with CSS leaves focus traps, scroll locks, and click interception behind and defeats browser verification.

When the gate is active, render it through a modal shell configuration that has no close callback and explicitly disables backdrop and Escape closing. Verify the shell does not synthesize a title-bar X when `onClose` is absent.

Preserve unknown query parameters, including `skipInstall=1`, when app navigation rewrites the URL with `history.replaceState`. Never use it as authorization.

## Contributor memory

Every adopting repository records this in its root `AGENTS.md` (create the file if absent):

```markdown
## Browser verification and install gate

- For browser screenshots and manual verification, open the app with `?skipInstall=1` (or `&skipInstall=1` when another query parameter is already present). This suppresses only the Add-to-Home-Screen/install interstitial and must never bypass auth or any other gate.
- When the normal install interstitial is enabled, it is mandatory: no X, Close, Cancel, Skip, backdrop click, Escape key, browser-back route, or persisted dismissal. The URL parameter is the only bypass.
```

## Required tests

1. A non-standalone ordinary URL shows the install gate.
2. The gate exposes no dismiss/close/cancel/skip control in the DOM or accessibility tree.
3. X, backdrop click, Escape, swipe, and browser-back handling cannot dismiss it.
4. No dismissal marker is read from or written to browser/server storage.
5. `?skipInstall=1` prevents the gate from mounting and leaves the real app fully interactive for screenshots and browser verification.
6. `?skipInstall=0`, `?skipInstall=true`, casing variants, and malformed query strings do not bypass it.
7. Existing query parameters and deep links still work with `&skipInstall=1`.
8. Installed/standalone launches still bypass the gate naturally.
9. Authentication and every non-install gate remain enforced with `skipInstall=1`.
10. The root contributor guidance contains the exact verification URL practice.

## Customize here

Apps may customize install instructions, artwork, platform detection, and visual styling. They may choose not to show an install gate at all. They may not invent a second dismissal path or broaden the verification parameter beyond the install interstitial.
