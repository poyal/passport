export const outputHighWater = 256 * 1024;
export const outputLowWater = outputHighWater / 2;

// The IPC validator limits each ACK to 256 KiB of UTF-8. Most batches fit
// as-is. In a larger multibyte batch three bytes per UTF-16 unit is a safe
// upper bound, including surrogate pairs (four bytes for two units).
function terminalOutputChunk(text: string, limit: number) {
  let end = Math.min(text.length, limit);
  if (end * 3 > limit && Buffer.byteLength(text.slice(0, end)) > limit)
    end = Math.floor(limit / 3);
  if (
    end < text.length &&
    /[\uD800-\uDBFF]/.test(text[end - 1]) &&
    /[\uDC00-\uDFFF]/.test(text[end])
  )
    end--;
  return text.slice(0, end);
}

// Each event has its own renderer ACK. At EOF the source has stopped, so
// deliver the remaining tail before observers close their logs.
export function drainTerminalOutput(
  state: { queue: string; inFlight: number },
  emit: (data: string, bytes: number) => void,
  atEnd = false,
  limit = outputHighWater,
) {
  // Even the conservative three-byte fallback must fit a surrogate pair.
  if (!Number.isSafeInteger(limit) || limit < 6 || limit > outputHighWater)
    throw new RangeError("Invalid output window");
  while (state.queue && (atEnd || state.inFlight < limit)) {
    const data = terminalOutputChunk(state.queue, limit);
    const bytes = Buffer.byteLength(data);
    if (!atEnd && state.inFlight + bytes > limit) return;
    state.queue = state.queue.slice(data.length);
    state.inFlight += bytes;
    emit(data, bytes);
  }
}
