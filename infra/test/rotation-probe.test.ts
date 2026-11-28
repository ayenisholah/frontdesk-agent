import { expect, it } from "vitest";
import { createRotationProbe } from "../src/rotation/probe";
const config = {
  cluster: "cluster",
  workerDefinition: "worker:1",
  secret: "arn:secret",
  host: "cache.internal",
  subnets: ["subnet"],
  group: "sg",
  family: "frontdesk-pilot-redis-probe",
  requestId: "1-1",
};
function fixture(exitCode = 0) {
  const calls: { name: string; input: unknown }[] = [];
  const send = async (c: { constructor: { name: string }; input: unknown }) => {
    calls.push({ name: c.constructor.name, input: c.input });
    switch (c.constructor.name) {
      case "DescribeTaskDefinitionCommand":
        return {
          taskDefinition: {
            taskRoleArn: "task-role",
            executionRoleArn: "execution-role",
            containerDefinitions: [
              {
                name: "worker",
                image: "repo:sha",
                logConfiguration: { logDriver: "awslogs", options: { "awslogs-group": "logs" } },
              },
            ],
          },
        };
      case "RegisterTaskDefinitionCommand":
        return {
          taskDefinition: {
            taskDefinitionArn:
              "arn:aws:ecs:eu-west-1:111111111111:task-definition/frontdesk-pilot-redis-probe:1",
          },
        };
      case "RunTaskCommand":
        return { tasks: [{ taskArn: "task" }] };
      case "DescribeTasksCommand":
        return { tasks: [{ lastStatus: "STOPPED", containers: [{ name: "probe", exitCode }] }] };
      default:
        return {};
    }
  };
  return { calls, send };
}
it("injects an exact secret version into a private least-privilege probe", async () => {
  const f = fixture();
  const probe = createRotationProbe(f.send, config, async () => {});
  expect(await probe("version")).toBe(true);
  expect(f.calls.find((c) => c.name === "RegisterTaskDefinitionCommand")?.input).toMatchObject({
    family: config.family,
    containerDefinitions: [
      expect.objectContaining({
        command: ["node", "dist/redis-probe.js"],
        secrets: [{ name: "REDIS_PASSWORD", valueFrom: "arn:secret:::version" }],
      }),
    ],
  });
  expect(f.calls.at(-1)?.name).toBe("DeregisterTaskDefinitionCommand");
  expect(await createRotationProbe(fixture(2).send, config, async () => {})("version")).toBe(false);
  await expect(
    createRotationProbe(fixture(1).send, config, async () => {})("version"),
  ).rejects.toThrow("Probe failed");
});
it("stops timed out tasks and deregisters definitions, rejecting launch failures", async () => {
  const f = fixture();
  let stopped = false;
  const send = async (c: Parameters<typeof f.send>[0]) => {
    if (c.constructor.name === "DescribeTasksCommand")
      return { tasks: [{ lastStatus: stopped ? "STOPPED" : "RUNNING", containers: [] }] };
    if (c.constructor.name === "StopTaskCommand") stopped = true;
    return f.send(c);
  };
  await expect(createRotationProbe(send, config, async () => {})("version")).rejects.toThrow();
  expect(stopped).toBe(true);
  const broken = async (c: Parameters<typeof f.send>[0]) =>
    c.constructor.name === "RunTaskCommand" ? { tasks: [], failures: [{}] } : f.send(c);
  await expect(createRotationProbe(broken, config, async () => {})("version")).rejects.toThrow();
});
it("rejects reported launch and task failures, and always deregisters the probe", async () => {
  for (const [name, reply] of [
    ["RunTaskCommand", { tasks: [{ taskArn: "task" }], failures: [{}] }],
    [
      "DescribeTasksCommand",
      { tasks: [{ lastStatus: "STOPPED", containers: [] }], failures: [{}] },
    ],
  ] as const) {
    const f = fixture();
    const send = async (c: Parameters<typeof f.send>[0]) =>
      c.constructor.name === name ? reply : f.send(c);
    await expect(createRotationProbe(send, config, async () => {})("version")).rejects.toThrow();
    expect(f.calls.at(-1)?.name).toBe("DeregisterTaskDefinitionCommand");
  }
});
