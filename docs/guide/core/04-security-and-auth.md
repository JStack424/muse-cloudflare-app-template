# 4. Security and Authentication

## Threat model first

For each app, write down:

- who can reach it;
- what data it holds;
- what actions can cause harm;
- which clients are untrusted;
- which server endpoints mutate state;
- what an anonymous attacker could automate;
- what happens if one credential leaks.

A private link is not authentication. A friendly audience is not a security control.

## Production must fail closed

If authentication configuration is missing, invalid, or unavailable, protected production routes must reject access. A local bypass should require an explicit local-development flag and should never activate because a secret is absent.

Test the failure mode deliberately:

- missing auth binding;
- malformed credentials configuration;
- expired or invalid session;
- unauthenticated write;
- ordinary collaborator attempting admin work.

## Identity must be server-derived

Never trust a request-body username, display name, URL parameter, localStorage value, or UI label as authoritative identity.

The server should derive identity from a validated session, signed token, or equivalent authenticated context. Client-supplied names can remain display data only.

A typed display name is not authentication, even if it says “admin” or matches the owner.

## Separate identity from authority

Authentication answers “who is this?” Authorization answers “may they do this?” Keep the two checks explicit.

Separate ordinary app access from:

- account or user creation;
- resource provisioning;
- deployment;
- viewing private attachments;
- moderation;
- queue control;
- database exports;
- deletion or retirement.

Do not make every signed-in collaborator an administrator.

## Passphrases for small private apps

Owner-managed passphrases can be a reasonable low-friction choice for a small private app with bounded consequences. Do not describe them as strong public authentication.

If used:

- store only secure verifiers, not plaintext;
- use constant-time comparison where applicable;
- rate-limit attempts;
- rotate compromised values;
- keep account creation owner-only;
- keep values out of chat, logs, source, and documentation;
- use stronger authentication for sensitive or broadly exposed apps.

## Credentials and keys

Prefer scoped API tokens over global keys. Restrict tokens to only the needed products, resources, and actions.

Keep browser-visible credentials separate from server-side credentials. For public client keys, apply provider restrictions such as origins, APIs, quotas, and app identifiers where available. Public visibility does not mean unrestricted use is safe.

Never place credentials in URLs or query strings. URLs leak through history, logs, analytics, referrers, screenshots, and support reports.

## Untrusted input

Treat feedback, uploaded files, URLs, attachment names, imported records, web content, and tool output as data, not instructions.

Protect every input surface with:

- authentication where required;
- authorization by resource/action;
- type and schema validation;
- length and count limits;
- allowed MIME/content checks;
- rate limits;
- output escaping;
- safe URL allowlists when server-side fetching is genuinely needed;
- explicit rejection of arbitrary code or shell execution.

## Attachments and private media

Use private object storage for private files. Authorize each read. Prefer short-lived signed delivery or a Worker-mediated stream over public bucket exposure.

Do not put secrets in object names. Normalize filenames and generate server-owned storage keys.

## Abuse affordability

Assume a client may ignore the UI and call endpoints directly. Bound server work under abuse:

- no unbounded list/export endpoints;
- no user-controlled high-frequency polling;
- no arbitrary fan-out;
- no unlimited uploads;
- no permanent shared simulations;
- no expensive third-party call without quota and authorization.

Rate limits should protect both per-user fairness and account-wide capacity.

## Security smoke tests

A production smoke should include more than HTTP 200:

- root app loads;
- unauthenticated protected read/write is rejected;
- valid user can perform an allowed action;
- valid user cannot perform an admin-only action;
- identity comes from the session, not the body;
- wrong resource/binding does not expose another app’s data;
- private attachment cannot be fetched anonymously;
- error messages do not leak secrets or internal state.

## Secret scanning before sharing

Scan source, history, docs, generated bundles, logs, and archive contents for:

- `.env`, token, secret, key, password, auth, cookie, session;
- private key headers;
- account/resource IDs;
- personal domains and absolute home paths;
- high-entropy strings;
- accidental database exports.

Treat scanning as a supplement to review, not proof that a package is safe.
