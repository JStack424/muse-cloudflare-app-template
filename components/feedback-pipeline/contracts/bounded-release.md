# Bounded batch release (v4.0.0)

Build every chosen request in one owned worktree. Set one plain-language summary per ID and run exactly one bounded release:

```bash
FEEDBACK_SUMMARIES_JSON='{"35":"Completed requests now move straight from Queue to History.","36":"Requests chosen together now build and deploy as one batch."}' \
  ./scripts/feedback-release.sh 35,36 -- ./scripts/deploy.sh "ship feedback batch #35,#36"
```

`feedback-run-guarded.sh` remains only as a temporary command-name compatibility wrapper. New prompts and integrations must call `feedback-release.sh`.

The release path intentionally has no persistent database lock, lease, or deploy guard. Its only serializer is a repository-wide process `flock` with a bounded wait (90 seconds by default). The operating system releases it on every exit, including process death. Contention exits with retryable status 75 while rows stay ordinary Working rows.

The wrapper enforces this order:

1. validate exact-batch ownership and the per-row summaries;
2. acquire the bounded process lock;
3. if `landed_commit` already matches current main, skip deployment and finish History recovery;
4. make a final ownership/cancellation check;
5. capture the single current Cloudflare deployment version;
6. run one deploy command;
7. immediately re-check exact ownership/cancellation, then fast-forward the batch branch into main once;
8. durably record only `landed_commit` and `landed_at` in batch ownership metadata;
9. complete each unaffected row with its own nonempty summary of at most 120 characters;
10. remove exact-batch ownership metadata.

Rows remain visibly Working and eligible for the ordinary 12-minute stale-recovery path throughout pre-land release. There is no special guarded-row exemption. A cancellation before the landing preflight stops landing, triggers conservative rollback to the captured prior deployment, and leaves the exact batch recoverable. A cancellation after landing remains a rejection tombstone; unaffected siblings can still complete. Any other unexpected row state is preserved for recovery instead of overwritten.

If deploy or landing fails before main contains the owned batch commit, the wrapper attempts to restore the captured prior deployment. Rows remain Working for ordinary recovery; the wrapper does not create a hidden blocked state. If main already reached the owned commit in the small fast-forward-to-marker window, the exit trap preserves production rather than rolling back an already-landed release.

A hard `SIGKILL` cannot run rollback code. After a hard death following deployment, inspect current production and main before deciding whether another deploy is required. Stale recovery must retain the exact recorded batch and its owned worktree; it must never guess, auto-stash, or discard unrelated work.

`landed_commit` is the only post-land crash marker, not a release state machine. On retry, if it equals current main, the wrapper completes remaining rows and finalizes ownership without deploying again. If it does not equal current main, preserve the batch for explicit recovery.

Permission-blocked members must be moved to `needs_permission` and removed with `feedback-worktree.sh retain` before release. Never deploy one chosen ID at a time.
