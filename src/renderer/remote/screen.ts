import { terminalScrollback } from "../../shared/terminal-config";
import { resumeScreenLimit } from "../../shared/session-resume";
import type { Terminal } from "@xterm/xterm";
import type { SerializeAddon } from "@xterm/addon-serialize";
import type { RemoteMessage } from "../../shared/remote";
import {
  digestBlock,
  historyBlockBytes,
  historyWindow,
} from "./history-blocks";

// A serialized terminal contains cursor positioning, modes and attributes.
// Shorten the requested history, never cut an ANSI sequence or a wide glyph.
export function remoteScreen(
  available: number,
  serialize: (lines: number) => string,
  progressive = false,
) {
  const encoder = new TextEncoder();
  const limit = progressive ? 64 * 1024 : resumeScreenLimit;
  let lines = Math.min(available, progressive ? 128 : terminalScrollback);
  while (lines > 0) {
    const data = serialize(lines);
    // Account for escaped control characters on the JSON transport.
    if (encoder.encode(JSON.stringify(data)).byteLength <= limit) return data;
    lines = Math.floor(lines / 2);
  }
  // Preserve the live screen even if it would not fit the history budget.
  return serialize(0);
}

type Block = { data: string; loaded: number; total: number; done: boolean };

// Each part is its own JSON message. xterm's streaming parser retains an
// incomplete escape sequence across writes. Never split a surrogate pair.
function* split(data: string) {
  let start = 0,
    bytes = 0;
  for (let i = 0; i < data.length; i++) {
    const c = data.charCodeAt(i);
    const size =
      c < 32 ? 6 : c === 34 || c === 92 ? 2 : c < 128 ? 1 : c < 2048 ? 2 : 3;
    if (bytes + size > historyBlockBytes) {
      const end = c >= 0xdc00 && c <= 0xdfff ? i - 1 : i;
      yield data.slice(start, end);
      bytes = end === i ? 0 : 3;
      start = end;
    }
    bytes += size;
  }
  yield data.slice(start);
}

// Capture the mutable viewport at the parser fence. The remaining rows are
// scrollback. A marker accounts for rows trimmed while the viewer is reading.
export function historyBlocks(term: Terminal, addon: SerializeAddon) {
  const buffer = term.buffer.normal;
  const total = buffer.baseY;
  const cols = term.cols,
    rows = term.rows;
  let pivot = Math.max(0, total - 1);
  while (pivot > 0 && total - pivot < 128 && buffer.getLine(pivot)?.isWrapped)
    pivot--;
  const tail = addon.serialize({
    scrollback: total - pivot,
    excludeAltBuffer: true,
  });
  const marker = term.registerMarker(pivot - total - buffer.cursorY);
  if (!marker) throw Error("Missing history marker");
  return (function* (): Generator<Block> {
    try {
      let loaded = 0;
      while (loaded < pivot) {
        if (
          marker.isDisposed ||
          term.cols !== cols ||
          term.rows !== rows ||
          term.buffer.active.type !== "normal"
        )
          throw Error("Stale history");
        const trimmed = pivot - marker.line;
        const start = Math.max(0, loaded - trimmed);
        if (start >= marker.line) break;
        let end = Math.min(marker.line, start + 64);
        // Prefer a hard line boundary, even when the row contains wide cells.
        while (
          end < marker.line &&
          end < start + 128 &&
          buffer.getLine(end)?.isWrapped
        )
          end++;
        const data =
          addon.serialize({
            range: { start, end: end - 1 },
            excludeModes: true,
            excludeAltBuffer: true,
          }) +
          "\x1b[0m" +
          (buffer.getLine(end)?.isWrapped ? "" : "\r\n");
        loaded = end + trimmed;
        for (const part of split(data))
          yield { data: part, loaded, total, done: false };
      }
      let rest = tail.length;
      for (const part of split(tail)) {
        rest -= part.length;
        yield { data: part, loaded: total, total, done: !rest };
      }
    } finally {
      marker.dispose();
    }
  })();
}

// Three independent packets, including JSON overhead, stay below 128 KiB.
// Yield between ranges so large buffers do not monopolize the host renderer.
export function serveHistory(
  term: Terminal,
  addon: SerializeAddon,
  valid: () => boolean,
  post: (frame: RemoteMessage) => void,
) {
  type Source = {
    run: string;
    ack: number;
    sent: number;
    pump: () => void;
    blocks?: Generator<Block>;
  };
  let active: Source | undefined;
  const cancel = () => {
    active?.blocks?.return(undefined);
    active = undefined;
  };
  const invalidate = () => {
    if (active) post({ kind: "history", run: active.run, phase: "invalid" });
    cancel();
  };
  const request = ({ action, run, hashes, index }: RemoteMessage) => {
    if (action !== "start") {
      if (!active || active.run !== run) return;
      if (action === "cancel") return cancel();
      if (index === active.ack && index < active.sent) {
        active.ack++;
        active.pump();
      }
      return;
    }
    cancel();
    const source: Source = { run, ack: 0, sent: 0, pump: () => {} };
    active = source;
    // Both terminals sample their scrollback lengths at this point in the
    // ordered output stream. Later output belongs to the live buffer.
    post({
      kind: "history",
      phase: "begin",
      run,
      cols: term.cols,
      rows: term.rows,
    });
    term.write("", () => {
      if (active !== source) return;
      if (!valid() || term.buffer.active.type !== "normal") return invalidate();
      let busy = false;
      const pump = async () => {
        if (
          active !== source ||
          busy ||
          source.sent - source.ack >= historyWindow
        )
          return;
        busy = true;
        try {
          if (!valid()) return invalidate();
          source.blocks ??= historyBlocks(term, addon);
          const block = source.blocks.next().value;
          if (!block) return invalidate();
          const index = source.sent;
          const reuse =
            !!hashes[index] &&
            (await digestBlock(block.data)) === hashes[index];
          if (active !== source || !valid()) return;
          post({
            kind: "history",
            phase: "part",
            run,
            index,
            ...block,
            data: reuse ? undefined : block.data,
            reuse,
          });
          source.sent++;
          if (block.done) return cancel();
          setTimeout(pump, 0);
        } catch {
          if (active === source) invalidate();
        } finally {
          busy = false;
        }
      };
      source.pump = () => void pump();
      source.pump();
    });
  };
  return { request, cancel, invalidate };
}
