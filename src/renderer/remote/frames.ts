// v1 peers send a four-byte length and one or more ordered fragments.
// v2 also accepts a single JSON object or an independently deflated frame.
// Fragments are always consumed first, even if they look like frame headers.
export const chunk = 16 * 1024;
export const limit = 12 * 1024 * 1024;
const maxPlain = 256 * 1024;
const compressed = 0xff;
type Bytes = Uint8Array<ArrayBuffer>;

export function frames(data: Bytes, compact: boolean): Bytes[] {
  if (compact && data.length <= chunk) return [data];
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, data.length);
  const result = [size];
  for (let i = 0; i < data.length; i += chunk)
    result.push(data.subarray(i, i + chunk));
  return result;
}

export function worthPacking(kind: string, size: number) {
  return (
    (kind === "paste" ||
      kind === "output" ||
      kind === "screen" ||
      kind === "history") &&
    size >= 1024 &&
    size <= maxPlain
  );
}

export async function pack(data: Bytes) {
  // Never share compression history between messages, streams, or devices.
  const stream = new Blob([data])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  const body = new Uint8Array(await new Response(stream).arrayBuffer());
  if (body.length + 5 >= data.length || body.length + 5 > chunk) return data;
  const frame = new Uint8Array(body.length + 5);
  frame[0] = compressed;
  new DataView(frame.buffer).setUint32(1, data.length);
  frame.set(body, 5);
  return frame;
}

async function unpack(data: Bytes) {
  const size = new DataView(
    data.buffer,
    data.byteOffset,
    data.length,
  ).getUint32(1);
  if (size <= data.length || size > maxPlain) throw Error();
  const reader = new Blob([data.subarray(5)])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  const result = new Uint8Array(size);
  let offset = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.length > size) {
      await reader.cancel();
      throw Error();
    }
    result.set(value, offset);
    offset += value.length;
  }
  if (offset !== size) throw Error();
  return result;
}

export class FrameReader {
  private incoming?: Bytes;
  private offset = 0;
  read(data: Bytes, compact: boolean): Bytes | Promise<Bytes> | undefined {
    if (!data.length || data.length > chunk) throw Error();
    if (this.incoming) {
      this.incoming.set(data, this.offset);
      this.offset += data.length;
      if (this.offset !== this.incoming.length) return;
      const result = this.incoming;
      this.incoming = undefined;
      return result;
    }
    if (compact && data[0] === 0x7b) return data;
    if (compact && data[0] === compressed && data.length > 5)
      return unpack(data);
    if (data.length !== 4) throw Error();
    const size = new DataView(data.buffer, data.byteOffset, 4).getUint32(0);
    if (!size || size > limit) throw Error();
    this.incoming = new Uint8Array(size);
    this.offset = 0;
  }
}

// A later key (especially Enter) cannot pass a pending paste in either
// direction. Keep the synchronous path for normal keystrokes and replies.
export class FrameQueue {
  private pending: { size: number; run: () => void | Promise<void> }[] = [];
  private bytes = 0;
  private running = false;
  private closed = false;
  constructor(
    private failed: (error?: unknown) => void,
    private capacity = limit,
  ) {}
  push(size: number, run: () => void | Promise<void>) {
    if (this.closed) return;
    if (this.bytes + size > this.capacity || this.pending.length >= 2048) {
      this.close();
      this.failed();
      return;
    }
    this.bytes += size;
    this.pending.push({ size, run });
    if (!this.running) void this.drain();
  }
  private async drain() {
    this.running = true;
    try {
      while (this.pending.length) {
        const { size, run } = this.pending.shift()!;
        const result = run();
        if (result) await result;
        this.bytes -= size;
      }
    } catch (error) {
      if (!this.closed) {
        this.close();
        this.failed(error);
      }
    } finally {
      this.running = false;
    }
  }
  close() {
    this.closed = true;
    this.pending = [];
  }
}
