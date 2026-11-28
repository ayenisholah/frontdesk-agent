import {
  DescribeReplicationGroupsCommand,
  ModifyReplicationGroupCommand,
} from "@aws-sdk/client-elasticache";
import { z } from "zod";
import { poll } from "../release/poll";
type Command = DescribeReplicationGroupsCommand | ModifyReplicationGroupCommand;
export function createCacheRotation(
  send: (c: Command) => Promise<unknown>,
  options: { group: string; token: (id: string) => Promise<string>; wait: () => Promise<void> },
) {
  const schema = z.object({
    ReplicationGroups: z
      .array(
        z.object({
          ReplicationGroupId: z.literal(options.group),
          Status: z.string(),
          AuthTokenEnabled: z.literal(true),
          TransitEncryptionEnabled: z.literal(true),
        }),
      )
      .length(1),
  });
  async function available() {
    await poll(
      async () =>
        schema.parse(
          await send(new DescribeReplicationGroupsCommand({ ReplicationGroupId: options.group })),
        ).ReplicationGroups[0]!.Status === "available",
      options.wait,
      120,
    );
  }
  async function update(id: string, strategy: "ROTATE" | "SET") {
    await available();
    await send(
      new ModifyReplicationGroupCommand({
        ReplicationGroupId: options.group,
        AuthToken: await options.token(id),
        AuthTokenUpdateStrategy: strategy,
        ApplyImmediately: true,
      }),
    );
    await available();
  }
  return {
    rotate: (id: string) => update(id, "ROTATE"),
    retire: (id: string) => update(id, "SET"),
  };
}
