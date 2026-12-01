# Capacity Plan Template

Use one copy for each hot path, recurring request, background job, or real-time feature.

## Path

- Feature/endpoint:
- Trigger:
- Active users:
- Idle/open-client behavior:
- Terminal state:

## Computation and data

- Server responsibilities:
- Browser/host responsibilities:
- Canonical data fetched:
- Maximum payload:
- Cache/revision strategy:

## Polling or events

- Event/push mechanism:
- If polling is unavoidable, why:
- Revision marker query:
- Cadence:
- Visibility/active-view gate:
- No-overlap mechanism:
- Backoff and jitter:
- Maximum lifetime:
- Immediate stop condition:

## Query design

- SQL/operation summary:
- Hard row/page/user/item limits:
- Supporting indexes:
- Query-plan evidence:
- N+1/correlated-scan review:

## Measurements

| Scenario | Requests/execution | Rows read | Rows written | Payload | Frequency |
|---|---:|---:|---:|---:|---:|
| Representative | | | | | |
| Adversarial | | | | | |

## Daily projection

- Active traffic:
- Idle/open traffic:
- Retries/reconnects:
- Background work:
- Total projected requests:
- Total projected rows read/written:
- Account-wide allowance/budget:
- Headroom:

## Verification

- Automated bounds/stop-condition tests:
- Instrumentation:
- Early post-launch check time/window:
- Rollback/disable threshold:
- Capacity-verified evidence:
