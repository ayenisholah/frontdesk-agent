import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
function expectSafeFailure(script: string, env: Record<string, string>, message: string) {
  try {
    execFileSync(process.execPath, ["--import", "tsx", `infra/bin/${script}.ts`], {
      env: { ...process.env, ...env },
      stdio: "pipe",
    });
    throw new Error("Expected failure");
  } catch (error) {
    const result = error as { status: number; stderr: Buffer };
    expect(result.status).toBe(1);
    expect(result.stderr.toString()).not.toContain("private-invalid-input");
    expect(result.stderr.toString()).toContain(message);
  }
}
it("fails disabled deployment and malformed preflight before contacting providers", () => {
  const env = { DEPLOY_ENABLED: "false", RELEASE_SHA: "private-invalid-input" };
  expectSafeFailure("deploy", env, "Deployment failed.");
  expectSafeFailure("preflight", env, "Release source verification failed.");
}, 30_000);
it("fails disabled Redis rotation before contacting providers or echoing input", () => {
  expectSafeFailure(
    "rotate-redis",
    { MAINTENANCE_ENABLED: "false", ROTATION_ID: "private-invalid-input" },
    "Redis rotation failed.",
  );
}, 30_000);
