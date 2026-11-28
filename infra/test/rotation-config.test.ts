import { expect, it } from "vitest";
import { parseRotationConfig, parseRotationTarget } from "../src/rotation/config";
it("requires explicit activation, a fixed account and safe operation identifiers", () => {
  const env = {
    MAINTENANCE_ENABLED: "true",
    AWS_ACCOUNT_ID: "111111111111",
    AWS_REGION: "eu-west-1",
    ROTATION_ID: "11111111-1111-4111-8111-111111111111",
    GITHUB_RUN_ID: "1",
    GITHUB_RUN_ATTEMPT: "1",
  };
  expect(parseRotationConfig(env).requestId).toBe("1-1");
  for (const change of [
    { MAINTENANCE_ENABLED: "false" },
    { AWS_ACCOUNT_ID: "bad" },
    { AWS_REGION: "us-east-1" },
    { ROTATION_ID: "bad" },
  ])
    expect(() => parseRotationConfig({ ...env, ...change })).toThrow();
  const input = {
    Stacks: [
      {
        StackStatus: "UPDATE_COMPLETE",
        Outputs: [
          {
            OutputKey: "RedisCredentialSecretArn",
            OutputValue: "arn:aws:secretsmanager:eu-west-1:111111111111:secret:pilot-123456",
          },
          { OutputKey: "RedisReplicationGroupId", OutputValue: "pilot-cache" },
          { OutputKey: "RedisEndpoint", OutputValue: "cache.internal" },
        ],
      },
    ],
  };
  expect(parseRotationTarget(input, "111111111111").group).toBe("pilot-cache");
  expect(() => parseRotationTarget(input, "222222222222")).toThrow();
  input.Stacks[0]!.StackStatus = "UPDATE_IN_PROGRESS";
  expect(() => parseRotationTarget(input, "111111111111")).toThrow();
});
