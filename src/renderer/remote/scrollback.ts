import type { Terminal } from "@xterm/xterm";
import { terminalScrollback } from "../../shared/terminal-config";

// xterm 6 exposes read-only buffer lines. Keep the one operation that needs
// its internal buffer service here. Replacing the terminal would discard
// partial escape sequences, saved cursor attributes and scrolling margins.
type Line = { isWrapped: boolean; length: number };
type BufferService = {
  buffer: {
    ybase: number;
    savedY: number;
    lines: {
      length: number;
      maxLength: number;
      get(index: number): Line;
      splice(start: number, remove: number, ...lines: Line[]): void;
    };
  };
  scrollLines(delta: number): void;
};

function service(term: Terminal) {
  const core = (
    term as unknown as { _core?: { _bufferService?: BufferService } }
  )._core;
  const api = core?._bufferService;
  const buffer = api?.buffer;
  if (
    !api ||
    !buffer ||
    typeof api.scrollLines !== "function" ||
    typeof buffer.lines?.get !== "function" ||
    typeof buffer.lines.splice !== "function" ||
    !Number.isInteger(buffer.savedY) ||
    buffer.ybase !== term.buffer.normal.baseY ||
    buffer.lines.length !== term.buffer.normal.length ||
    buffer.lines.maxLength !== term.rows + terminalScrollback
  )
    throw Error("Unsupported xterm buffer");
  return api;
}

// The decoder is disposed immediately after this call. Only complete lines
// preceding the live terminal's first row change ownership.
export function prependScrollback(
  live: Terminal,
  decoded: Terminal,
  overlap: number,
  total: number,
) {
  const current = live.buffer.normal;
  const snapshot = decoded.buffer.normal;
  const available = terminalScrollback - current.baseY;
  const missing = snapshot.baseY - overlap;
  const count = Math.min(missing, available);
  if (
    live.cols !== decoded.cols ||
    live.rows !== decoded.rows ||
    live.buffer.active.type !== "normal" ||
    decoded.buffer.active.type !== "normal" ||
    current.baseY < overlap ||
    snapshot.baseY > total ||
    count !== Math.min(total - overlap, available)
  )
    throw Error("Stale history");
  if (count <= 0) return 0;

  // The host may trim rows during transfer. Check the join against immutable
  // scrollback, never against a moving cursor or the current screen.
  for (let i = 0; i < Math.min(overlap, 3); i++)
    if (
      snapshot.getLine(missing + i)?.translateToString() !==
      current.getLine(i)?.translateToString()
    )
      throw Error("History does not join the live buffer");

  const destination = service(live);
  const buffer = destination.buffer;
  const source = service(decoded).buffer.lines;
  const prefix: Line[] = [];
  for (let i = missing - count; i < missing; i++) {
    const line = source.get(i);
    if (line?.length !== live.cols) throw Error("Invalid history row");
    prefix.push(line);
  }
  const selection = live.element && live.getSelectionPosition();
  // A partial initial screen can start halfway through a wrapped line.
  if (overlap) buffer.lines.get(0).isWrapped = source.get(missing).isWrapped;
  buffer.lines.splice(0, 0, ...prefix); // Also moves xterm markers.
  buffer.ybase += count;
  buffer.savedY += count; // DECSC stores an absolute buffer row.
  destination.scrollLines(count); // Synchronize the viewport and scrollbar.
  if (selection) {
    const { start, end } = selection;
    live.select(
      start.x,
      start.y + count,
      (end.y - start.y) * live.cols + end.x - start.x,
    );
  }
  live.refresh(0, live.rows - 1);
  return count;
}
