import type { Terminal } from "@xterm/xterm";

// xterm commits the textarea suffix on the next task. Chromium can append
// plain insertText in the same task after compositionend. In that case the
// suffix already contains the new text, so a separate input event would put
// it before the committed syllable and then repeat it.
export function orderCompositionInput(term: Terminal) {
  const field = term.textarea!;
  let committed: string | undefined;
  let cancelled = false;
  // prefix excludes every not-yet-sent syllable, even when another
  // composition starts before the previous zero-delay timer has run.
  let prefix = "";
  let compositionStart = "";
  let end: ReturnType<typeof setTimeout> | undefined;
  const reset = () => {
    committed = undefined;
    cancelled = false;
    clearTimeout(end);
  };
  // Two syllables can complete before the first callback runs. That callback
  // then flushes both, leaving the second timer pending after the actual send.
  term.onData((data) => {
    // The previous syllable can drain while the next is still marked.
    if (data && committed === undefined && prefix + data === compositionStart)
      prefix = compositionStart;
    if (
      !cancelled &&
      committed !== undefined &&
      data &&
      committed.endsWith(data)
    )
      reset();
  });
  field.addEventListener("compositionstart", () => {
    if (committed !== field.value) prefix = field.value;
    compositionStart = field.value;
    reset();
  });
  field.addEventListener("compositionend", (e) => {
    reset();
    if (field.value.endsWith(e.data)) {
      committed = field.value;
      cancelled = !e.data && field.value === prefix;
      end = setTimeout(reset, 0);
    }
  });
  term.element!.addEventListener(
    "keydown",
    (e) => {
      if (
        e.target !== field ||
        e.isComposing ||
        [16, 17, 18, 20, 229].includes(e.keyCode)
      )
        return;
      // xterm finalizes synchronously on Backspace/Enter. After cancellation
      // its end offset may still point inside an earlier, already-sent prefix.
      // Clear that stale range before xterm's capturing keydown listener.
      if (cancelled && field.value === committed) field.value = "";
      // A subsequent key may arrive before xterm's deferred commit. Its
      // synchronous path reads only through the last compositionupdate,
      // omitting the insertText suffix we deliberately withheld below.
      if (
        committed !== undefined &&
        field.value === committed &&
        committed.startsWith(prefix)
      ) {
        const pending = committed.slice(prefix.length);
        field.value = "";
        reset();
        if (pending) term.input(pending, true);
        return;
      }
      reset();
    },
    true,
  );
  // xterm registers its own capturing input listener on the textarea.
  term.element!.addEventListener(
    "input",
    (e) => {
      if (
        e.target !== field ||
        committed === undefined ||
        !(e instanceof InputEvent) ||
        e.isComposing ||
        e.inputType !== "insertText" ||
        !e.data ||
        field.value !== committed + e.data
      )
        return;
      if (cancelled) {
        // An empty commit has nothing to send. Keep the cancelled suffix
        // empty until xterm's deferred read (or an intervening Backspace).
        // Its regular input handler still sends the new text exactly once.
        field.value = committed;
        return;
      }
      committed = field.value;
      e.stopImmediatePropagation();
    },
    true,
  );
}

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
