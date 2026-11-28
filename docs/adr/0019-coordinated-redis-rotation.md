# 0019: Coordinated Redis AUTH rotation

**Status:** Accepted

## Context

The pilot Redis replication group requires TLS and an AUTH token stored in Secrets Manager. The API and worker read that token when a task starts. Changing the secret alone breaks every new connection, and changing the cache token alone breaks running tasks. Secrets Manager's managed rotation can't replace ECS tasks or confirm that a token works before the old one is removed. A rotation can also be interrupted partway, and it must never overlap a release.

## Decision

A manual GitHub workflow (`rotate-redis.yml`) runs `infra/bin/rotate-redis.ts`. It assumes a separate `frontdesk-pilot-github-maintenance` role, which trusts only the protected GitHub `maintenance` environment on `main`. The sequence is:

1. Store the new token as a pending secret version, labelled `AWSPENDING` and `FRONTDESK_ROTATING`. The rotation ID is the version ID.
2. A one-off probe task, built from the worker image and roles, checks whether Redis accepts the pending token.
3. ElastiCache `ROTATE` makes the cache accept both tokens. The probe checks again.
4. Move `AWSCURRENT` to the new version, then force new deployments of the API and worker. Continue only once the services are stable, the targets are healthy and fresh `Ready` metrics arrive.
5. ElastiCache `SET` retires the old token. A final probe runs, then the rotation labels are removed.

Each step reads AWS state first, so re-running with the same rotation ID resumes an interrupted rotation without issuing another token. A second ID is refused while one rotation is pending. Releases also refuse to start while a rotation label exists, and the workflow shares the release concurrency group.

Rejected alternatives:
- **Secrets Manager rotation Lambda:** it can't replace consumers, and it adds a networked function holding the credential.
- **Reusing the release role:** it would combine credential writes with deployment rights.
- **A static probe task definition:** the probe must test a specific secret version, which ECS reads only from the task definition.

## Consequences

- The release role gains only `DescribeSecret` (metadata) on the Redis credential.
- The maintenance role can read and write that one secret through Secrets Manager. It can modify the one replication group, register and run the probe family on the pilot cluster, and redeploy the two services. `DescribeTaskDefinition`, `DeregisterTaskDefinition` and `GetMetricStatistics` support no resource scoping in IAM, so they are granted on `*`. The policy gate test allows them for this role only.
- Rotation requires active services (desired count 1), and it briefly runs old and new tasks side by side.
- The previous token stays valid until the final step, so an interrupted rotation leaves both tokens working.
- Live acceptance of the rotation drill remains planned (M4).
