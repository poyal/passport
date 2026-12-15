import type { Terminal } from "@xterm/xterm";
import type { bindPromptEditor } from "./prompt-edit";
import type { RemoteHint } from "../shared/remote";

type Editor = ReturnType<typeof bindPromptEditor>;

export function showHint(
  term: Terminal,
  host: HTMLElement,
  ghost: HTMLSpanElement,
  suffix: string,
) {
  ghost.className = "readline-hint";
  ghost.setAttribute("aria-hidden", "true");
  const screen = host.querySelector<HTMLElement>(".xterm-screen");
  if (!screen || !screen.clientWidth) return false;
  const b = term.buffer.active;
  const cellWidth = screen.clientWidth / term.cols;
  const cellHeight = screen.clientHeight / term.rows;
  ghost.textContent = suffix;
  Object.assign(ghost.style, {
    position: "absolute",
    pointerEvents: "none",
    userSelect: "none",
    zIndex: "6",
    opacity: "0.55",
    color: term.options.theme?.foreground || "inherit",
    whiteSpace: "pre",
    fontFamily: term.options.fontFamily,
    fontSize: term.options.fontSize + "px",
    lineHeight: cellHeight + "px",
    left: b.cursorX * cellWidth + "px",
    top: b.cursorY * cellHeight + "px",
    width: "max-content",
  });
  screen.appendChild(ghost);
  // Never accept hidden text beyond the right edge.
  if (ghost.offsetLeft + ghost.offsetWidth > screen.clientWidth) {
    ghost.remove();
    return false;
  }

  return true;
}

export function acceptsHint(event: KeyboardEvent) {
  return (
    event.type === "keydown" &&
    event.key === "ArrowRight" &&
    !event.repeat &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.shiftKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey
  );
}

// The ghost never enters the terminal buffer. Only an explicit unmodified
// Right at the same prompt and cursor may turn the displayed suffix into input.
export function bindReadlineHint(
  term: Terminal,
  host: HTMLElement,
  editor: Editor,
  allowed: () => boolean,
  lookup: (draft: string, generation: string) => Promise<string | undefined>,
  insert: (text: string, generation: string) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let offered:
    | {
        prompt: NonNullable<ReturnType<Editor["prompt"]>>;
        draft: string;
        suffix: string;
      }
    | undefined;
  const ghost = document.createElement("span");
  let forward: ((hint: RemoteHint) => void) | undefined;
  const clear = () => {
    if (!timer && !offered) return;
    ++revision;
    clearTimeout(timer);
    timer = undefined;
    offered = undefined;
    ghost.remove();
  };
  const read = () => {
    const prompt = editor.prompt();
    if (
      !prompt?.readline ||
      !editor.available() ||
      !allowed() ||
      (!forward &&
        (term.textarea !== document.activeElement || term.hasSelection()))
    )
      return;
    const b = term.buffer.active;
    const y = b.baseY + b.cursorY;
    if (
      (!forward && b.viewportY !== b.baseY) ||
      y !== prompt.marker.line ||
      b.cursorX <= prompt.column ||
      b.cursorX >= term.cols
    )
      return;
    const row = b.getLine(y);
    if (
      !row ||
      row.translateToString(true, b.cursorX) ||
      b.getLine(y + 1)?.isWrapped
    )
      return;
    const draft = row.translateToString(false, prompt.column, b.cursorX);
    if (draft.length < 2 || draft.length > 1024 || /^\s/.test(draft)) return;
    return { prompt, draft };
  };
  const update = () => {
    if (!editor.prompt()?.readline) {
      if (timer || offered) clear();
      return;
    }
    clear();
    const ticket = revision;
    // Wait for an actual Readline echo. Do not predict edits from key events.
    timer = setTimeout(async () => {
      const before = read();
      if (!before) return;
      const { prompt, draft } = before;
      const suffix = await lookup(draft, prompt.generation).catch(
        () => undefined,
      );
      if (!suffix || ticket !== revision) return;
      const current = read();
      if (current?.prompt !== prompt || current.draft !== draft) return;
      if (forward) {
        const b = term.buffer.active;
        forward({ suffix, x: b.cursorX, y: b.cursorY });
      } else if (showHint(term, host, ghost, suffix))
        offered = { prompt, draft, suffix };
    }, 85);
  };
  const clearLocal = () => {
    if (!forward) clear();
  };
  const subscriptions = [
    term.onWriteParsed(update),
    term.onData(clear),
    term.onScroll(clearLocal),
    term.onResize(clear),
    term.onSelectionChange(clearLocal),
  ];
  const controller = new AbortController();
  for (const event of ["focusout", "compositionstart", "mousedown"])
    host.addEventListener(event, clearLocal, {
      capture: true,
      signal: controller.signal,
    });
  return {
    clear,
    // Focus and viewport belong to the controlling viewer while leased.
    forwardTo(push: (hint: RemoteHint) => void) {
      forward = push;
      update();
      return () => {
        if (forward !== push) return;
        forward = undefined;
        update();
      };
    },
    key(event: KeyboardEvent) {
      if (event.type !== "keydown") return false;
      const hint = offered;
      clear();
      if (!hint || !acceptsHint(event)) return false;
      const now = read();
      if (now?.prompt !== hint.prompt || now.draft !== hint.draft) return false;
      insert(hint.suffix, hint.prompt.generation);
      return true;
    },
    dispose() {
      clear();
      controller.abort();
      subscriptions.forEach((s) => s.dispose());
    },
  };
}
