import type { DisconnectTrigger } from "../../shared/remote-diagnostics";

export type RecoveryPhase = "waiting" | "restart" | "checking";

// One clock per established connection. ICE changes cannot prolong an outage.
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
    if (now < this.since + 10000)
      this.replyDeadline = Math.min(this.since + 15000, now + 9000);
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
      if (
        elapsed >= 10000 &&
        (!usable ||
          this.replyDeadline === undefined ||
          now >= this.replyDeadline)
      ) {
        this.stop();
        this.expire(this.reason);
        return;
      }
      if (elapsed >= 5000) this.tryRestart();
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
