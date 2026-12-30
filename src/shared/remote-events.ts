import { z } from "zod";

// Only reviewed categories cross IPC or the wire. Never store an Error,
// console arguments, a device identifier, or a wall clock in a report.
export const eventCode = z.enum([
  "connecting",
  "retry",
  "connected",
  "workspaceReady",
  "iceChecking",
  "iceConnected",
  "iceDisconnected",
  "iceFailed",
  "routeChanged",
  "channelError",
  "signalFailed",
  "sendFailed",
  "requestFailed",
  "requestTimeout",
  "ipcFailed",
  "appError",
  "online",
  "offline",
  "suspend",
  "resume",
  "guideLost",
  "guideRestored",
  "rtcDisconnects",
  "rtcFailures",
  "channelCloses",
  "heartbeatTimeouts",
  "workspaceTimeouts",
  "guideTimeouts",
  "queueCloses",
  "frameErrors",
  "otherCloses",
  "slowReply",
  "probeTimeout",
  "linkClosed",
]);
export type EventCode = z.infer<typeof eventCode>;
const metric = z.int().min(0).max(1_000_000);
const position = z.int().min(1).max(10_000_000);
export const errorCategory = z.enum([
  "Error",
  "TypeError",
  "ReferenceError",
  "RangeError",
  "SyntaxError",
  "URIError",
  "AggregateError",
  "AbortError",
  "InvalidStateError",
  "NetworkError",
  "NotAllowedError",
  "NotFoundError",
  "NotSupportedError",
  "SecurityError",
  "OperationError",
  "QuotaExceededError",
  "DataCloneError",
  "TimeoutError",
  "ResizeObserverLoop",
  "ReadNull",
  "ReadUndefined",
  "NotCallable",
  "StackOverflow",
  "Unknown",
]);
export const rtcError = z.enum([
  "data-channel-failure",
  "dtls-failure",
  "fingerprint-failure",
  "sctp-failure",
  "sdp-syntax-error",
  "hardware-encoder-error",
  "hardware-encoder-not-available",
  "unknown",
]);
const appFailure = z.strictObject({
  kind: z.enum(["exception", "rejection"]),
  category: errorCategory,
  site: z.strictObject({ line: position, column: position }).optional(),
});
export type AppFailure = z.infer<typeof appFailure>;
export const requestCause = z.enum([
  "EACCES",
  "EPERM",
  "ENOENT",
  "EEXIST",
  "ENOSPC",
  "EIO",
  "EBUSY",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EINVAL",
  "validation",
  "noLink",
  "queueFull",
]);
const operation = z.enum([
  "connect",
  "watch",
  "history",
  "control",
  "input",
  "layout",
  "files",
  "transfer",
  "share",
  "probe",
  "device-usage",
  "retire",
  "other",
]);
const detail = z.union([
  appFailure,
  z.strictObject({ operation, cause: requestCause.optional() }),
  z.strictObject({ via: z.enum(["channel", "error", "connection"]) }),
  z.strictObject({ rtcError, sctpCause: z.int().min(0).max(65535).optional() }),
]);
export type EventDetail = z.infer<typeof detail>;
const candidate = z.enum(["host", "prflx", "srflx"]);
export const diagnosticRoute = z.strictObject({
  local: candidate,
  remote: candidate,
  protocol: z.enum(["udp", "tcp"]),
  rttMs: metric.optional(),
});
export type DiagnosticRoute = z.infer<typeof diagnosticRoute>;
const context = z.strictObject({
  online: z.boolean(),
  hidden: z.boolean(),
  pending: metric.optional(),
  link: z
    .strictObject({
      rtc: z.enum([
        "new",
        "connecting",
        "connected",
        "disconnected",
        "failed",
        "closed",
      ]),
      ice: z.enum([
        "new",
        "checking",
        "connected",
        "completed",
        "disconnected",
        "failed",
        "closed",
      ]),
      channel: z.enum(["none", "connecting", "open", "closing", "closed"]),
      sctp: z.enum(["none", "connecting", "connected", "closed"]),
      receiveGapMs: metric,
      queuedKiB: metric,
      bufferedKiB: metric,
      lagMs: metric.optional(),
      route: diagnosticRoute.extend({ ageMs: metric }).optional(),
      probe: z
        .strictObject({ orderedMs: metric, unorderedMs: metric, ageMs: metric })
        .optional(),
    })
    .optional(),
  remoteUsage: z
    .strictObject({
      cpu: z.int().min(0).max(100),
      memory: z.int().min(0).max(100),
      ageMs: z.int().min(0).max(9999),
    })
    .optional(),
});
export type EventContext = z.infer<typeof context>;
export const incidents = new Set<EventCode>([
  "appError",
  "requestFailed",
  "requestTimeout",
  "channelError",
  "ipcFailed",
  "sendFailed",
  "signalFailed",
  "slowReply",
  "probeTimeout",
  "rtcDisconnects",
  "rtcFailures",
  "channelCloses",
  "heartbeatTimeouts",
  "workspaceTimeouts",
  "guideTimeouts",
  "queueCloses",
  "frameErrors",
  "otherCloses",
]);
const fields = {
  code: eventCode,
  detail: detail.optional(),
  context: context.optional(),
};
function validInfo(row: {
  code: EventCode;
  detail?: EventDetail;
  context?: EventContext;
}) {
  if (row.context && !incidents.has(row.code)) return false;
  const d = row.detail;
  if (!d) return true;
  if ("kind" in d) return row.code === "appError";
  if ("via" in d) return row.code === "channelCloses";
  if ("rtcError" in d) return row.code === "channelError";
  return row.code === "requestFailed" || row.code === "requestTimeout";
}
export const eventInfo = z.strictObject(fields).refine(validInfo);
const event = z
  .strictObject({
    ...fields,
    agoMs: z.int().min(0).max(599999),
    source: z.enum(["local", "peer"]),
  })
  .refine(validInfo)
  .refine((r) => r.source === "local" || !r.context?.remoteUsage);
