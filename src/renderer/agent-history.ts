import type { Terminal } from "@xterm/xterm";

// Never attach the boundary to a cell of the previous live screen. Full
// redraws (ED 2) erase its markers. Anchor to immutable scrollback, and
// conservatively skip every row that was already visible at launch.
export function agentBoundary(term: Terminal, start = term.rows) {
  const buffer = term.buffer.active;
  if (buffer.type !== "normal") return;
  const target = Math.max(-buffer.baseY, start);
  const anchor = buffer.baseY ? Math.min(-1, target) : target;
  const marker = term.registerMarker(anchor - buffer.cursorY);
  if (!marker) return;
  // A host column change can rewrap the skipped launch screen. Its old
  // row count is then no longer a reliable boundary. Viewer zoom never
  // changes term.cols.
  const columns = term.cols;
  const resize = term.onResize(({ cols }) => {
    if (cols !== columns) marker.dispose();
  });
  marker.onDispose(() => resize.dispose());
  return {
    get line() {
      return marker.line + (target - anchor);
    },
    get isDisposed() {
      return marker.isDisposed;
    },
    dispose: () => marker.dispose(),
  };
}
