import { connect } from "./aws";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { CloudFormationClient, DescribeStacksCommand } from "@aws-sdk/client-cloudformation";
import { CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import { ECSClient } from "@aws-sdk/client-ecs";
import { ElastiCacheClient } from "@aws-sdk/client-elasticache";
import { ElasticLoadBalancingV2Client } from "@aws-sdk/client-elastic-load-balancing-v2";
import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { parseStack } from "../src/release/stack-data";
import { createVerification } from "../src/release/verification";
import { createCacheRotation } from "../src/rotation/cache";
import { parseRotationConfig, parseRotationTarget } from "../src/rotation/config";
import { createRotationConsumers } from "../src/rotation/consumers";
import { createRotationProbe } from "../src/rotation/probe";
import { rotateRedis } from "../src/rotation/runner";
import { createRotationSecrets, generateRedisToken } from "../src/rotation/secrets";

/** SDK `send` overloads take one command type; the adapters pass a union of that client's commands. */
function sender(client: { send(command: never): Promise<unknown> }) {
  return (command: object) => client.send(command as never);
}

async function main() {
  const config = parseRotationConfig(process.env);
  const options = await connect(config);
  const cfn = new CloudFormationClient(options);
  const ecs = new ECSClient(options);
  const elb = new ElasticLoadBalancingV2Client(options);
  const describe = () => cfn.send(new DescribeStacksCommand({ StackName: config.stack }));
  const read = async () => parseStack(await describe());
  const target = parseRotationTarget(await describe(), config.account);
  const { outputs, snapshot } = await read();
  if (snapshot.count !== 1) throw new Error("Rotation requires active services");
  const wait = async () => {
    await setTimeout(5_000);
  };
  const secretsManager = new SecretsManagerClient(options);
  const secrets = createRotationSecrets(sender(secretsManager), target.secret, () =>
    generateRedisToken(randomBytes),
  );
  const elasticache = new ElastiCacheClient(options);
  const cache = createCacheRotation(sender(elasticache), {
    group: target.group,
    token: (id) => secrets.token(id),
    wait,
  });
  const verify = createVerification({
    ecs: sender(ecs),
    targets: (c) => elb.send(c),
    read,
    wait,
    request: (url) => fetch(url, { signal: AbortSignal.timeout(5_000), redirect: "error" }),
  });
  const cloudwatch = new CloudWatchClient(options);
  const consumers = createRotationConsumers({
    update: (c) => ecs.send(c),
    metrics: (c) => cloudwatch.send(c),
    verify: () => verify(snapshot.app, 1),
    clock: () => new Date(),
    wait,
    cluster: outputs.ClusterArn,
    services: [outputs.ApiServiceName, outputs.WorkerServiceName],
  });
  const probe = createRotationProbe(
    sender(ecs),
    {
      cluster: outputs.ClusterArn,
      workerDefinition: outputs.WorkerTaskDefinitionArn,
      secret: target.secret,
      host: target.host,
      subnets: outputs.ApplicationSubnetIds.split(","),
      group: outputs.MigrationSecurityGroupId,
      family: "frontdesk-pilot-redis-probe",
      requestId: config.requestId,
    },
    wait,
  );
  await rotateRedis(config.id, {
    ...secrets,
    ...cache,
    ...consumers,
    probe,
    record: (report) => {
      mkdirSync("artifacts", { recursive: true });
      writeFileSync("artifacts/rotation.json", JSON.stringify(report, null, 2) + "\n");
    },
  });
  // The rotation ID stays in the run record; logs carry no values read from the environment.
  console.log(JSON.stringify({ status: "succeeded" }));
}
main().catch(() => {
  console.error(
    "Redis rotation failed. Inspect the sanitized rotation record and resume with the same rotation ID.",
  );
  process.exitCode = 1;
});
