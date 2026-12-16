import type { Terminal } from "@xterm/xterm";
import { agentBoundary } from "../agent-history";
import type { SessionState } from "../../shared/model";

// The parser, PTY and the public terminal all keep the host's rows. Only
// xterm 6's DOM renderer, hit testing and scrollbar see a taller window
// into the SAME lines. In particular there is no ANSI replay or second PTY.
type BufferView = { ydisp: number };
type Service = { rows: number; buffer: BufferView };
type Consumer = { _bufferService: Service };
type Renderer = Consumer & {
  _terminal: { rows: number; buffers: { active: BufferView } };
  dimensions: { device: { cell: { height: number } } };
  handleResize(cols: number, rows: number): void;
  renderRows(start: number, end: number): void;
};
type BrowserCore = Consumer & {
  _renderService: { _renderer: { value: Renderer } };
  _selectionService: Consumer;
  _viewport: Consumer & { _sync(): void };
};

export function extraRows(
  available: number,
  cell: number,
  rows: number,
  history: number,
) {
  if (!(cell > 0) || !Number.isFinite(cell)) return 0;
  return Math.max(0, Math.min(history, Math.floor(available / cell) - rows));
}

// Keep the version-specific integration isolated, like prependScrollback.
// Unknown renderers fall back to bottom alignment with the host grid.
function projection(term: Terminal) {
  const core = (term as unknown as { _core?: BrowserCore })._core;
  const renderer = core?._renderService?._renderer?.value;
  const native = core?._bufferService;
  const selection = core?._selectionService;
  const viewport = core?._viewport;
  const helpers = term.textarea?.parentElement;
  if (
    !renderer ||
    !native ||
    !selection ||
    !viewport ||
    !helpers ||
    renderer._bufferService !== native ||
    selection._bufferService !== native ||
    viewport._bufferService !== native ||
    !renderer._terminal?.buffers?.active ||
    !renderer.dimensions?.device?.cell ||
    typeof renderer.handleResize !== "function" ||
    typeof renderer.renderRows !== "function" ||
    typeof viewport._sync !== "function"
  )
    return;

  let extra = 0;
  const original = renderer._terminal;
  const paint = renderer.renderRows;
  // The CSS cell height is rounded from the total canvas height. Taking
  // that as input again can alternate between two sizes at fractional DPI.
  const cell = () =>
    renderer.dimensions.device.cell.height / window.devicePixelRatio;
  const normal = native.buffer;
  // Object.create delegates cell attributes, wrapped lines, markers and
  // selection text to xterm. Never mutate the parser's buffer or services.
  const buffer = Object.create(normal, {
    ydisp: { get: () => Math.max(0, normal.ydisp - extra) },
  });
  const rows = { get: () => term.rows + extra };
  const view = Object.create(native, {
    rows,
    buffer: { get: () => (native.buffer === normal ? buffer : native.buffer) },
  });
  const terminal = Object.create(original, {
    rows,
    buffers: { get: () => ({ active: view.buffer }) },
  });
  const render = (start: number, end: number) => {
    // Dirty rows from the parser are host-relative. Full refreshes, such
    // as scrolling, selection and font changes, include the prefix too.
    if (start === 0 && end >= term.rows - 1)
      paint.call(renderer, 0, term.rows + extra - 1);
    else paint.call(renderer, start + extra, end + extra);
  };
  const set = (count: number) => {
    if (extra === count) return;
    extra = count;
    for (const consumer of [renderer, selection, viewport])
      consumer._bufferService = count ? view : native;
    renderer._terminal = count ? terminal : original;
    renderer.renderRows = count ? render : paint;
    // The textarea and IME use the parser's cursor, relative to the live
    // part. A percentage follows font and DPI changes without pixel drift.
    helpers.style.top = count ? (100 * count) / (term.rows + count) + "%" : "";
    renderer.handleResize(term.cols, term.rows + count);
    viewport._sync();
  };
  return {
    set,
    cell,
    normal,
    native,
    get extra() {
      return extra;
    },
  };
}

type Agent = SessionState["activeAgent"];

export function historyView(term: Terminal, container: HTMLElement) {
  let display: ReturnType<typeof projection>;
  let first: ReturnType<typeof agentBoundary>;
  let active: Agent;
  let anchored = false;
  let available = 0;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let initial: { agent: Agent; start: number } | undefined;
  const reset = () => {
    display?.set(0);
    display = undefined;
  };
  const mark = (start: number) => {
    first?.dispose();
    first = agentBoundary(term, start);
  };
  function update() {
    const b = term.buffer.active;
    if (
      !anchored ||
      !active ||
      b.type !== "normal" ||
      term.modes.mouseTrackingMode !== "none" ||
      !available
    ) {
      reset();
      return;
    }
    if (!first || first.isDisposed) {
      mark(term.rows);
      reset();
      return;
    }
    const history = Math.min(b.viewportY, b.baseY - first.line);
    if (history <= 0) return reset();
    display ??= projection(term);
    if (!display) return;
    if (display.native.buffer !== display.normal) return reset();
    const count = extraRows(available, display.cell(), term.rows, history);
    // Never push down the first row while reading. During continuous resize
    // take excess rows out immediately but only grow again once it settles.
    const hold = settle !== undefined || b.viewportY < b.baseY;
    display.set(hold ? Math.min(display.extra, count) : count);
  }
  const bufferChange = term.buffer.onBufferChange(() => {
    reset();
    if (active && term.buffer.active.type === "normal" && !first)
      mark(term.rows);
  });
  // Switching mouse reporting on or off may not paint a single cell.
  // Mouse reports must always use the host's exact grid.
  let tracking = false;
  const modes = term.onWriteParsed(() => {
    if (!active || !anchored) return;
    const enabled = term.modes.mouseTrackingMode !== "none";
    if (tracking !== enabled) {
      tracking = enabled;
      update();
    }
  });
  return {
    get extra() {
      return display?.extra ?? 0;
    },
    initial(agent: Agent, start: unknown) {
      if (
        agent &&
        typeof start === "number" &&
        Number.isInteger(start) &&
        start >= -term.buffer.normal.baseY &&
        start <= term.rows
      ) {
        if (agent === active) mark(start);
        else initial = { agent, start };
      } else if (active) mark(term.rows);
    },
    agent(agent: Agent) {
      reset();
      active = agent;
      anchored = false;
      if (agent) mark(initial?.agent === agent ? initial.start : term.rows);
      else {
        first?.dispose();
        first = undefined;
      }
      initial = undefined;
    },
    align(value: boolean) {
      anchored = value;
      update();
    },
    reset,
    hostHeight: () =>
      display?.extra ? Math.round(display.cell() * term.rows) : undefined,
    fit(resizing = false) {
      available = container.clientHeight - 16;
      if (resizing && anchored && first) {
        clearTimeout(settle);
        settle = setTimeout(() => {
          settle = undefined;
          update();
        }, 90);
      }
      update();
    },
    dispose() {
      clearTimeout(settle);
      modes.dispose();
      bufferChange.dispose();
      first?.dispose();
      reset();
    },
  };
}
