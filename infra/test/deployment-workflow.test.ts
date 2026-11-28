import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { expect, it } from "vitest";
const gate = z.object({
  on: z.object({ workflow_dispatch: z.unknown() }).strict(),
  concurrency: z.object({
    group: z.literal("frontdesk-production-release"),
    "cancel-in-progress": z.literal(false),
  }),
  jobs: z.object({
    deploy: z.object({
      if: z.string().includes("refs/heads/main").includes("AWS_DEPLOY_ENABLED == 'true'"),
      environment: z.literal("production"),
      permissions: z
        .object({
          contents: z.literal("read"),
          actions: z.literal("read"),
          "id-token": z.literal("write"),
        })
        .strict(),
      steps: z.array(
        z.object({
          uses: z
            .string()
            .regex(/^[a-zA-Z0-9_./-]+@[a-f0-9]{40}$/)
            .optional(),
        }),
      ),
    }),
  }),
});
it("keeps deployment manual, disabled by default, approved and serialized with pinned actions", () => {
  const workflow: unknown = parse(
    readFileSync(new URL("../../.github/workflows/deploy.yml", import.meta.url), "utf8"),
  );
  const checked = gate.parse(workflow);
  expect(() => gate.parse({ ...checked, on: { pull_request_target: {} } })).toThrow();
  expect(() =>
    gate.parse({ ...checked, jobs: { deploy: { ...checked.jobs.deploy, if: "true" } } }),
  ).toThrow();
  expect(() =>
    gate.parse({
      ...checked,
      jobs: { deploy: { ...checked.jobs.deploy, environment: "unprotected" } },
    }),
  ).toThrow();
});
const maintenance = z.object({
  on: z.object({ workflow_dispatch: z.unknown() }).strict(),
  concurrency: z.object({
    group: z.literal("frontdesk-production-release"),
    "cancel-in-progress": z.literal(false),
  }),
  jobs: z
    .object({
      rotate: z.object({
        if: z.string().includes("refs/heads/main").includes("AWS_MAINTENANCE_ENABLED == 'true'"),
        environment: z.literal("maintenance"),
        permissions: z
          .object({ contents: z.literal("read"), "id-token": z.literal("write") })
          .strict(),
        env: z.object({ ROTATION_ID: z.literal("${{ inputs.rotation_id }}") }),
        steps: z.array(
          z.object({
            uses: z
              .string()
              .regex(/^[a-zA-Z0-9_./-]+@[a-f0-9]{40}$/)
              .optional(),
            run: z
              .string()
              .refine((run) => !run.includes("${{"), "inputs reach scripts only through env")
              .optional(),
          }),
        ),
      }),
    })
    .strict(),
});
it("keeps Redis rotation manual, disabled, approved, serialized with releases and injection-safe", () => {
  const workflow: unknown = parse(
    readFileSync(new URL("../../.github/workflows/rotate-redis.yml", import.meta.url), "utf8"),
  );
  const checked = maintenance.parse(workflow);
  const job = checked.jobs.rotate;
  for (const planted of [
    { ...checked, concurrency: { ...checked.concurrency, group: "maintenance" } },
    { ...checked, jobs: { rotate: { ...job, environment: "production" } } },
    {
      ...checked,
      jobs: { rotate: { ...job, steps: [{ run: "echo ${{ inputs.rotation_id }}" }] } },
    },
    { ...checked, jobs: { rotate: job, extra: {} } },
  ])
    expect(() => maintenance.parse(planted)).toThrow();
});
