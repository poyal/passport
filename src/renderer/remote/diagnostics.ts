import type {
  DiagnosticSample,
  DiagnosticReport,
  DisconnectTrigger,
} from "../../shared/remote-diagnostics";
import { EventTimeline } from "../../shared/remote-events";

// Format the cumulative WebRTC counters only. Diagnostic samples stay in KiB.
export function trafficLabel(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let unit = 0;
  while (unit < units.length - 1 && Math.round(bytes * 10) / 10 >= 1024) {
    bytes /= 1024;
    unit++;
  }
  return Math.round(bytes * 10) / 10 + " " + units[unit];
}

type Counters = Omit<DiagnosticSample, "agoSec">;
const bucket = () => Math.floor(Date.now() / 5000);
const limit = (n: number) => Math.min(1_000_000, Math.max(0, Math.round(n)));

// Only the viewer owns this ring. No key contents, absolute keystroke times,
// remote strings, terminal ids or addresses in the diagnostic data.
export class Diagnostics {
  environment?: DiagnosticReport["environment"];
  readonly events = new EventTimeline();
  private rows = new Map<number, Counters>();
  private disconnectedAt?: number;
  disconnected(trigger: DisconnectTrigger, receiveGap?: number) {
    // A failed retry cannot start a second outage or replace its original trigger.
    if (this.disconnectedAt !== undefined) return;
    this.disconnectedAt = performance.now();
    this.events.record(trigger);
    this.add("disconnects");
    this.add(trigger);
    this.peak("lastReceiveGapMs", receiveGap);
  }
  workspaceReady() {
    this.events.record("workspaceReady");
    if (this.disconnectedAt === undefined) return;
    const elapsed = performance.now() - this.disconnectedAt;
    this.disconnectedAt = undefined;
    if (elapsed <= 600000) this.peak("reconnectMs", elapsed);
  }
  private prune(at: number) {
    for (const t of this.rows.keys()) {
      if (t > at || at - t >= 120) this.rows.delete(t);
    }
  }
  private row() {
    const t = bucket();
    let row = this.rows.get(t);
    if (!row) {
      this.prune(t);
      row = {};
      this.rows.set(t, row);
    }
    return row;
  }
  add(
    field:
      | "inputs"
      | "replies"
      | "slowReplies"
      | "failures"
      | "disconnects"
      | DisconnectTrigger
      | "recoveries"
      | "probes"
      | "probeTimeouts",
  ) {
    if (field === "probeTimeouts") this.events.record("probeTimeout");
    const row = this.row();
    row[field] = limit((row[field] ?? 0) + 1);
  }
  peak(
    field:
      | "queueMs"
      | "lastReceiveGapMs"
      | "reconnectMs"
      | "replyMs"
      | "hostMs"
      | "renderMs"
      | "rttMs"
      | "viewerLagMs"
      | "peerLagMs"
      | "orderedMs"
      | "unorderedMs"
      | "probeGapMs"
      | "pending"
      | "bufferedKiB",
    value: unknown,
  ) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
      return;
    const row = this.row();
    row[field] = Math.max(row[field] ?? 0, limit(value));
  }
  traffic(field: "receivedKiB" | "sentKiB", bytes: number) {
    const row = this.row();
    row[field] = Math.min(1_000_000, (row[field] ?? 0) + bytes / 1024);
  }
  reply(
    elapsed: number,
    host: unknown,
    detail?: Readonly<Record<string, unknown>>,
  ) {
    this.add("replies");
    if (elapsed >= 200) {
      this.add("slowReplies");
      this.events.record("slowReply");
    }
    this.peak("hostMs", host);
    this.peak("peerLagMs", detail?.peerLagMs);
    const row = this.row();
    // Pair the slowest reply with its own stages. Never subtract peaks
    // from different inputs or clocks on different machines.
    if (row.replyMs !== undefined && row.replyMs >= limit(elapsed)) return;
    row.replyMs = limit(elapsed);
    delete row.peerMs;
    delete row.peerQueueMs;
    delete row.peerBufferedKiB;
    delete row.decodeMs;
    delete row.outsideMs;
    const { peerMs, peerQueueMs, decodeMs, peerBufferedKiB } = detail ?? {};
    const valid = (n: unknown): n is number =>
      typeof n === "number" &&
      Number.isSafeInteger(n) &&
      n >= 0 &&
      n <= 1_000_000;
    if (valid(decodeMs)) row.decodeMs = decodeMs;
    if (
      !valid(peerMs) ||
      !valid(decodeMs) ||
      peerMs + decodeMs > row.replyMs + 1
    )
      return;
    row.peerMs = peerMs;
    if (valid(peerQueueMs) && peerQueueMs <= peerMs)
      row.peerQueueMs = peerQueueMs;
    if (valid(peerBufferedKiB)) row.peerBufferedKiB = peerBufferedKiB;
    row.outsideMs = Math.max(0, row.replyMs - peerMs - decodeMs);
  }
  snapshot(): DiagnosticSample[] {
    const now = bucket();
    this.prune(now);
    return Array.from(this.rows, ([t, data]) => {
      const row = { ...data, agoSec: (now - t) * 5 };
      if (row.receivedKiB !== undefined)
        row.receivedKiB = Math.ceil(row.receivedKiB);
      if (row.sentKiB !== undefined) row.sentKiB = Math.ceil(row.sentKiB);
      return row;
    }).sort((a, b) => b.agoSec - a.agoSec);
  }
}
