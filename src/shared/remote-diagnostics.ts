import { z } from "zod";

// Also checked independently by the guide. No arbitrary strings or nested data.
const metric = z.int().min(0).max(1_000_000).optional();
export const diagnosticSamples = z
  .array(
    z.strictObject({
      agoSec: z.int().min(0).max(595).multipleOf(5),
      inputs: metric,
      replies: metric,
      failures: metric,
      slowReplies: metric,
      disconnects: metric,
      recoveries: metric,
      receivedKiB: metric,
      sentKiB: metric,
      bufferedKiB: metric,
      queueMs: metric,
      replyMs: metric,
      hostMs: metric,
      renderMs: metric,
      rttMs: metric,
      pending: metric,
    }),
  )
  .min(1)
  .max(120)
  .refine((rows) =>
    rows.every(
      (row, i) =>
        Object.keys(row).length > 1 && (!i || row.agoSec < rows[i - 1].agoSec),
    ),
  );

export type DiagnosticSample = z.infer<typeof diagnosticSamples>[number];
export type DiagnosticReport = {
  format: 1;
  version: string;
  platform: "darwin" | "win32";
  samples: DiagnosticSample[];
};
