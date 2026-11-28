# Architecture decision records

Each record captures one decision, its context and its consequences. Records are never rewritten: to change a decision, add a new record and mark the old one superseded.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-monorepo-workspaces.md) | npm workspaces monorepo | Accepted |
| [0002](0002-aws-ecs-fargate.md) | ECS Fargate, RDS Postgres and ElastiCache on AWS | Accepted |
| [0003](0003-cdk-infrastructure.md) | Infrastructure in CDK TypeScript | Accepted |
| [0004](0004-bedrock-model-provider.md) | Claude on Amazon Bedrock behind `ModelClient` | Accepted |
| [0005](0005-deterministic-guardrails.md) | Guardrails enforced in code, not prompts | Accepted |
| [0006](0006-testing-policy.md) | 100% coverage gate and evals as a release gate | Accepted |
| [0007](0007-git-workflow.md) | Feature branches, pull requests, rebase merges | Accepted |
| [0008](0008-github-actions-oidc-deploy.md) | GitHub Actions deploys to AWS through OIDC | Accepted |
| [0010](0010-booking-concurrency.md) | Booking concurrency with a slot lock and lanes | Accepted |
| [0011](0011-bedrock-region-and-agent-boundary.md) | Bedrock region and the agent\'s boundaries | Accepted |
| [0012](0012-agent-execution.md) | Durable agent turns and controlled replies | Accepted |
| [0013](0013-whatsapp-durable-intake.md) | Verified WhatsApp intake and durable inbox | Accepted |
| [0014](0014-worker-leases-and-delivery.md) | Worker leases, recovery and durable delivery | Accepted |
| [0015](0015-aws-pilot-foundation.md) | Offline AWS pilot foundation | Accepted |
| [0016](0016-aws-runtime-preparation.md) | Separate runtime and migration privileges | Accepted |
| [0017](0017-manual-aws-releases.md) | Manual, migration-first AWS releases | Accepted |
| [0018](0018-operational-monitoring.md) | Operational monitoring | Accepted |
| [0019](0019-coordinated-redis-rotation.md) | Coordinated Redis AUTH rotation | Accepted |
