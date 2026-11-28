import { UpdateServiceCommand } from "@aws-sdk/client-ecs";
import { GetMetricStatisticsCommand } from "@aws-sdk/client-cloudwatch";
import { z } from "zod";
import { poll } from "../release/poll";
type Options = {
  update: (c: UpdateServiceCommand) => Promise<unknown>;
  metrics: (c: GetMetricStatisticsCommand) => Promise<unknown>;
  verify: () => Promise<void>;
  clock: () => Date;
  wait: () => Promise<void>;
  cluster: string;
  services: [string, string];
};
const metrics = z.object({
  Datapoints: z.array(z.object({ Timestamp: z.date(), Minimum: z.number() })),
});
export function createRotationConsumers(options: Options) {
  let since = new Date(options.clock().getTime() - 120000);
  return {
    async replace() {
      for (const service of options.services)
        await options.update(
          new UpdateServiceCommand({ cluster: options.cluster, service, forceNewDeployment: true }),
        );
      await options.verify();
      since = options.clock();
    },
    async healthy() {
      await options.verify();
      await poll(
        async () => {
          for (const service of ["api", "worker"]) {
            const result = metrics.parse(
              await options.metrics(
                new GetMetricStatisticsCommand({
                  Namespace: "Frontdesk/Runtime",
                  MetricName: "Ready",
                  Dimensions: [
                    { Name: "Stage", Value: "pilot" },
                    { Name: "Service", Value: service },
                  ],
                  StartTime: since,
                  EndTime: options.clock(),
                  Period: 60,
                  Statistics: ["Minimum"],
                }),
              ),
            );
            const points = result.Datapoints.filter((p) => p.Timestamp > since);
            if (!points.length || points.some((p) => p.Minimum < 1)) return false;
          }
          return true;
        },
        options.wait,
        120,
      );
    },
  };
}
