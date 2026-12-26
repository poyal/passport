import { z } from "zod";
import type { DiagnosticEvent } from "./remote-events";

// Also checked independently by the guide. No arbitrary strings or nested data.
const metric = z.int().min(0).max(1_000_000).optional();
const basic = z.strictObject({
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
});
const stages = basic.extend({
  peerMs: metric,
  peerQueueMs: metric,
  decodeMs: metric,
  outsideMs: metric,
  peerBufferedKiB: metric,
  viewerLagMs: metric,
  peerLagMs: metric,
  orderedMs: metric,
  unorderedMs: metric,
  probeGapMs: metric,
  probes: metric,
  probeTimeouts: metric,
});
const disconnectCounters = {
  rtcDisconnects: metric,
  rtcFailures: metric,
  channelCloses: metric,
  heartbeatTimeouts: metric,
  workspaceTimeouts: metric,
  guideTimeouts: metric,
  queueCloses: metric,
  frameErrors: metric,
  otherCloses: metric,
};
export type DisconnectTrigger = keyof typeof disconnectCounters;
export const diagnosticSamples = z
  .array(
    stages.extend({
      ...disconnectCounters,
      lastReceiveGapMs: metric,
      reconnectMs: metric,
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
const release = z.string().regex(/^\d{1,5}(?:\.\d{1,5}){1,3}$/);
export const diagnosticEnvironment = z.strictObject({
  arch: z.enum(["x64", "arm64"]),
  os: release,
  electron: release,
  chrome: release,
});
export type DiagnosticReport = {
  format: 1;
  version: string;
  platform: "darwin" | "win32";
  samples: DiagnosticSample[];
  events?: DiagnosticEvent[];
  environment?: z.infer<typeof diagnosticEnvironment>;
};

// An older guide rejects unknown counters. Never change the reviewed
// snapshot or retry a submission with an ambiguous delivery result.
export function compatibleReport(
  report: DiagnosticReport,
  level: "basic" | "stages",
): DiagnosticReport {
  const schema =
    level === "stages" ? z.object(stages.shape) : z.object(basic.shape);
  const samples = report.samples
    .map((row) => schema.parse(row))
    .filter((row) => Object.keys(row).length > 1);
  if (!samples.length)
    throw Error("안내 서버를 업데이트하거나 상세 기록을 파일로 저장하세요.");
  return {
    format: 1,
    version: report.version,
    platform: report.platform,
    samples,
  };
}
