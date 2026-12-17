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
const event = z.strictObject({
  code: eventCode,
  agoMs: z.int().min(0).max(599999),
  source: z.enum(["local", "peer"]),
});
export type DiagnosticEvent = z.infer<typeof event>;
export const diagnosticEvents = z
  .array(event)
  .min(1)
  .max(100)
  .refine((rows) =>
    rows.every((row, i) => !i || row.agoMs <= rows[i - 1].agoMs),
  );

type Entry = Omit<DiagnosticEvent, "agoMs"> & { at: number };
export class EventTimeline {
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
  record(code: EventCode) {
    const now = Date.now();
    const last = this.rows.at(-1);
    if (
      last?.source === "local" &&
      last.code === code &&
      now >= last.at &&
      now - last.at < 500
    )
      return;
    this.rows.push({ code, at: now, source: "local" });
    this.prune(now);
  }
  // A host may share only its own events. Rebase their ages at receipt,
  // so clocks on different computers need not agree.
  acceptPeer(input: unknown) {
    if (!Array.isArray(input) || input.length > 100) return false;
    const parsed = diagnosticEvents.safeParse(input);
    if (!parsed.success || parsed.data.some((row) => row.source !== "local"))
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
        parsed.data.slice(local.length - 100).map(({ code, agoMs }) => ({
          code,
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
    return this.rows.map(({ code, at, source }) => ({
      code,
      source,
      agoMs: now - at,
    }));
  }
}
