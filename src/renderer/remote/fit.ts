import type { Terminal } from "@xterm/xterm";
import type { Appearance } from "../../shared/model";

// Sibling panels often have the same grid. Share only pixel measurements
// within that appearance, never a terminal, pane or its contents.
type Box = { width: number; height: number };
type Sizes = Map<number, Box>;
const measured = new WeakMap<Appearance, Map<string, Sizes>>();

type AutoFit = "both" | "width" | "height";
export type FitMode = AutoFit | "original" | "manual";
export type FitReport = { tab: string; size: number; fallback: boolean };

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
  mode: AutoFit,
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
  requested: FitMode,
) {
  // Older hosts do not send a font size. Preserve full fit for those panes.
  const mode = requested === "original" ? "both" : requested;
  const { fontSize, letterSpacing, lineHeight } = settings;
  // In the default full view, spend spare leading on larger glyphs before
  // leaving a wide strip unused. Keep explicit spacing and zoom modes intact.
  const flexible = mode === "both" && lineHeight === 1.2 && letterSpacing === 0;
  const minimum = flexible ? 1 : lineHeight;
  const grids = measured.get(settings) ?? new Map<string, Sizes>();
  measured.set(settings, grids);
  const apply = (
    term: Terminal,
    size: number,
    leading = minimum,
    spacing = (letterSpacing * size) / fontSize,
  ) => {
    if (term.options.lineHeight !== leading) term.options.lineHeight = leading;
    if (term.options.letterSpacing !== spacing)
      term.options.letterSpacing = spacing;
    if (term.options.fontSize !== size) term.options.fontSize = size;
  };
  // xterm rounds each row to device pixels. Cache measured sizes so that
  // continuous window resizing doesn't remeasure every possible font.
  return (
    term: Terminal,
    hostHeight?: () => number | undefined,
    originalSize?: number,
  ) => {
    if (requested === "original" && originalSize !== undefined) {
      apply(term, originalSize, lineHeight, letterSpacing);
      return;
    }
    if (mode === "manual") {
      apply(term, fontSize);
      return;
    }
    const area = term.element;
    if (!area || !area.offsetWidth || !area.offsetHeight) return;
    const dpr = window.devicePixelRatio;
    const current = [term.cols, term.rows, dpr, minimum].join("/");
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
    let size = fittedFontSize(mode, available, measure);
    if (!flexible) return apply(term, size);
    let box = measure(size);
    if (box.height * lineHeight <= available.height)
      return apply(term, size, lineHeight);
    // xterm rounds letter spacing to whole device pixels, so a single
    // increment may move the right edge by ~100px. When a noticeable gap
    // remains, try one more increment, giving up at most 6% of font size.
    const step = term.cols / dpr;
    const spare = Math.min(available.width - box.width, box.width * 0.1);
    let spacing = Math.max(0, Math.floor(spare / step));
    const target = available.width - (spacing + 1) * step;
    const candidate = Math.floor((size * target * 10) / box.width) / 10;
    if (
      spare - spacing * step > step / 4 &&
      candidate < size &&
      candidate >= Math.max(minAuto, size * 0.94)
    ) {
      const smaller = measure(candidate);
      if (
        smaller.width <= target &&
        smaller.width + step > box.width &&
        (spacing + 1) * step <= smaller.width * 0.1
      ) {
        size = candidate;
        box = smaller;
        spacing++;
      }
    }
    // Restore the configured line height up to the last whole device pixel.
    const row = Math.round((box.height * dpr) / term.rows);
    const height = Math.floor((available.height * dpr) / term.rows);
    const leading = Math.max(1, Math.min(lineHeight, height / row));
    apply(term, size, leading, spacing);
    // Guard the last pixel on fractional-scale displays.
    if (
      area.offsetWidth > available.width ||
      (hostHeight?.() ?? area.offsetHeight) > available.height
    )
      apply(term, size);
  };
}
