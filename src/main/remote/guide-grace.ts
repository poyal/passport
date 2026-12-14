export const guideGraceMs = 5 * 60 * 1000;

// Repeated reconnect attempts must never renew an unverified session.
export class GuideGrace {
  private deadline?: number;
  private timer?: NodeJS.Timeout;
  constructor(private expired: () => void) {}
  get waiting() {
    return this.deadline !== undefined;
  }
  get overdue() {
    return this.deadline !== undefined && Date.now() >= this.deadline;
  }
  update(verified: boolean) {
    if (verified) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.deadline = undefined;
    } else if (!this.waiting) {
      this.deadline = Date.now() + guideGraceMs;
      this.timer = setTimeout(this.expired, guideGraceMs);
      this.timer.unref();
    }
  }
}
