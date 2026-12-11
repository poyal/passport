import type { Terminal } from "@xterm/xterm";

/** Finish AppKit marked text before sending a paste or a modified Return. */
export function commitMacComposition(term: Terminal, active: boolean) {
  const textarea = term.textarea;
  if (textarea && textarea === document.activeElement && active) {
    // xterm clears its textarea on blur before its deferred compositionend
    // callback reads the committed suffix. Keep the buffer for this internal
    // focus cycle, including its prefix from earlier composed syllables.
    const value = textarea.value;
    let committed = "";
    const end = (event: CompositionEvent) => {
      committed = event.data;
    };
    textarea.addEventListener("compositionend", end);
    textarea.blur();
    textarea.removeEventListener("compositionend", end);
    textarea.value = value;
    term.focus();
    // AppKit can echo the same commit as insertText as this key returns.
    if (committed) {
      const listeners = new AbortController();
      const options = { capture: true, signal: listeners.signal };
      textarea.addEventListener(
        "beforeinput",
        (event) => {
          if (event.inputType === "insertText" && event.data === committed) {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
          listeners.abort();
        },
        options,
      );
      for (const type of ["keydown", "keyup", "blur"])
        textarea.addEventListener(type, () => listeners.abort(), options);
      setTimeout(() => listeners.abort(), 0);
    }
  }
  // Chromium commits marked text on blur. xterm emits that commit on the
  // following task, before a paste or explicit newline may reach the PTY.
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}
