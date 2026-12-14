import type { Terminal } from "@xterm/xterm";
import type { Appearance } from "../../shared/model";

// CSS zoom scales the pointer's screen coordinates but not xterm's cell
// metrics. Size the actual cells instead, keeping the host grid unchanged.
export function fitViewer(
  term: Terminal,
  container: HTMLElement,
  { fontSize, letterSpacing }: Appearance,
  auto: boolean,
) {
  const apply = (size: number) => {
    const spacing = (letterSpacing * size) / fontSize;
    if (term.options.letterSpacing !== spacing)
      term.options.letterSpacing = spacing;
    if (term.options.fontSize !== size) term.options.fontSize = size;
  };
  // xterm rounds each row to device pixels. Cache measured sizes so that
  // continuous window resizing doesn't remeasure every possible font.
  let grid = "";
  const measurements = new Map<number, { width: number; height: number }>();
  return () => {
    if (!auto) {
      apply(fontSize);
      return;
    }
    const area = term.element;
    if (!area || !area.offsetWidth || !area.offsetHeight) return;
    const current = [term.cols, term.rows, window.devicePixelRatio].join("/");
    if (grid !== current) {
      measurements.clear();
      grid = current;
    }
    const width = container.clientWidth - 16,
      height = container.clientHeight - 16;
    const fits = (size: number) => {
      let box = measurements.get(size);
      if (!box) {
        apply(size);
        box = { width: area.offsetWidth, height: area.offsetHeight };
        measurements.set(size, box);
      }
      return box.width <= width && box.height <= height;
    };
    if (fits(fontSize)) {
      apply(fontSize);
      return;
    }
    // Find the largest half-pixel step between 50% and 100%. When even
    // the minimum doesn't fit, leave the surrounding pane scrollable.
    let lo = fontSize,
      hi = fontSize * 2 - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(mid / 2)) lo = mid;
      else hi = mid - 1;
    }
    apply(lo / 2);
  };
}
