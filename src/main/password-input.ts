import type { BrowserWindow } from "electron";

// Only take ownership of an input source that Passport actually switched.
// Repeated focus events must not override the user's manual selection.
export function bindPasswordInput(
  win: BrowserWindow,
  enabled: () => boolean,
  change: (handle: Buffer, active: boolean) => boolean,
) {
  let owner: Buffer | undefined;
  const release = () => {
    if (!owner) return;
    const handle = owner;
    owner = undefined;
    try {
      change(handle, false);
    } catch {
      // Do not interrupt input when the OS no longer has that window.
    }
  };
  const contents = win.webContents;
  contents.ipc.on("passport:password-focus", (event, active: unknown) => {
    if (event.senderFrame !== contents.mainFrame || typeof active !== "boolean")
      return;
    if (!active) return release();
    if (owner || !win.isFocused() || !contents.isFocused() || !enabled())
      return;
    try {
      const handle = win.getNativeWindowHandle();
      if (change(handle, true)) owner = handle;
    } catch {
      // Unsupported input methods keep their existing behavior.
    }
  });
  win.on("blur", release);
  win.on("closed", release);
  contents.on("render-process-gone", release);
  contents.on("did-start-loading", release);
}

// Observe terminal modes only. A prompt can appear before the process disables
// echo, and completing a hidden read need not produce any terminal output.
export function watchHiddenInput(
  read: () => boolean,
  notify: (value: boolean) => void,
  active: () => boolean = () => false,
) {
  let hidden = false;
  let last = -Infinity;
  let timer: ReturnType<typeof setTimeout>;
  let interval = active() ? 75 : 1000;
  let stopped = false;
  const dispose = () => {
    stopped = true;
    clearTimeout(timer);
  };
  const check = (output: boolean) => {
    if (stopped) return;
    last = performance.now();
    let next = false;
    try {
      next = read();
    } catch {
      dispose();
    }
    // Sample promptly after output and while echo is off. Silent shells
    // need only an occasional fallback for reads without a prompt.
    if (!stopped) {
      const delay = next ? 75 : output ? 30 : active() ? 75 : 1000;
      if (interval === delay) {
        timer.refresh();
      } else {
        interval = delay;
        clearTimeout(timer);
        timer = setTimeout(idle, interval).unref();
      }
    }
    if (next === hidden) return;
    hidden = next;
    notify(next);
  };
  const idle = () => check(false);
  timer = setTimeout(idle, interval).unref();
  return {
    activate() {
      check(true);
    },
    output() {
      if (performance.now() - last >= 12) check(true);
    },
    dispose,
  };
}
