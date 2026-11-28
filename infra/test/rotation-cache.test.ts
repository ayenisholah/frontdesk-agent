import { expect, it } from "vitest";
import { createCacheRotation } from "../src/rotation/cache";
it("waits for an authenticated encrypted cache and sends tokens only through the SDK", async () => {
  const calls: unknown[] = [];
  let n = 0;
  const adapter = createCacheRotation(
    async (c) => {
      calls.push(c.input);
      return c.constructor.name === "DescribeReplicationGroupsCommand"
        ? {
            ReplicationGroups: [
              {
                ReplicationGroupId: "pilot",
                Status: ++n === 1 ? "modifying" : "available",
                AuthTokenEnabled: true,
                TransitEncryptionEnabled: true,
              },
            ],
          }
        : {};
    },
    { group: "pilot", token: async () => "private-token", wait: async () => {} },
  );
  await adapter.rotate("version");
  await adapter.retire("version");
  expect(calls).toContainEqual({
    ReplicationGroupId: "pilot",
    AuthToken: "private-token",
    AuthTokenUpdateStrategy: "ROTATE",
    ApplyImmediately: true,
  });
  expect(calls).toContainEqual({
    ReplicationGroupId: "pilot",
    AuthToken: "private-token",
    AuthTokenUpdateStrategy: "SET",
    ApplyImmediately: true,
  });
});
it("rejects an unexpected, unauthenticated or unencrypted target", async () => {
  for (const entry of [
    {
      ReplicationGroupId: "other",
      Status: "available",
      AuthTokenEnabled: true,
      TransitEncryptionEnabled: true,
    },
    {
      ReplicationGroupId: "pilot",
      Status: "available",
      AuthTokenEnabled: false,
      TransitEncryptionEnabled: true,
    },
    {
      ReplicationGroupId: "pilot",
      Status: "available",
      AuthTokenEnabled: true,
      TransitEncryptionEnabled: false,
    },
  ]) {
    const adapter = createCacheRotation(async () => ({ ReplicationGroups: [entry] }), {
      group: "pilot",
      token: async () => "private",
      wait: async () => {},
    });
    await expect(adapter.rotate("v")).rejects.toThrow();
  }
});
