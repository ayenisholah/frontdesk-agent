import { expect, it, vi } from "vitest";
import { createRotationConsumers } from "../src/rotation/consumers";
it("requires fresh readiness after replacing both consumers", async () => {
  const update = vi.fn(async () => ({}));
  const verify = vi.fn(async () => {});
  let now = 1000000;
  let reads = 0;
  const consumers = createRotationConsumers({
    update,
    verify,
    clock: () => new Date(now),
    wait: async () => {},
    cluster: "cluster",
    services: ["api", "worker"],
    metrics: async () => ({
      Datapoints: ++reads === 1 ? [] : [{ Timestamp: new Date(now + 60000), Minimum: 1 }],
    }),
  });
  await consumers.healthy();
  await consumers.replace();
  now += 60000;
  await consumers.healthy();
  expect(update.mock.calls).toHaveLength(2);
  expect(verify.mock.calls.length).toBe(3);
});
it("refuses absent or unhealthy worker readiness", async () => {
  const consumers = createRotationConsumers({
    update: async () => ({}),
    verify: async () => {},
    clock: () => new Date(1000000),
    wait: async () => {},
    cluster: "cluster",
    services: ["api", "worker"],
    metrics: async () => ({ Datapoints: [{ Timestamp: new Date(999999), Minimum: 0 }] }),
  });
  await expect(consumers.healthy()).rejects.toThrow();
});
