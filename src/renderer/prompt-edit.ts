import type { IMarker, Terminal } from "@xterm/xterm";

type Point = { x: number; y: number };
type Edit = "deleteToLineStart" | "clearPrompt";
type Context = {
  generation?: string;
  shell?: string;
  local: boolean;
  agent?: "claude" | "codex";
  ready: boolean;
};
type Prompt = {
  readline: boolean;
  generation: string;
  editor: string;
  column: number;
  marker: IMarker;
  continuation: string;
  keys: Record<Edit | "left" | "right", string>;
};

// Wide trailing cells and the empty padding before a wrap are not cursor stops.
// ble.sh indexes Bash strings by code point, including combining characters.
function offset(
  term: Terminal,
  origin: Point,
  point: Point,
  continuation: string,
  countCodePoints: boolean,
) {
  const buffer = term.buffer.active;
  if (point.y < origin.y || (point.y === origin.y && point.x < origin.x))
    return;
  let total = 0,
    lineStart = 0;
  for (let y = origin.y; y <= point.y; y++) {
    const line = buffer.getLine(y);
    if (!line) return;
    let start = y === origin.y ? origin.x : 0;
    if (y > origin.y && !line.isWrapped) {
      lineStart = ++total;
      if (
        continuation &&
        line.translateToString(true).startsWith(continuation)
      ) {
        let chars = 0;
        while (start < line.length && chars < continuation.length)
          chars += line.getCell(start++)?.getChars().length ?? 0;
        while (start < line.length && line.getCell(start)?.getWidth() === 0)
          start++;
      }
    }
    let end = y === point.y ? point.x : line.length;
    if (y === point.y && end < start) return;
    if (end < line.length && line.getCell(end)?.getWidth() === 0) end--;
    for (let x = start; x < end; x++) {
      const cell = line.getCell(x);
      const chars = cell?.getChars();
      if (cell?.getWidth() && chars)
        total += countCodePoints ? Array.from(chars).length : 1;
    }
  }
  return { total, lineStart };
}

export function bindPromptEditor(
  term: Terminal,
  element: HTMLElement,
  context: () => Context,
  input: (data: string, generation: string) => void,
) {
  let active: Prompt | undefined;
  const reset = () => {
    active?.marker.dispose();
    active = undefined;
  };
  const parser = term.parser.registerOscHandler(133, (data) => {
    const state = context();
    const [kind, session, mode, prompt = "", key = "24", hint] =
      data.split(";");
    if (
      !state.local ||
      !state.generation ||
      session !== "passport=" + state.generation
    )
      return false;
    if (kind === "C" || kind === "A") reset();
    if (
      kind !== "B" ||
      !/^editor=(?:zsh|bash|bash-legacy|ble|powershell)$/.test(mode ?? "") ||
      !["24", "23", "21", "20"].includes(key)
    )
      return false;
    reset();
    const marker = term.registerMarker();
    if (marker) {
      let continuation = "";
      try {
        continuation = decodeURIComponent(prompt);
      } catch {
        /* optional prompt */
      }
      const leader = "\x1b[" + key + ";6~";
      active = {
        readline:
          hint === "readline" &&
          mode === "editor=bash" &&
          state.shell === "passport-bash",
        generation: state.generation,
        editor: mode.slice(7),
        column: term.buffer.active.cursorX,
        marker,
        continuation,
        keys:
          mode === "editor=ble"
            ? {
                left: "\x18\x1d\x02",
                right: "\x18\x1d\x06",
                deleteToLineStart: "\x18\x1d\x15",
                clearPrompt: "\x18\x1d\x0b",
              }
            : {
                left: leader + "\x1b[20;6~",
                right: leader + "\x1b[21;6~",
                deleteToLineStart: leader + "\x1b[23;6~",
                clearPrompt: leader + "\x1b[24;6~",
              },
      };
    }
    return true;
  });
  const available = () => {
    const state = context();
    return (
      !!active &&
      !active.marker.isDisposed &&
      state.ready &&
      state.local &&
      active.generation === state.generation &&
      !state.agent &&
      term.buffer.active.type === "normal" &&
      term.modes.mouseTrackingMode === "none"
    );
  };
  const cursor = () => ({
    x: term.buffer.active.cursorX,
    y: term.buffer.active.baseY + term.buffer.active.cursorY,
  });
  const position = (point: Point) =>
    active &&
    offset(
      term,
      { x: active.column, y: active.marker.line },
      point,
      active.continuation,
      active.editor === "ble",
    );
  const canApply = (action: Edit) => {
    const state = context();
    if (state.agent === "claude")
      return (
        action === "deleteToLineStart" &&
        state.local &&
        state.ready &&
        !!state.generation
      );
    return available();
  };
  const apply = (action: Edit) => {
    const state = context();
    if (!state.generation || !canApply(action)) return false;
    if (state.agent === "claude") {
      input("\x15", state.generation);
      return true;
    }
    if (!active) return false;
    let data = active.keys[action];
    if (action === "deleteToLineStart" && active.editor === "bash-legacy") {
      const at = position(cursor());
      if (!at) return false;
      data = "\x7f".repeat(at.total - at.lineStart);
    }
    if (data) input(data, state.generation);
    return true;
  };
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  let down: { x: number; y: number; prompt: typeof active } | undefined;
  const modifiedClick = (e: MouseEvent) =>
    e.button === 0 && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
  element.addEventListener(
    "mousedown",
    (e) => {
      down =
        modifiedClick(e) && available()
          ? { x: e.clientX, y: e.clientY, prompt: active }
          : undefined;
    },
    options,
  );
  element.addEventListener(
    "mouseup",
    (e) => {
      const press = down;
      down = undefined;
      if (
        !active ||
        !press ||
        press.prompt !== active ||
        !available() ||
        !modifiedClick(e) ||
        term.hasSelection() ||
        Math.hypot(press.x - e.clientX, press.y - e.clientY) > 3
      )
        return;
      const screen = element
        .querySelector(".xterm-screen")
        ?.getBoundingClientRect();
      if (
        !screen?.width ||
        !screen.height ||
        term.buffer.active.viewportY !== term.buffer.active.baseY
      )
        return;
      const x = Math.floor(
        ((e.clientX - screen.left) * term.cols) / screen.width,
      );
      const row = Math.floor(
        ((e.clientY - screen.top) * term.rows) / screen.height,
      );
      if (x < 0 || x >= term.cols || row < 0 || row >= term.rows) return;
      const target = { x, y: row + term.buffer.active.viewportY };
      const cell = term.buffer.active.getLine(target.y)?.getCell(x);
      if (!cell || (cell.getWidth() && !cell.getChars())) return;
      const from = position(cursor()),
        to = position(target);
      if (!from || !to) return;
      e.preventDefault();
      const delta = to.total - from.total;
      const step = active.keys[delta < 0 ? "left" : "right"];
      const distance = Math.abs(delta);
      if (!distance || distance > 262144) return;
      if (active.editor === "ble") {
        // ConPTY can consume the first byte after a click. Losing Ctrl-X
        // would leave the decimal distance and ';' in the user's draft.
        const prefix = context().shell === "passport-bash" ? "\x00" : "";
        input(prefix + step + distance + ";", active.generation);
      } else if (step.length * distance <= 262144) {
        input(step.repeat(distance), active.generation);
      }
    },
    options,
  );
  return {
    available,
    canApply,
    apply,
    reset,
    prompt: () => active,
    dispose() {
      reset();
      parser.dispose();
      controller.abort();
    },
  };
}
