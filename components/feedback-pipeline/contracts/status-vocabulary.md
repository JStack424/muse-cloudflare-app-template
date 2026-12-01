# Feedback status contract (v4.0.0)

| Stored status | Meaning | Queue projection | Terminal? |
|---|---|---|---|
| `NULL` / `''` | submitted, unclaimed | `submitted` | no |
| `batching` | candidates grouped; builder must triage quickly | `batching` | no |
| `seen` | chosen batch is actively being built or released | `in_progress` / Working | no |
| `needs_permission` | parked until a user-facing grant exists | `needs_permission` | no |
| `blocked` | held with a user-visible reason | `blocked` | yes |
| `completed` | shipped; summary required | absent; History only | yes |
| `rejected` | dismissed/test/garbage/canceled | absent; History only | yes |

There is no stored or projected `finishing`/Publishing state, and `done` is never stored or shown in Queue. Completed and rejected rows move directly to History.

A final bounded release does not change a row's status or write a hidden `blocked_reason` lock before deployment. Selected rows remain ordinary `seen` rows, cancellable and eligible for the normal exact-batch stale-recovery path. Legacy `__deploy_guard__:*` reasons confer no ownership and must not exempt a row from cancellation or reclaim. A canceled active row preserves its `rejected` + `__feedback_canceled__` tombstone.

The watcher auto-retries `needs_permission` every 10 minutes, at most six times. A builder resolves `batching` into chosen `seen` IDs and deferred pending IDs before code work.
