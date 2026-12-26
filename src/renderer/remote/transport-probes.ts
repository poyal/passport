import type { Diagnostics } from "./diagnostics";

// These streams share one transport. A fast echo on one while the other
// stalls suggests an ordered-stream wait, not proof of packet loss.
export const probeLabel = "passport-probe-v1";
const tick = 500;
const expiry = 5000;
type Pair = { start: number; ordered?: number; unordered?: number };

export class TransportProbes {
  private channel?: RTCDataChannel;
  private timer?: number;
  private lastTick = 0;
  private next = 0;
  private activeUntil = 0;
  private lastEcho = -Infinity;
  private lastOrdered = -Infinity;
  private counter = 0;
  private pending = new Map<number, Pair>();
  private lag = 0;
  private lagAt = 0;
  private lastPair?: { orderedMs: number; unorderedMs: number; at: number };

  constructor(
    private log: Diagnostics | undefined,
    private ordered: (value: number) => void,
    private allowed: () => boolean,
  ) {}

  attach(dc: RTCDataChannel) {
    if (
      this.channel ||
      dc.ordered ||
      dc.maxRetransmits !== 0 ||
      dc.label !== probeLabel
    ) {
      dc.close();
      return;
    }
    this.channel = dc;
    dc.binaryType = "arraybuffer";
    dc.onmessage = ({ data }) => {
      if (!(data instanceof ArrayBuffer) || data.byteLength !== 4) return;
      if (!this.allowed()) return;
      const id = new Uint32Array(data)[0];
      if (this.log) this.arrive(id, "unordered");
      else if (
        performance.now() - this.lastEcho >= 100 &&
        dc.readyState === "open" &&
        !dc.bufferedAmount
      ) {
        this.lastEcho = performance.now();
        try {
          dc.send(data);
        } catch {
          this.close();
        }
      }
    };
    dc.onclose = dc.onerror = () => this.close();
    this.lastTick = performance.now();
    this.timer = window.setInterval(() => this.poll(), tick);
  }

  input() {
    this.activeUntil = performance.now() + expiry;
  }
  snapshot() {
    if (!this.lastPair) return;
    const { orderedMs, unorderedMs, at } = this.lastPair;
    const ageMs = Math.round(performance.now() - at);
    if (ageMs >= 0 && ageMs < 10000) return { orderedMs, unorderedMs, ageMs };
  }
  delay() {
    const now = performance.now();
    if (!this.channel) return undefined;
    return Math.round(
      Math.max(
        0,
        now - this.lastTick - tick,
        now - this.lagAt < expiry ? this.lag : 0,
      ),
    );
  }
  private poll() {
    const now = performance.now();
    const lag = Math.max(0, now - this.lastTick - tick);
    this.lastTick = now;
    if (lag >= this.lag || now - this.lagAt >= expiry) {
      this.lagAt = now;
      this.lag = lag;
    }
    if (!this.log) return;
    this.log.peak("viewerLagMs", lag);
    for (const [id, pair] of this.pending) {
      if (now - pair.start < expiry) break;
      if (pair.unordered === undefined) this.log.add("probeTimeouts");
      this.pending.delete(id);
    }
    const dc = this.channel;
    if (
      !dc ||
      dc.readyState !== "open" ||
      dc.bufferedAmount ||
      (now < this.next && now > this.activeUntil) ||
      !this.allowed()
    )
      return;
    const id = ++this.counter;
    try {
      dc.send(new Uint32Array([id]));
    } catch {
      this.close();
      return;
    }
    this.next = now + expiry;
    this.pending.set(id, { start: now });
    this.log.add("probes");
    this.ordered(id);
  }

  orderedEcho(id: unknown) {
    if (
      typeof id !== "number" ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !this.channel
    )
      return;
    if (this.log) this.arrive(id, "ordered");
    else if (performance.now() - this.lastOrdered >= 100) {
      this.lastOrdered = performance.now();
      this.ordered(id);
    }
  }
  private arrive(id: number, stream: "ordered" | "unordered") {
    const pair = this.pending.get(id);
    if (!pair || pair[stream] !== undefined) return;
    const elapsed = performance.now() - pair.start;
    if (elapsed >= expiry) return;
    pair[stream] = elapsed;
    this.log!.peak(stream === "ordered" ? "orderedMs" : "unorderedMs", elapsed);
    if (pair.ordered !== undefined && pair.unordered !== undefined) {
      this.lastPair = {
        orderedMs: Math.round(pair.ordered),
        unorderedMs: Math.round(pair.unordered),
        at: performance.now(),
      };
      this.log!.peak("probeGapMs", Math.max(0, pair.ordered - pair.unordered));
      this.pending.delete(id);
    }
  }
  close() {
    // The probe channel can close just before the main channel. Keep its
    // last complete measurement available until snapshot() ages it out.
    clearInterval(this.timer);
    this.pending.clear();
    const dc = this.channel;
    this.channel = undefined;
    if (dc) {
      dc.onclose = dc.onerror = dc.onmessage = null;
      dc.close();
    }
  }
}
