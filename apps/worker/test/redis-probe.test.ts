import { expect, it, vi } from "vitest";
import { probeRedis, parseRedisProbe } from "../src/redis-probe";
it("validates private TLS connection input", () => {
  expect(parseRedisProbe({ REDIS_HOST: "cache.internal", REDIS_PASSWORD: "secret" })).toBe(
    "rediss://:secret@cache.internal:6379",
  );
  expect(() => parseRedisProbe({ REDIS_HOST: "bad/host" })).toThrow();
});
it("distinguishes invalid authentication from unavailable infrastructure and always disconnects", async () => {
  const disconnect = vi.fn();
  expect(await probeRedis({ ping: async () => "PONG", disconnect })).toBe(true);
  expect(
    await probeRedis({
      ping: async () => {
        throw new Error("WRONGPASS private");
      },
      disconnect,
    }),
  ).toBe(false);
  await expect(
    probeRedis({
      ping: async () => {
        throw new Error("network private");
      },
      disconnect,
    }),
  ).rejects.toThrow("Redis probe unavailable");
  await expect(probeRedis({ ping: async () => "unexpected", disconnect })).rejects.toThrow(
    "Redis probe unavailable",
  );
  expect(disconnect).toHaveBeenCalledTimes(4);
});
