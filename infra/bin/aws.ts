import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { assertAccount } from "../src/release/trust";

/** Bounded SDK client options, after confirming the credentials belong to the expected account. */
export async function connect(config: { region: string; account: string }) {
  const options = {
    region: config.region,
    maxAttempts: 2,
    requestHandler: { requestTimeout: 10_000, connectionTimeout: 5_000 },
  };
  assertAccount(
    await new STSClient(options).send(new GetCallerIdentityCommand({})),
    config.account,
  );
  return options;
}
