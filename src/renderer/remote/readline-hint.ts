import type { Terminal } from "@xterm/xterm";
import { z } from "zod";
import { remoteHint, type RemoteMessage } from "../../shared/remote";
import { acceptsHint, showHint } from "../readline-hint";

const frame = remoteHint.extend({
  lease: z.uuidv4(),
  token: z.uuidv4(),
  version: z.int().nonnegative(),
});

// A viewer never searches its own filesystem or reconstructs shell history.
// The host owns the prompt and resolves a single-use token on acceptance.
export function bindViewerHint(
  term: Terminal,
  host: HTMLElement,
  activeLease: () => string | undefined,
) {
  let version = 0,
    revision = 0;
  let offered: z.infer<typeof frame> | undefined;
  const ghost = document.createElement("span");
  const clear = () => {
    ++revision;
    if (offered) ghost.remove();
    offered = undefined;
  };
  const valid = (hint: z.infer<typeof frame>) => {
    const b = term.buffer.active;
    return (
      hint.lease === activeLease() &&
      hint.version === version &&
      term.textarea === document.activeElement &&
      !term.hasSelection() &&
      b.type === "normal" &&
      term.modes.mouseTrackingMode === "none" &&
      b.viewportY === b.baseY &&
      b.cursorX === hint.x &&
      b.cursorY === hint.y &&
      hint.x < term.cols &&
      !b.getLine(b.baseY + b.cursorY)?.translateToString(true, hint.x)
    );
  };
  const controller = new AbortController();
  for (const event of ["focusout", "compositionstart", "pointerdown", "paste"])
    host.addEventListener(event, clear, {
      capture: true,
      signal: controller.signal,
    });
  const listeners = [
    term.onScroll(clear),
    term.onResize(clear),
    term.onSelectionChange(clear),
  ];
  return {
    clear,
    refresh() {
      if (
        offered &&
        (!valid(offered) || !showHint(term, host, ghost, offered.suffix))
      )
        clear();
    },
    reset() {
      clear();
      version = 0;
    },
    input() {
      clear();
      return ++version;
    },
    receive(msg: RemoteMessage) {
      const parsed = frame.safeParse(msg);
      if (!parsed.success) return;
      const hint = parsed.data;
      if (hint.lease !== activeLease() || hint.version !== version) return;
      clear();
      const ticket = revision;
      // Earlier screen/output frames may still be in xterm's parser queue.
      term.write("", () => {
        if (
          ticket === revision &&
          valid(hint) &&
          showHint(term, host, ghost, hint.suffix)
        )
          offered = hint;
      });
    },
    key(event: KeyboardEvent) {
      if (event.type !== "keydown") return;
      const hint = offered;
      clear();
      if (hint && acceptsHint(event) && valid(hint)) return hint.token;
    },
    dispose() {
      clear();
      controller.abort();
      listeners.forEach((listener) => listener.dispose());
    },
  };
}
