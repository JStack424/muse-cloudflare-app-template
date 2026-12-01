# 2. Clean-Machine Setup

## 1. Complete project intake

Before choosing tools, answer:

- Who owns the account and production resources?
- Is the app public, private, or limited to a small trusted group?
- What data is sensitive?
- What must work offline or as a PWA?
- How many active and idle/open users are plausible?
- What failures are acceptable?
- Is free-tier operation a requirement or merely a preference?
- Who deploys and who can roll back?

Use `templates/project-intake.md`.

## 2. Inventory the machine and Muse

Have Muse report, without changing anything:

- operating system and architecture;
- Git version;
- runtime and package-manager versions;
- Wrangler availability and version;
- secure credential-storage options;
- browser/live-site testing ability;
- background scheduling or hook capabilities;
- repository and cloud access already present.

Different Muse environments may expose different APIs. Map the workflow to actual capabilities instead of assuming identical tool names.

## 3. Establish account ownership

Create or use a Cloudflare account owned by the recipient or their organization. For collaborators, prefer separate human identities and scoped permissions over sharing one login.

Use least privilege:

- metadata read-only for viewing metrics;
- content read-only for code/data review;
- editor for existing-resource deployment;
- admin only when resource creation/deletion is needed.

Automation should use scoped API tokens rather than a global key. Re-check current Cloudflare permission options before provisioning.

## 4. Store credentials securely

Use Muse’s secure credential mechanism, an approved CI secret store, or Cloudflare’s supported authentication flow. Keep only a reference to where the credential lives.

Never write credential values into:

- source or Git history;
- `.env` files intended for sharing;
- documentation;
- chat or email;
- screenshots;
- logs or deployment journals;
- ZIP packages.

Separate browser-visible public configuration from server-only secrets. A client key that must be visible should still be restricted by allowed origins, APIs, and quota where supported.

## 5. Create the project and Git history

```bash
mkdir my-app
cd my-app
git init
git branch -M main
```

Then add a deliberate `.gitignore`, pin dependencies, create a lockfile, and make the first commit before cloud provisioning.

Do not copy a source template’s `.git` directory. Do not copy ignored files or working-tree dirt. A starter should be a reviewed snapshot with a fresh history.

## 6. Pin tools

Avoid floating versions such as `latest` in a reproducible handoff. Pin the runtime, package manager, framework, and Wrangler version. Commit the lockfile.

Record the version policy in the project README:

- exact version for deployment tools;
- how upgrades are tested;
- who approves upgrades;
- rollback if an upgrade breaks local or production behavior.

## 7. Bind fresh resources

Create recipient-owned names for Workers, D1 databases, R2 buckets, Durable Object namespaces, and routes. Replace every placeholder.

Before first deployment, check that a copied configuration does not still point at the starter’s database or account. Compare resource IDs and names deliberately.

Shared-table prefixes can organize one database but are not a permissions boundary. Use separate databases or accounts when blast radius or privacy matters.

## 8. Keep local development from weakening production

Any development bypass must require an explicit local-only flag and must be impossible in ordinary production configuration. Production should fail closed when authentication configuration is missing or malformed.

Do not use a special username, query parameter, or display name as an admin bypass.

## 9. Build the canonical deployment path

Before first launch, create one command or script that:

1. confirms the intended repository and branch;
2. refuses unexpected dirty work;
3. runs typechecking and tests;
4. builds the production client/assets;
5. runs idempotent schema checks when needed;
6. records the source version;
7. deploys;
8. performs live smoke and security checks;
9. records the deployed version and rollback target.

See `templates/deploy-wrapper.example.sh`.

## 10. Rehearse recovery

On a disposable app or test environment, practice:

- identifying the live version;
- rolling back to a known deployment or commit;
- restoring data from a verified export when applicable;
- handling a failed schema change;
- continuing from a clean checkpoint on another machine.

A backup that has never been inspected or restored is only a hope.

## 11. Launch and verify

Verify the actual site, not only local tests:

- root HTML and assets;
- expected app identity/version;
- unauthenticated rejection;
- authenticated path;
- database/table/bucket bindings;
- mobile layout and PWA behavior;
- offline and retry behavior if promised;
- clear user-visible errors;
- production capacity soon after launch.

## Durable operator inventory

Complete `templates/operator-inventory.md` without including secret values. It should be enough for the owner’s Muse to resume from a clean machine.
