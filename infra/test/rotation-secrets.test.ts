import { expect, it } from "vitest";
import {
  createRotationSecrets,
  assertNoMaintenance,
  generateRedisToken,
} from "../src/rotation/secrets";
it("keeps secret material inside SDK payloads and preserves a durable maintenance marker", async () => {
  const calls: { name: string; input: unknown }[] = [];
  const versions: Record<string, string[]> = { old: ["AWSCURRENT"] };
  const adapter = createRotationSecrets(
    async (c) => {
      calls.push({ name: c.constructor.name, input: c.input });
      return c.constructor.name === "DescribeSecretCommand"
        ? { VersionIdsToStages: versions }
        : { SecretString: "x".repeat(32) };
    },
    "arn:secret",
    () => "x".repeat(32),
  );
  expect(await adapter.inspect("new")).toEqual({
    current: "old",
    pending: undefined,
    exists: false,
  });
  await adapter.prepare("new");
  expect(calls.at(-1)?.input).toMatchObject({
    VersionStages: ["AWSPENDING", "FRONTDESK_ROTATING"],
    ClientRequestToken: "new",
    SecretString: "x".repeat(32),
  });
  expect(await adapter.token("new")).toBe("x".repeat(32));
  await adapter.promote("new", "old");
  expect(calls.at(-1)?.input).toMatchObject({
    VersionStage: "AWSCURRENT",
    MoveToVersionId: "new",
    RemoveFromVersionId: "old",
  });
  versions.new = ["AWSCURRENT", "FRONTDESK_ROTATING", "AWSPENDING"];
  versions.old = ["AWSPREVIOUS"];
  expect(await adapter.inspect("new")).toEqual({ current: "new", pending: "new", exists: true });
  await adapter.finish("new");
  expect(calls.slice(-2).map((c) => c.input)).toEqual([
    expect.objectContaining({ VersionStage: "AWSPENDING", RemoveFromVersionId: "new" }),
    expect.objectContaining({ VersionStage: "FRONTDESK_ROTATING", RemoveFromVersionId: "new" }),
  ]);
  expect(() => assertNoMaintenance({ VersionIdsToStages: versions })).toThrow();
  assertNoMaintenance({ VersionIdsToStages: { old: ["AWSCURRENT"] } });
});
it("fails closed on ambiguous, foreign or missing versions and invalid credential material", async () => {
  for (const response of [
    {},
    { VersionIdsToStages: {} },
    { VersionIdsToStages: { a: ["AWSCURRENT"], b: ["AWSCURRENT"] } },
    { VersionIdsToStages: { a: ["AWSCURRENT"], b: ["AWSPENDING"], c: ["FRONTDESK_ROTATING"] } },
  ]) {
    const adapter = createRotationSecrets(
      async () => response,
      "arn",
      () => "x",
    );
    await expect(adapter.inspect("new")).rejects.toThrow();
  }
  const adapter = createRotationSecrets(
    async () => ({ SecretString: "short" }),
    "arn",
    () => "short",
  );
  await expect(adapter.token("new")).rejects.toThrow();
  await expect(adapter.prepare("new")).rejects.toThrow();
  expect(() => assertNoMaintenance({})).toThrow();
  const clean = createRotationSecrets(
    async () => ({ VersionIdsToStages: { new: ["AWSCURRENT"] } }),
    "arn",
    () => "x".repeat(32),
  );
  await clean.finish("new");
  await expect(clean.finish("foreign")).rejects.toThrow();
});
it("generates unbiased alphanumeric tokens by discarding out-of-range bytes", () => {
  const sizes: number[] = [];
  let call = 0;
  const token = generateRedisToken((size) => {
    sizes.push(size);
    // First draw: 95 rejected bytes and one "a"; then a full draw of "0".
    return call++ === 0
      ? Uint8Array.from({ length: size }, (_, i) => (i === 0 ? 26 : 248 + (i % 8)))
      : new Uint8Array(size).fill(52);
  });
  expect(token).toBe("a" + "0".repeat(63));
  expect(sizes).toEqual([96, 96]);
  expect(generateRedisToken((size) => new Uint8Array(size).fill(61))).toBe("9".repeat(64));
});
