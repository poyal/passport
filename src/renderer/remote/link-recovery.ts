import type { DisconnectTrigger } from "../../shared/remote-diagnostics";

export type RecoveryPhase = "waiting" | "restart" | "checking";

// One clock per established connection. A restored route gets one bounded
// wait for ordered data. Repeated transitions cannot move that deadline.
// Only the viewer creates offers, even when both peers lose the route.
export class LinkRecovery {
  private since?: number;
  private reason: DisconnectTrigger = "rtcDisconnects";
  private attempted = false;
  private awaiting = 0;
  private next = 0;
  private sentAt = 0;
  private nextPing = 0;
  private stopped = false;
  private iceInterrupted = false;
  private replyDeadline?: number;
  capable = false;

  constructor(
    private readonly ping: (id: number) => void,
    private readonly phase: (state: RecoveryPhase) => void,
    private readonly restart: () => void,
    private readonly expire: (reason: DisconnectTrigger) => void,
  ) {}

  get waiting() {
    return this.since !== undefined;
  }

  iceLost(reason: DisconnectTrigger = "rtcDisconnects") {
    if (this.stopped) return;
    this.iceInterrupted = true;
    this.lost(reason);
  }

  iceRestored() {
    if (!this.iceInterrupted || this.stopped) return;
    this.iceInterrupted = false;
    if (
      !this.capable ||
      this.since === undefined ||
      this.replyDeadline !== undefined
    )
      return;
    // A connected ICE pair can precede the retransmission of ordered SCTP
    // messages. Keep input paused until a current ping has actually returned.
    const now = performance.now();
    if (now < this.since + 12000)
      this.replyDeadline = Math.min(this.since + 30000, now + 28000);
  }

  lost(reason: DisconnectTrigger = "rtcDisconnects") {
    if (this.stopped) return;
    if (!this.waiting) {
      this.since = performance.now();
      this.reason = reason;
      this.awaiting = 0;
      this.nextPing = 0;
      this.phase("waiting");
    }
    if (reason === "rtcFailures") this.tryRestart();
  }

  private tryRestart() {
    if (this.attempted || !this.capable) return;
    this.attempted = true;
    this.phase("restart");
    this.restart();
  }

  // A reply from before the interruption cannot resume input.
  acknowledged(id: unknown, usable: boolean) {
    if (!this.stopped && usable && this.awaiting && id === this.awaiting) {
      this.awaiting = 0;
      if (this.waiting) {
        this.since = undefined;
        this.iceInterrupted = false;
        this.replyDeadline = undefined;
        this.attempted = false;
        this.phase("checking");
      }
    }
  }

  tick(usable: boolean) {
    if (this.stopped) return;
    const now = performance.now();
    if (!usable) this.lost();
    else if (this.awaiting && now - this.sentAt >= 4000 && !this.waiting)
      this.lost("heartbeatTimeouts");
    if (this.since !== undefined) {
      const elapsed = now - this.since;
      // Allow two timer ticks for ICE to report a ten-second outage ending.
      // Heartbeat-only failures and legacy peers keep the original timeout.
      const pathTimeout =
        this.capable &&
        (this.iceInterrupted || this.replyDeadline !== undefined)
          ? 12000
          : 10000;
      if (
        elapsed >= pathTimeout &&
        (!usable ||
          this.replyDeadline === undefined ||
          now >= this.replyDeadline)
      ) {
        this.stop();
        this.expire(this.reason);
        return;
      }
      // The heartbeat can time out several seconds before ICE disconnects.
      // Starting a new generation just as the old pair comes back can stall
      // ordered file data. Leave four seconds for a genuine route change.
      // ICE can also recover one event before the peer reports connected.
      const restartDelay = this.iceInterrupted ? 8000 : 5000;
      if (
        elapsed >= restartDelay &&
        (this.iceInterrupted || this.replyDeadline === undefined)
      )
        this.tryRestart();
      if (!this.capable && usable) {
        // Older peers still support the workspace probe in Client.
        this.since = undefined;
        this.iceInterrupted = false;
        this.replyDeadline = undefined;
        this.phase("checking");
      }
    }
    if (!usable || !this.capable || this.stopped || now < this.nextPing) return;
    // A reliable, ordered data channel may be very slow. Do not keep
    // replacing the ID while its reply is behind a large screen update.
    if (!this.awaiting) {
      this.awaiting = ++this.next;
      this.sentAt = now;
    }
    this.nextPing = now + (this.waiting ? 1000 : 2000);
    this.ping(this.awaiting);
  }

  stop() {
    this.stopped = true;
    this.iceInterrupted = false;
    this.replyDeadline = undefined;
    this.awaiting = 0;
    this.since = undefined;
  }
}
