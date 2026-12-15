import type { RemoteWorkspace } from "../../shared/remote";

export const historyBlockBytes = 32 * 1024;
export const historyWindow = 3;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export async function digestBlock(data: string) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(data));
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

type Cache = {
  generation: string;
  cols: number;
  blocks: { bytes: Uint8Array; hash: string }[];
  size: number;
  timer?: ReturnType<typeof setTimeout>;
};

// Scope both the queue and the cache to one connection. A hit still requires
// the host to hash the current contents of the same block on a live watch.
export class HistoryQueue {
  private cache = new Map<string, Cache>();
  private bytes = 0;
  private waiting = new Map<string, { priority: number; start: () => void }>();
  private running?: string;
  private pending?: ReturnType<typeof setTimeout>;
  private typingUntil = 0;

  constructor(private readonly capacity = 32 * 1024 * 1024) {}

  input() {
    this.typingUntil = performance.now() + 120;
  }

  get typing() {
    return performance.now() < this.typingUntil;
  }

  schedule(stream: string, priority: number, start: () => void) {
    if (stream === this.running) return;
    this.waiting.set(stream, { priority, start });
    this.scheduleNext();
  }

  finish(stream: string) {
    this.waiting.delete(stream);
    if (this.running !== stream) return;
    this.running = undefined;
    this.scheduleNext();
  }

  private scheduleNext() {
    // Visibility changes and unmounts arrive in batches. Let siblings leave
    // the queue before starting another request for a tab that's closing.
    if (this.running || this.pending !== undefined || !this.waiting.size)
      return;
    this.pending = setTimeout(() => {
      this.pending = undefined;
      this.next();
    }, 16);
  }

  private next() {
    if (this.running || !this.waiting.size) return;
    const [id, task] = [...this.waiting].sort(
      (a, b) => b[1].priority - a[1].priority,
    )[0];
    this.waiting.delete(id);
    this.running = id;
    task.start();
  }

  private drop(id: string) {
    const item = this.cache.get(id);
    if (!item) return;
    this.bytes -= item.size;
    clearTimeout(item.timer);
    this.cache.delete(id);
  }

  refresh(sessions: RemoteWorkspace["sessions"]) {
    for (const [id, item] of this.cache)
      if (
        sessions[id]?.generation !== item.generation ||
        sessions[id]?.status !== "connected"
      )
        this.drop(id);
  }

  reset() {
    this.typingUntil = 0;
    clearTimeout(this.pending);
    this.pending = undefined;
    this.running = undefined;
    this.waiting.clear();
    for (const id of this.cache.keys()) this.drop(id);
  }

  open(id: string, generation: string, cols: number) {
    const prior = this.cache.get(id);
    if (prior && (prior.generation !== generation || prior.cols !== cols))
      this.drop(id);
    const item: Cache = this.cache.get(id) ?? {
      generation,
      cols,
      blocks: [],
      size: 0,
    };
    const touch = () => {
      this.cache.delete(id);
      this.cache.set(id, item);
      clearTimeout(item.timer);
      item.timer = setTimeout(() => this.drop(id), 5 * 60 * 1000);
    };
    touch();
    return {
      hashes: item.blocks.map((b) => b.hash),
      read: (index: number) => {
        if (this.cache.get(id) !== item || !item.blocks[index])
          throw Error("Expired history");
        touch();
        return decoder.decode(item.blocks[index].bytes);
      },
      save: async (index: number, data: string) => {
        if (index >= 1024 || index > item.blocks.length) return;
        const bytes = encoder.encode(data);
        const hash = await digestBlock(data);
        if (this.cache.get(id) !== item) return;
        const delta = bytes.length - (item.blocks[index]?.bytes.length ?? 0);
        if (item.size + delta > this.capacity) return;
        touch();
        while (this.bytes + delta > this.capacity)
          this.drop(this.cache.keys().next().value!);
        item.blocks[index] = { bytes, hash };
        item.size += delta;
        this.bytes += delta;
      },
    };
  }
}
