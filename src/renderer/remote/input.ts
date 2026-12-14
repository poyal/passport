import {
  defaultShortcuts,
  shortcutMatch,
  type ShortcutEvent,
} from "../../shared/shortcuts";

// Send the first keystroke immediately. Only adjacent printable input from
// the same mounted panel and lease may share a subsequent request.
export class RemoteInput {
  private pending = "";
  private timer?: ReturnType<typeof setTimeout>;
  private last = -Infinity;
  startedAt = 0;
  constructor(private send: (data: string, binary: boolean) => void) {}
  push(data: string, binary = false) {
    if (binary || /[\x00-\x1f\x7f]/.test(data) || data.length >= 4096) {
      this.flush();
      this.startedAt = performance.now();
      this.send(data, binary);
      return;
    }
    // Keep key repeats and normal typing out of the coalescing window.
    const wait = this.last + 5 - performance.now();
    if (!this.pending) this.startedAt = performance.now();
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

// A read-only xterm doesn't emit onData. Detect intent before xterm handles
// the key, leaving selection, copy, view shortcuts and scrolling alone.
export function needsControl(
  e: ShortcutEvent,
  selection: boolean,
  mac: boolean,
) {
  if (e.isComposing || e.keyCode === 229 || e.key === "Process") return true;
  if ((e.metaKey || e.ctrlKey) && e.code === "KeyV") return true;
  if (
    (e.metaKey && e.key !== "Backspace") ||
    (e.ctrlKey && e.code === "KeyC" && selection)
  )
    return false;
  if (e.ctrlKey || e.altKey) {
    const keys = defaultShortcuts[mac ? "darwin" : "win32"];
    if (
      [
        keys.previousPane,
        keys.nextPane,
        keys.zoomIn,
        keys.zoomOut,
        keys.zoomReset,
        keys.search,
        keys.newTab,
        keys.activity,
      ].some((binding) => shortcutMatch(e, binding, mac))
    )
      return false;
  }
  if (e.shiftKey && ["PageUp", "PageDown", "Home", "End"].includes(e.key))
    return false;
  return (
    e.key.length === 1 ||
    [
      "Backspace",
      "Delete",
      "Enter",
      "Escape",
      "Tab",
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
      "PageUp",
      "PageDown",
      "Insert",
      "Dead",
    ].includes(e.key) ||
    /^F(?:[1-9]|1[0-2])$/.test(e.key)
  );
}
