import { z } from "zod";
export function parseRedisProbe(input: unknown) {
  const env = z
    .object({ REDIS_HOST: z.string().regex(/^[a-zA-Z0-9.-]+$/), REDIS_PASSWORD: z.string().min(1) })
    .parse(input);
  const url = new URL(`rediss://${env.REDIS_HOST}:6379`);
  url.password = env.REDIS_PASSWORD;
  return url.toString();
}
export async function probeRedis(client: { ping(): Promise<string>; disconnect(): void }) {
  try {
    if ((await client.ping()) !== "PONG") throw new Error("Invalid reply");
    return true;
  } catch (error) {
    if (z.object({ message: z.string().startsWith("WRONGPASS") }).safeParse(error).success)
      return false;
    throw new Error("Redis probe unavailable", { cause: error });
  } finally {
    client.disconnect();
  }
}
