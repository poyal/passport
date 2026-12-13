// Send the first keystroke immediately. Only adjacent printable input from
// the same mounted panel and lease may share a subsequent request.
export class RemoteInput {
  private pending = "";
  private timer?: ReturnType<typeof setTimeout>;
  private last = -Infinity;
  constructor(private send: (data: string, binary: boolean) => void) {}
  push(data: string, binary = false) {
    if (binary || /[\x00-\x1f\x7f]/.test(data) || data.length >= 4096) {
      this.flush();
      this.send(data, binary);
      return;
    }
    const wait = this.last + 20 - performance.now();
    this.pending += data;
    if (wait <= 0 || this.pending.length >= 4096) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), wait);
  }
  flush() {
    const text = this.pending;
    this.cancel();
    if (text) {
      this.last = performance.now();
      this.send(text, false);
    }
  }
  cancel() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = "";
    this.last = -Infinity;
  }
}
