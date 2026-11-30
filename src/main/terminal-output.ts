export const outputHighWater = 256 * 1024;
export const outputLowWater = outputHighWater / 2;

// The IPC validator limits each ACK to 256 KiB of UTF-8. Most batches fit
// as-is. In a larger multibyte batch three bytes per UTF-16 unit is a safe
// upper bound, including surrogate pairs (four bytes for two units).
function terminalOutputChunk(text: string) {
  let end = Math.min(text.length, outputHighWater);
  if (
    end * 3 > outputHighWater &&
    Buffer.byteLength(text.slice(0, end)) > outputHighWater
  )
    end = Math.floor(outputHighWater / 3);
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
) {
  while (state.queue && (atEnd || state.inFlight < outputHighWater)) {
    const data = terminalOutputChunk(state.queue);
    const bytes = Buffer.byteLength(data);
    if (!atEnd && state.inFlight + bytes > outputHighWater) return;
    state.queue = state.queue.slice(data.length);
    state.inFlight += bytes;
    emit(data, bytes);
  }
}