export type DiagnosticEvent = z.infer<typeof event>;
export const diagnosticEvents = z
  .array(event)
  .min(1)
  .max(100)
  .refine((rows) =>
    rows.every((row, i) => !i || row.agoMs <= rows[i - 1].agoMs),
  );

export function basicEvents(rows: DiagnosticEvent[]) {
  return rows.map(({ code, source, agoMs }) => ({ code, source, agoMs }));
}

type Entry = Omit<DiagnosticEvent, "agoMs"> & { at: number };
export class EventTimeline {
  capture?: () => EventContext;
  private rows: Entry[] = [];
  private expiry?: ReturnType<typeof setTimeout>;

  private prune(now: number) {
    this.rows = this.rows
      .filter((row) => row.at <= now && row.at > now - 600000)
      .slice(-100);
    if (this.expiry !== undefined) return;
    const first = this.rows[0];
    if (!first) return;
    this.expiry = setTimeout(
      () => {
        this.expiry = undefined;
        this.prune(Date.now());
      },
      first.at + 600000 - now,
    );
    this.expiry.unref?.();
  }
  clear() {
    clearTimeout(this.expiry);
    this.expiry = undefined;
    this.rows = [];
  }
  record(code: EventCode, detail?: EventDetail, context?: EventContext) {
    const now = Date.now();
    const last = this.rows.at(-1);
    if (
      last?.source === "local" &&
      last.code === code &&
      (!detail || JSON.stringify(last.detail) === JSON.stringify(detail)) &&
      now >= last.at &&
      now - last.at < 500
    )
      return;
    if (!context && incidents.has(code)) context = this.capture?.();
    this.rows.push({
      code,
      at: now,
      source: "local",
      ...(detail && { detail }),
      ...(context && { context }),
    });
    this.prune(now);
  }
  // A host may share only its own events. Rebase their ages at receipt,
  // so clocks on different computers need not agree.
  acceptPeer(input: unknown) {
    if (!Array.isArray(input) || input.length > 100) return false;
    const parsed = diagnosticEvents.safeParse(input);
    if (
      !parsed.success ||
      parsed.data.some(
        (row) => row.source !== "local" || row.context?.remoteUsage,
      )
    )
      return false;
    const now = Date.now();
    // Sharing a full remote log must not evict the evidence of a local outage.
    this.prune(now);
    const local = this.rows
      .filter((r) => r.source === "local")
      .slice(-Math.max(50, 100 - parsed.data.length));
    this.clear();
    this.rows = local
      .concat(
        parsed.data.slice(local.length - 100).map(({ agoMs, ...row }) => ({
          ...row,
          at: now - agoMs,
          source: "peer" as const,
        })),
      )
      .sort((a, b) => a.at - b.at);
    this.prune(now);
    return true;
  }
  snapshot(): DiagnosticEvent[] {
    const now = Date.now();
    this.prune(now);
    return this.rows.map(({ at, ...row }) => ({
      ...row,
      agoMs: now - at,
    }));
  }
}
