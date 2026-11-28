import { Validations, aws_iam as iam } from "aws-cdk-lib";
import type { ReleaseResources } from "./deployment-context";
import type { RuntimeContext } from "./runtime-context";

const PROBE_FAMILY = "redis-probe";
type Add = (statement: iam.PolicyStatementProps) => void;

/**
 * Exactly what coordinated Redis AUTH rotation needs (ADR 0019): the Redis credential and its
 * key through Secrets Manager only, the one replication group, a probe task family on the pilot
 * cluster, and forced redeployment of the two application services. Nothing else.
 */
export function grantMaintenanceAccess(
  runtime: RuntimeContext,
  resources: ReleaseResources,
  role: iam.Role,
) {
  const { config, data, platform } = runtime;
  const prefix = `arn:aws:ecs:${config.region}:${config.account}`;
  const probe = `${prefix}:task-definition/frontdesk-${config.stage}-${PROBE_FAMILY}:*`;
  const cluster = { ArnEquals: { "ecs:cluster": platform.cluster.clusterArn } };
  const add: Add = (statement) => role.addToPolicy(new iam.PolicyStatement(statement));
  add({ actions: ["cloudformation:DescribeStacks"], resources: [runtime.stack.stackId] });
  add({
    actions: [
      "secretsmanager:DescribeSecret",
      "secretsmanager:GetSecretValue",
      "secretsmanager:PutSecretValue",
      "secretsmanager:UpdateSecretVersionStage",
    ],
    resources: [data.credential.secretArn],
  });
  add({
    actions: ["kms:Decrypt", "kms:GenerateDataKey"],
    resources: [data.key.keyArn],
    conditions: {
      StringEquals: { "kms:ViaService": `secretsmanager.${config.region}.amazonaws.com` },
    },
  });
  add({
    actions: ["elasticache:DescribeReplicationGroups", "elasticache:ModifyReplicationGroup"],
    resources: [
      `arn:aws:elasticache:${config.region}:${config.account}:replicationgroup:${data.cache.ref}`,
    ],
  });
  grantProbeAndConsumers(resources, add, { prefix, probe, cluster });
  for (const resource of ["*", probe, `${prefix}:task/*`])
    Validations.of(role.node.findChild("DefaultPolicy")).acknowledge({
      id: `AwsSolutions-IAM5[Resource::${resource}]`,
      reason:
        "The probe family needs revision suffixes and task ARNs are generated; both require the exact pilot cluster. Global access is limited to actions with no resource-level scoping and cluster-constrained ListTasks.",
    });
}

/** The bounded probe task, the services it verifies, and the forced consumer replacement. */
function grantProbeAndConsumers(
  resources: ReleaseResources,
  add: Add,
  scope: { prefix: string; probe: string; cluster: Record<string, unknown> },
) {
  const { prefix, probe, cluster } = scope;
  add({ actions: ["ecs:RegisterTaskDefinition"], resources: [probe] });
  add({ actions: ["ecs:RunTask"], resources: [probe], conditions: cluster });
  add({
    actions: ["ecs:DescribeTasks", "ecs:StopTask"],
    resources: [`${prefix}:task/*`],
    conditions: cluster,
  });
  add({ actions: ["ecs:ListTasks"], resources: ["*"], conditions: cluster });
  add({
    actions: ["ecs:DescribeServices", "ecs:UpdateService"],
    resources: [resources.apiService.serviceArn, resources.workerService.serviceArn],
  });
  // These actions support no resource-level scoping in IAM.
  add({
    actions: [
      "ecs:DescribeTaskDefinition",
      "ecs:DeregisterTaskDefinition",
      "cloudwatch:GetMetricStatistics",
      "elasticloadbalancing:DescribeTargetHealth",
    ],
    resources: ["*"],
  });
  const worker = resources.worker.task;
  add({
    actions: ["iam:PassRole"],
    resources: [worker.taskRole.roleArn, worker.executionRole!.roleArn],
    conditions: { StringEquals: { "iam:PassedToService": "ecs-tasks.amazonaws.com" } },
  });
}
