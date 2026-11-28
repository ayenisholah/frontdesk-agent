import {
  DescribeTaskDefinitionCommand,
  RegisterTaskDefinitionCommand,
  DeregisterTaskDefinitionCommand,
  RunTaskCommand,
  DescribeTasksCommand,
  StopTaskCommand,
} from "@aws-sdk/client-ecs";
import { z } from "zod";
import { taskStatus } from "../release/migration";
import { poll } from "../release/poll";
type Command =
  | DescribeTaskDefinitionCommand
  | RegisterTaskDefinitionCommand
  | DeregisterTaskDefinitionCommand
  | RunTaskCommand
  | DescribeTasksCommand
  | StopTaskCommand;
type Send = (c: Command) => Promise<unknown>;
type Config = {
  cluster: string;
  workerDefinition: string;
  secret: string;
  host: string;
  subnets: string[];
  group: string;
  family: string;
  requestId: string;
};
const definition = z.object({
  taskDefinition: z.object({
    taskRoleArn: z.string(),
    executionRoleArn: z.string(),
    containerDefinitions: z
      .array(
        z.object({
          name: z.literal("worker"),
          image: z.string(),
          logConfiguration: z.object({
            logDriver: z.literal("awslogs"),
            options: z.record(z.string(), z.string()),
          }),
        }),
      )
      .length(1),
  }),
});
const tasks = taskStatus.refine((r) => r.tasks.length === 1);
export function createRotationProbe(send: Send, config: Config, wait: () => Promise<void>) {
  let sequence = 0;
  return async (id: string) => {
    const arn = await register(send, config, id);
    try {
      const result = z
        .object({
          failures: z.array(z.unknown()).default([]),
          tasks: z.array(z.object({ taskArn: z.string() })).length(1),
        })
        .parse(
          await send(
            new RunTaskCommand({
              cluster: config.cluster,
              taskDefinition: arn,
              launchType: "FARGATE",
              count: 1,
              clientToken: `probe-${config.requestId}-${++sequence}`,
              networkConfiguration: {
                awsvpcConfiguration: {
                  subnets: config.subnets,
                  securityGroups: [config.group],
                  assignPublicIp: "DISABLED",
                },
              },
            }),
          ),
        );
      if (result.failures.length) throw new Error("Probe launch failed");
      return await completed(
        send,
        { cluster: config.cluster, task: result.tasks[0]!.taskArn },
        wait,
      );
    } finally {
      await send(new DeregisterTaskDefinitionCommand({ taskDefinition: arn }));
    }
  };
}
async function register(send: Send, config: Config, id: string) {
  const base = definition.parse(
    await send(new DescribeTaskDefinitionCommand({ taskDefinition: config.workerDefinition })),
  ).taskDefinition;
  const container = base.containerDefinitions[0]!;
  const result = await send(
    new RegisterTaskDefinitionCommand({
      family: config.family,
      networkMode: "awsvpc",
      requiresCompatibilities: ["FARGATE"],
      cpu: "512",
      memory: "1024",
      taskRoleArn: base.taskRoleArn,
      executionRoleArn: base.executionRoleArn,
      containerDefinitions: [
        {
          name: "probe",
          image: container.image,
          essential: true,
          user: "node",
          readonlyRootFilesystem: true,
          command: ["node", "dist/redis-probe.js"],
          environment: [{ name: "REDIS_HOST", value: config.host }],
          secrets: [{ name: "REDIS_PASSWORD", valueFrom: `${config.secret}:::${id}` }],
          logConfiguration: container.logConfiguration,
        },
      ],
    }),
  );
  return z
    .object({
      taskDefinition: z.object({
        taskDefinitionArn: z.string().includes(`:task-definition/${config.family}:`),
      }),
    })
    .parse(result).taskDefinition.taskDefinitionArn;
}
async function completed(
  send: Send,
  target: { cluster: string; task: string },
  wait: () => Promise<void>,
) {
  let code: number | undefined;
  const describe = () =>
    send(new DescribeTasksCommand({ cluster: target.cluster, tasks: [target.task] }));
  try {
    await poll(
      async () => {
        const result = tasks.parse(await describe());
        if (result.failures.length) throw new Error("Probe task unavailable");
        const task = result.tasks[0]!;
        if (task.lastStatus !== "STOPPED") return false;
        code = z
          .object({ name: z.literal("probe"), exitCode: z.number() })
          .parse(z.array(z.unknown()).length(1).parse(task.containers)[0]).exitCode;
        return true;
      },
      wait,
      60,
    );
  } catch {
    await send(
      new StopTaskCommand({
        cluster: target.cluster,
        task: target.task,
        reason: "Bounded credential probe ended",
      }),
    );
    await poll(
      async () => tasks.parse(await describe()).tasks[0]!.lastStatus === "STOPPED",
      wait,
      60,
    );
    throw new Error("Probe did not complete");
  }
  if (code !== 0 && code !== 2) throw new Error("Probe failed");
  return code === 0;
}
