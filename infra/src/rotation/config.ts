import { z } from "zod";
const envSchema = z.object({
  MAINTENANCE_ENABLED: z.literal("true"),
  AWS_ACCOUNT_ID: z.string().regex(/^\d{12}$/),
  AWS_REGION: z.literal("eu-west-1"),
  ROTATION_ID: z.uuid(),
  GITHUB_RUN_ID: z.string().regex(/^\d+$/),
  GITHUB_RUN_ATTEMPT: z.string().regex(/^\d+$/),
});
export function parseRotationConfig(input: unknown) {
  const v = envSchema.safeParse(input);
  if (!v.success) throw new Error("Invalid maintenance configuration");
  return {
    account: v.data.AWS_ACCOUNT_ID,
    region: v.data.AWS_REGION,
    id: v.data.ROTATION_ID,
    requestId: `${v.data.GITHUB_RUN_ID}-${v.data.GITHUB_RUN_ATTEMPT}`,
    stack: "frontdesk-pilot-runtime",
  };
}
export function parseRotationTarget(input: unknown, account: string) {
  const stack = z
    .object({
      Stacks: z
        .array(
          z.object({
            StackStatus: z.enum(["CREATE_COMPLETE", "UPDATE_COMPLETE", "UPDATE_ROLLBACK_COMPLETE"]),
            Outputs: z.array(z.object({ OutputKey: z.string(), OutputValue: z.string() })),
          }),
        )
        .length(1),
    })
    .parse(input).Stacks[0]!;
  const values = Object.fromEntries(stack.Outputs.map((o) => [o.OutputKey, o.OutputValue]));
  const v = z
    .object({
      RedisCredentialSecretArn: z
        .string()
        .startsWith(`arn:aws:secretsmanager:eu-west-1:${account}:secret:`),
      RedisReplicationGroupId: z.string().regex(/^[a-zA-Z0-9-]+$/),
      RedisEndpoint: z.string().regex(/^[a-zA-Z0-9.-]+$/),
    })
    .parse(values);
  return {
    secret: v.RedisCredentialSecretArn,
    group: v.RedisReplicationGroupId,
    host: v.RedisEndpoint,
  };
}
