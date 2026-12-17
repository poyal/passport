import type { Terminal } from "@xterm/xterm";
import type { Appearance } from "../../shared/model";

// Sibling panels often have the same grid. Share only pixel measurements
// within that appearance, never a terminal, pane or its contents.
type Box = { width: number; height: number };
type Sizes = Map<number, Box>;
const measured = new WeakMap<Appearance, Map<string, Sizes>>();

export type FitMode = "both" | "width" | "height" | "manual";

// Only inspect the live grid, even while the viewer is reading scrollback.
// A multi-line editor can leave its cursor well above the status line.
export function hasAgentFooter(term: Terminal) {
  const buffer = term.buffer.active;
  const middle = Math.floor(term.rows / 2);
  if (buffer.cursorY >= Math.max(middle, term.rows - 3)) return true;
  for (let y = Math.max(middle, term.rows - 2); y < term.rows; y++) {
    const line = buffer.getLine(buffer.baseY + y);
    if (line?.translateToString(true).trim()) return true;
  }
  return false;
}

export function watchAgentAlignment(
  container: HTMLElement,
  term: Terminal,
  align?: (value: boolean) => void,
) {
  let anchored = false;
  let release: ReturnType<typeof setTimeout> | undefined;
  const reset = () => {
    anchored = false;
    release = undefined;
    container.classList.remove("agent-bottom");
    align?.(false);
  };
  const update = () => {
    if (hasAgentFooter(term)) {
      if (release !== undefined) {
        clearTimeout(release);
        release = undefined;
      }
      if (!anchored) {
        anchored = true;
        container.classList.add("agent-bottom");
      }
    } else if (anchored && release === undefined) {
      // A redraw can clear the footer and repaint it in separate frames.
      release = setTimeout(reset, 180);
    }
    align?.(anchored);
  };
  update();
  const listener = term.onRender(update);
  return () => {
    listener.dispose();
    clearTimeout(release);
    reset();
  };
}

// Keep the original 7px fallback for very small panes. Manual zoom uses
// integer sizes, so move to the next whole pixel in the requested direction.
const minAuto = 7;
const maxSize = 36;
export function manualFontSize(current: number, direction: -1 | 0 | 1 = 0) {
  const next =
    direction === 1
      ? Math.floor(current) + 1
      : direction === -1
        ? Math.ceil(current) - 1
        : Math.round(current);
  return Math.max(8, Math.min(maxSize, next));
}

export function fittedFontSize(
  mode: Exclude<FitMode, "manual">,
  available: Box,
  measure: (size: number) => Box,
) {
  // The ignored dimension can scroll. Use real cell dimensions because
  // xterm rounds rows and columns to device pixels independently.
  let lo = minAuto * 2,
    hi = maxSize * 2;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const box = measure(mid / 2);
    if (
      (mode === "height" || box.width <= available.width) &&
      (mode === "width" || box.height <= available.height)
    )
      lo = mid;
    else hi = mid - 1;
  }
  return lo / 2;
}

// CSS zoom scales the pointer's screen coordinates but not xterm's cell
// metrics. Size the actual cells instead, keeping the host grid unchanged.
export function fitViewer(
  container: HTMLElement,
  settings: Appearance,
  mode: FitMode,
) {
  const { fontSize, letterSpacing } = settings;
  const grids = measured.get(settings) ?? new Map<string, Sizes>();
  measured.set(settings, grids);
  const apply = (term: Terminal, size: number) => {
    const spacing = (letterSpacing * size) / fontSize;
    if (term.options.letterSpacing !== spacing)
      term.options.letterSpacing = spacing;
    if (term.options.fontSize !== size) term.options.fontSize = size;
  };
  // xterm rounds each row to device pixels. Cache measured sizes so that
  // continuous window resizing doesn't remeasure every possible font.
  return (term: Terminal, hostHeight?: () => number | undefined) => {
    if (mode === "manual") {
      apply(term, fontSize);
      return;
    }
    const area = term.element;
    if (!area || !area.offsetWidth || !area.offsetHeight) return;
    const current = [term.cols, term.rows, window.devicePixelRatio].join("/");
    let measurements = grids.get(current);
    if (!measurements) {
      if (grids.size >= 32) grids.delete(grids.keys().next().value!);
      measurements = new Map();
      grids.set(current, measurements);
    }
    const measure = (size: number) => {
      let box = measurements.get(size);
      if (!box) {
        apply(term, size);
        // Extra history rows use spare space and must never influence zoom.
        box = {
          width: area.offsetWidth,
          height: hostHeight?.() ?? area.offsetHeight,
        };
        measurements.set(size, box);
      }
      return box;
    };
    // Fitting both axes removes overflow. Ignore any scrollbars left by
    // manual zoom or the toolbox, otherwise the fit depends on the last
    // layout. Single-axis modes still need space for the other scrollbar.
    const available = {
      width:
        (mode === "both" ? container.offsetWidth : container.clientWidth) - 16,
      height:
        (mode === "both" ? container.offsetHeight : container.clientHeight) -
        16,
    };
    apply(term, fittedFontSize(mode, available, measure));
  };
}
