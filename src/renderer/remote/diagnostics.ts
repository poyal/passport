import type { DiagnosticSample } from "../../shared/remote-diagnostics";

type Counters = Omit<DiagnosticSample, "agoSec">;
const bucket = () => Math.floor(Date.now() / 5000);
const limit = (n: number) => Math.min(1_000_000, Math.max(0, Math.round(n)));

// Only the viewer owns this ring. No key contents, absolute keystroke times,
// remote strings, terminal ids or addresses in the diagnostic data.
export class Diagnostics {
  private rows = new Map<number, Counters>();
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
      | "recoveries",
  ) {
    const row = this.row();
    row[field] = limit((row[field] ?? 0) + 1);
  }
  peak(
    field:
      | "queueMs"
      | "replyMs"
      | "hostMs"
      | "renderMs"
      | "rttMs"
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
  reply(elapsed: number, host: unknown) {
    this.add("replies");
    if (elapsed >= 200) this.add("slowReplies");
    this.peak("replyMs", elapsed);
    this.peak("hostMs", host);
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
