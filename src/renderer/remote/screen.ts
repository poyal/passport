import { terminalScrollback } from "../../shared/terminal-config";
import { resumeScreenLimit } from "../../shared/session-resume";

// A serialized terminal contains cursor positioning, modes and attributes.
// Shorten the requested history, never cut an ANSI sequence or a wide glyph.
export function remoteScreen(
  available: number,
  serialize: (lines: number) => string,
) {
  const encoder = new TextEncoder();
  let lines = Math.min(available, terminalScrollback);
  while (lines > 0) {
    const data = serialize(lines);
    // Account for escaped control characters on the JSON transport.
    if (encoder.encode(JSON.stringify(data)).byteLength <= resumeScreenLimit)
      return data;
    lines = Math.floor(lines / 2);
  }
  // Preserve the live screen even if it would not fit the history budget.
  return serialize(0);
}
