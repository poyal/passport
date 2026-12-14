import type { BrowserWindow } from "electron";
import type { RemoteMessage } from "../../shared/remote";

// The renderer's animation clock can stop independently of WebRTC. Keep the
// retry on the main process clock and never reload a window with live work.
export class ViewerRepaint {
  private pending?: NodeJS.Timeout;
  private retry?: NodeJS.Timeout;
  private serial = 0;
  private checkPeer = false;

  constructor(
    private win: BrowserWindow,
    private post: (win: BrowserWindow, msg: RemoteMessage) => void,
  ) {}

  private available() {
    return (
      !this.win.isDestroyed() &&
      !this.win.isMinimized() &&
      !this.win.webContents.isDestroyed() &&
      !this.win.webContents.isCrashed()
    );
  }

  schedule(checkPeer: boolean) {
    if (!this.available()) return;
    // Unlock, restore and focus often arrive together. An ordinary focus
    // change only repairs the local view.
    this.checkPeer ||= checkPeer;
    this.pending ??= setTimeout(() => {
      const check = this.checkPeer;
      this.cancel();
      if (!this.available()) return;
      const frame = this.serial;
      this.draw(frame, check);
      this.retry = setTimeout(() => {
        if (!this.available() || frame !== this.serial) return;
        console.warn("[Orbit] viewer frame delayed, retrying repaint");
        this.draw(frame, false);
      }, 1500);
    }, 100);
  }

  private draw(frame: number, check: boolean) {
    this.win.webContents.invalidate();
    this.post(this.win, { kind: "viewer-redraw", frame, check });
  }

  painted(frame: number) {
    if (this.serial !== frame || !this.retry) return;
    clearTimeout(this.retry);
    this.retry = undefined;
    if (this.available()) this.win.webContents.invalidate();
  }

  cancel() {
    this.serial++;
    clearTimeout(this.pending);
    clearTimeout(this.retry);
    this.pending = this.retry = undefined;
    this.checkPeer = false;
  }
}
