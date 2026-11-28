import {
  DescribeSecretCommand,
  GetSecretValueCommand,
  PutSecretValueCommand,
  UpdateSecretVersionStageCommand,
} from "@aws-sdk/client-secrets-manager";
import { z } from "zod";
const metadata = z.object({ VersionIdsToStages: z.record(z.string(), z.array(z.string())) });
const tokenSchema = z.string().regex(/^[A-Za-z0-9]{32,128}$/);
type Command =
  | DescribeSecretCommand
  | GetSecretValueCommand
  | PutSecretValueCommand
  | UpdateSecretVersionStageCommand;
function labels(input: unknown) {
  const versions = metadata.parse(input).VersionIdsToStages;
  const currents = Object.keys(versions).filter((id) => versions[id]!.includes("AWSCURRENT"));
  const pending = Object.keys(versions).filter((id) =>
    versions[id]!.some((label) => ["AWSPENDING", "FRONTDESK_ROTATING"].includes(label)),
  );
  if (currents.length !== 1 || pending.length > 1) throw new Error("Ambiguous credential state");
  return { versions, current: currents[0]!, pending: pending[0] };
}
const ALPHANUMERIC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/**
 * A 64-character alphanumeric AUTH token. Bytes of 248 or more are discarded, because 248 is the
 * largest multiple of 62 below 256, so every character is equally likely.
 */
export function generateRedisToken(random: (size: number) => Uint8Array) {
  let token = "";
  while (token.length < 64)
    for (const byte of random(96))
      if (byte < 248 && token.length < 64) token += ALPHANUMERIC[byte % 62];
  return tokenSchema.parse(token);
}
export function assertNoMaintenance(input: unknown) {
  if (labels(input).pending) throw new Error("Credential maintenance is incomplete");
}
export function createRotationSecrets(
  send: (command: Command) => Promise<unknown>,
  secret: string,
  generate: () => string,
) {
  const read = async () => labels(await send(new DescribeSecretCommand({ SecretId: secret })));
  return {
    async inspect(id: string) {
      const state = await read();
      return { current: state.current, pending: state.pending, exists: id in state.versions };
    },
    async prepare(id: string) {
      await send(
        new PutSecretValueCommand({
          SecretId: secret,
          ClientRequestToken: id,
          SecretString: tokenSchema.parse(generate()),
          VersionStages: ["AWSPENDING", "FRONTDESK_ROTATING"],
        }),
      );
    },
    async token(id: string) {
      return tokenSchema.parse(
        z
          .object({ SecretString: z.string() })
          .parse(await send(new GetSecretValueCommand({ SecretId: secret, VersionId: id })))
          .SecretString,
      );
    },
    async promote(id: string, previous: string) {
      await send(
        new UpdateSecretVersionStageCommand({
          SecretId: secret,
          VersionStage: "AWSCURRENT",
          MoveToVersionId: id,
          RemoveFromVersionId: previous,
        }),
      );
    },
    async finish(id: string) {
      const state = await read();
      if (state.current !== id || (state.pending && state.pending !== id))
        throw new Error("Unexpected rotation state");
      for (const label of ["AWSPENDING", "FRONTDESK_ROTATING"])
        if (state.versions[id]!.includes(label))
          await send(
            new UpdateSecretVersionStageCommand({
              SecretId: secret,
              VersionStage: label,
              RemoveFromVersionId: id,
            }),
          );
    },
  };
}
