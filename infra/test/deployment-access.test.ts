import { Template } from "aws-cdk-lib/assertions";
import { expect, it } from "vitest";
import { createFoundation } from "../src/app";
import { parseInfraConfig } from "../src/config";
import runtimeFixture from "../config/runtime.example.json";
function policy(template: Template, role: string) {
  const [resource] = Object.values(
    template.findResources("AWS::IAM::Policy", {
      Properties: {
        Roles: [
          {
            Ref: Object.keys(
              template.findResources("AWS::IAM::Role", { Properties: { RoleName: role } }),
            )[0],
          },
        ],
      },
    }),
  );
  return JSON.stringify(resource);
}
it("limits OIDC to immutable environment subjects and keeps secret access to maintenance", () => {
  const config = parseInfraConfig({ ...runtimeFixture, deployment: { enabled: true } });
  const { access } = createFoundation(config);
  const template = Template.fromStack(access!);
  const text = JSON.stringify(template.toJSON());
  for (const environment of ["production", "maintenance"])
    expect(text).toContain(
      `repo:ayenisholah@49761315/frontdesk-agent@1441751147:environment:${environment}`,
    );
  const release = policy(template, "frontdesk-pilot-github-release");
  expect(release).toContain("secretsmanager:DescribeSecret");
  expect(release).not.toContain("secretsmanager:GetSecretValue");
  expect(release).not.toContain("elasticache:");
  const maintenance = policy(template, "frontdesk-pilot-github-maintenance");
  expect(maintenance).toContain("secretsmanager:PutSecretValue");
  expect(maintenance).toContain("elasticache:ModifyReplicationGroup");
  expect(maintenance).not.toContain("cloudformation:UpdateStack");
  expect(maintenance).not.toContain("ecr:");
  expect(text).not.toContain("iam:CreateRole");
  expect(text).not.toContain("cloudformation:CreateStack");
  template.resourceCountIs("AWS::IAM::Role", 3);
  template.resourceCountIs("Custom::AWSCDKOpenIdConnectProvider", 0);
}, 30_000);
it("imports an existing provider and rejects deployment access without runtime or matching account", () => {
  const providerArn = "arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com";
  const input = { ...runtimeFixture, deployment: { enabled: true, providerArn } };
  expect(() =>
    parseInfraConfig({
      ...input,
      deployment: {
        enabled: true,
        providerArn: providerArn.replace("token.actions", "tokenXactions"),
      },
    }),
  ).toThrow("Invalid infrastructure configuration");
  const { access } = createFoundation(parseInfraConfig(input));
  Template.fromStack(access!).resourceCountIs("AWS::IAM::OIDCProvider", 0);
  expect(() => parseInfraConfig({ ...input, runtime: undefined })).toThrow(
    "Invalid infrastructure configuration",
  );
  expect(() =>
    parseInfraConfig({
      ...input,
      deployment: {
        enabled: true,
        providerArn: providerArn.replace("111111111111", "222222222222"),
      },
    }),
  ).toThrow("Invalid infrastructure configuration");
}, 30_000);
