# Incident and Recovery Runbook

## Immediate triage

1. **Stop amplification.** Pause new releases, recurring work, or the expensive feature if it is clearly safe to do so.
2. **Preserve state.** Do not reset, clean, stash, or redeploy yet.
3. **Record facts.** Time, affected host/account, visible symptom, live deployment version, recent releases.
4. **Determine scope.** One browser, one user, one app, one resource, or account-wide.
5. **Check provider state.** Status page, analytics, errors, quota/limit messages.
6. **Classify risk.** Security/privacy, data integrity, availability, capacity/cost, or presentation.

## Failed deployment

### Expected result

Establish whether production changed and preserve a clean recovery point.

### Steps

1. Read the deployment tool’s returned version/status.
2. Check the live version marker and critical route.
3. Compare the repository commit with the recorded release journal.
4. If production did not change, fix locally from the clean checkpoint.
5. If production changed partially or status is unknown, do not repeat blindly. Inspect provider deployment history.
6. Roll back only when the target is exact and schema/data compatibility is known.
7. Re-run canonical live smoke and security checks.

### Rollback

Use the last known deployed version or commit recorded in the journal. If a data migration occurred, evaluate data recovery separately.

## D1 row-read or quota spike

### Expected result

Identify the dominant query/cadence, stop unnecessary work, and confirm improvement with production analytics.

### Steps

1. Record the reset window and current totals.
2. Identify top operations/queries if available.
3. Inspect rows read per execution, execution count, and callers.
4. Look for full-snapshot polling, finalized-state polling, correlated subqueries, N+1 reads, and scans.
5. Stop or gate the expensive caller if safely possible.
6. Replace with bounded set-based indexed reads and a revision marker or event-driven invalidation.
7. Add hard limits and stop conditions.
8. Test representative and adversarial cost.
9. Deploy through the canonical route.
10. Inspect production analytics early.

### Rollback

Revert the feature/cadence to the last known bounded version, or temporarily disable the expensive view/endpoint. A deployed optimization remains unverified until analytics show improvement.

## Authentication failure

### Expected result

Protected production access fails closed and valid users retain only intended authority.

### Steps

1. Test anonymous read and write paths.
2. Check whether auth configuration is missing/malformed.
3. Verify identity is server-derived.
4. Verify authorization separately for user and admin actions.
5. Revoke or rotate exposed credentials through secure storage.
6. Check logs for exposure without copying secrets.
7. Patch and deploy with regression tests.

### Rollback

Prefer disabling the affected protected feature or rolling back to a known fail-closed version. Never restore availability by removing authentication.

## Dirty repository or overlapping writers

### Expected result

Preserve all work and establish exact ownership before releasing.

### Steps

1. Stop additional writers.
2. Capture `git status`, branch, commits, worktrees, and relevant processes.
3. Identify changes owned by the current request.
4. Do not auto-stash, reset, clean, or stage everything.
5. Resume a validated isolated checkpoint, or ask for human review if ownership is ambiguous.
6. Release only a reviewed committed state.

### Rollback

No repository-destructive rollback is automatic. Preserve ambiguous work. If a deployed release is bad, roll production back independently while keeping local evidence.

## Bad schema/data migration

### Expected result

Stop further writes, assess integrity, and restore or forward-fix from verified evidence.

### Steps

1. Pause affected writes.
2. Record migration version and live app versions.
3. Verify the pre-change export/backup.
4. Compare counts, constraints, and sampled records.
5. Decide between forward fix and restore.
6. Test the recovery procedure on a copy if possible.
7. Restore or migrate with an explicit change record.
8. Validate before re-enabling writes.

### Rollback

A code rollback is insufficient if the schema/data format changed. Use the documented reverse migration or verified restore path.

## Stale PWA or icons

### Expected result

Confirm production assets are correct, then handle client cache.

### Steps

1. Fetch live HTML, manifest, and icon URLs.
2. Confirm content type, dimensions, and hashes/versions.
3. Inspect service-worker cache behavior.
4. Test a clean browser profile.
5. On iOS, delete and re-add the home-screen app if the live assets are correct but the old icon persists.

### Rollback

Redeploy the previous complete icon set and manifest if production references are inconsistent.

## Closeout

An incident is not closed until:

- service/security is restored;
- live checks pass;
- data integrity is understood;
- capacity impact is measured where relevant;
- temporary pauses are intentionally removed or retained;
- the root cause and reusable prevention are recorded;
- the exact deployed and rollback versions are logged.
