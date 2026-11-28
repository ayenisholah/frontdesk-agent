# Operational readiness

M4.4 monitoring is prepared in code; no resources, subscriptions or notification
changes have been deployed. Coordinated Redis rotation is prepared as disabled
code; the cost/readiness report remains planned. M4 remains open until live operational acceptance.

## Monitoring

The optional `monitoring` configuration requires `runtime`. Its default
`actionsEnabled: false` creates alarms without sending notifications. The isolated
monitoring stack owns an encrypted SNS topic and CloudWatch dashboard; the release
role cannot change them. No email address or subscription is committed. Supply and
confirm an email subscription privately during activation, verify telemetry and
a test notification, then enable actions through an infrastructure review.

API and worker emit Embedded Metric Format records through their existing logs
once per minute, immediately on startup. Dimensions are only `Stage` and `Service`.
There are no customer identifiers, message text, credentials or raw errors.
Heartbeat indicates a responsive process, not successful work. Ready tests database
and Redis dependencies with a two-second bound. A stuck probe is not started again
until it settles. Worker failure metrics are interval deltas; a failed output keeps
them for the next attempt. Sampling stops on shutdown and cannot fail message work.
Local telemetry is off unless `TELEMETRY_ENABLED=true` and `TELEMETRY_STAGE=pilot`.

| Signal | Default condition | Missing data |
| --- | --- | --- |
| API/worker heartbeat and readiness | Below 1 for 3 consecutive 1-minute periods | Breaching |
| ALB and target 5xx, separately | At least 5 in 5 minutes | Not breaching |
| ECS CPU and memory | At least 80% for 3 consecutive 5-minute periods | Missing |
| RDS storage | Below 20% of provisioned 20 GiB for 3 consecutive 5-minute periods | Missing |
| Dispatch, queue, retention failures | At least 1 in 5 minutes | Not breaching |

Threshold overrides are validated by the infrastructure configuration. Heartbeat
and Ready use Maximum to avoid false alerts from an old task during a healthy
rolling replacement. Confirm every active task is healthy during release checks.
Alarms are not exact timers: CloudWatch ingestion and evaluation can delay state
changes. Zero-task preparation deliberately has no heartbeat; keep actions disabled.

The dashboard includes Redis memory, evictions and connections using the current
single-node cluster's `-001` member and node `0001`. Verify the member ID and metric
presence before activation or any topology change. RDS storage thresholds must be
reviewed with any storage-size change. Redis dashboard data does not itself page.

## Incident runbooks

Start with account, region, alarm, release SHA and timestamp. Inspect sanitized
service logs and resource health; never paste credentials, SQL, phone numbers or
message bodies into tickets or public artifacts.

- **Missing heartbeat:** check desired/running task counts, stopped-task reasons,
  image pull and log delivery. A log pipeline failure can look like service failure.
  If a release is implicated, follow [release recovery](AWS_DEPLOYMENT.md).
- **Dependency readiness or 5xx:** inspect RDS/Redis availability, connections,
  security groups and secret versions. Check service events and ALB target health.
  Do not restart migrations or rotate credentials as an unexplained first step.
- **CPU/memory/storage:** correlate traffic and connections; investigate before
  resizing. Back up and review infrastructure changes. Never delete tenant data
  or queue keys to silence an alarm.
- **Dispatch/queue failures:** inspect dependency health and durable inbox/outbox
  state. Restore the transport and let Postgres reconciliation rebuild due work;
  avoid manual replay of uncertain outbound attempts.
- **Retention failure:** restore database access and inspect the retention job.
  Run the existing idempotent retention path after recovery; verify expired data
  is redacted without logging its contents.
- **Provider outage:** keep the established retry/handoff and uncertainty rules.
  Do not bypass the WhatsApp window, enable disabled providers or replay tool calls.
- **Planned maintenance:** record alarm states and a bounded maintenance window,
  disable notification actions through the reviewed infrastructure path if needed,
  perform maintenance, verify health, then restore actions. Do not change thresholds
  merely to suppress a real failure. Never overlap maintenance with a release.

## Redis credential rotation

Rotation is prepared but disabled ([ADR 0019](adr/0019-coordinated-redis-rotation.md)). It has not been run against AWS.

**One-time activation:** deploy the access stack, then create a GitHub `maintenance` environment with required reviewers and exactly one deployment branch policy, for `main`. Set the environment variables `AWS_ACCOUNT_ID` and `AWS_MAINTENANCE_ROLE_ARN` (the `MaintenanceRoleArn` output). Set the repository variable `AWS_MAINTENANCE_ENABLED=true` only for a planned window.

**Run:**

1. Confirm that both services run one healthy task and that no release is in progress. The workflow shares the release concurrency group, so a queued release waits.
2. Generate a new UUID, record it with the planned window, and dispatch **Rotate Redis credential** with it.
3. The workflow stores a pending token, probes it, has the cache accept both tokens, promotes the secret, redeploys the API and worker, waits for fresh readiness, retires the old token, probes again and clears the labels. The `rotation-<run>` artifact records each step by name only.

**Interrupted run:** until the final step, both tokens are accepted, so service keeps working. Don't edit secret labels or the cache by hand. Fix the cause (permissions, an unhealthy service, an AWS outage) and dispatch again with **the same UUID**: the runner reads the AWS state and resumes. A different UUID is refused while a rotation is pending, and releases are refused until the rotation finishes.

**Never** rotate the Secrets Manager value alone, modify the cache token outside this workflow, or run it while services are scaled to zero. A probe exit code of 2 means Redis rejected the token, which is expected before the cache accepts it.

These metrics establish infrastructure visibility, not proof of NFR-3's end-to-end
p95 latency or live model quality. Live acceptance must test notification delivery,
failed-release recovery, Redis rotation, database restore, runtime database password
rotation and real-phone behavior before claiming operational readiness.
