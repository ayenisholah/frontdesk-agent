import { Redis } from "ioredis";
import { probeRedis, parseRedisProbe } from "../src/redis-probe";
async function main() {
  const client = new Redis(parseRedisProbe(process.env), {
    lazyConnect: true,
    connectTimeout: 5000,
    commandTimeout: 5000,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  client.on("error", () => {});
  process.exitCode = (await probeRedis(client)) ? 0 : 2;
}
main().catch(() => {
  console.error("Redis probe unavailable");
  process.exitCode = 1;
});
