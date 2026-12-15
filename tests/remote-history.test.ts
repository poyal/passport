import { it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import { SerializeAddon } from "@xterm/addon-serialize";
import type { Client } from "../src/renderer/remote/client";
import type { RemoteMessage } from "../src/shared/remote";
import { viewerTerminal, watchHistory } from "../src/renderer/remote/history";
import { prependScrollback } from "../src/renderer/remote/scrollback";
import {
  HistoryQueue,
  historyBlockBytes,
  digestBlock,
} from "../src/renderer/remote/history-blocks";
import {
  historyBlocks,
  remoteScreen,
  serveHistory,
} from "../src/renderer/remote/screen";
import { limit, worthPacking } from "../src/renderer/remote/frames";

function terminal() {
  const term = viewerTerminal();
  const addon = new SerializeAddon();
  term.loadAddon(addon);
  term.resize(114, 30);
  const write = (data: string) =>
    new Promise<void>((resolve) => term.write(data, resolve));
  return { term, addon, write };
}
const digest = (data: string) =>
  createHash("sha256").update(data).digest("hex");
const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => "행 " + i + " 한글 🐦\r\n").join("");

it("sends the current screen and a small tail even for a huge history", () => {
  const render = vi.fn((n: number) => String(n));
  expect(remoteScreen(10000, render, true)).toBe("128");
  expect(render).toHaveBeenCalledTimes(1);
  expect(remoteScreen(10000, render)).toBe("10000");
  const dense = (n: number) => "\x1b한".repeat(n * 100);
  expect(remoteScreen(10000, dense, true)).toBe(dense(64));
  expect(
    remoteScreen(10000, (n) => (n ? "a".repeat(65536) : "현재"), true),
  ).toBe("현재");
  expect(worthPacking("history", historyBlockBytes)).toBe(true);
});

it("keeps soft wraps, wide characters, empty rows and terminal modes at block boundaries", async () => {
  const host = terminal(),
    viewer = terminal();
  try {
    await host.write(
      lines(63) +
        "\x1b[32m" +
        "한글호환🐦".repeat(2250) +
        "\x1b[0m" +
        "\r\n".repeat(132) +
        lines(200) +
        "\x1b[?2004h",
    );
    for (const part of historyBlocks(host.term, host.addon))
      await viewer.write(part.data);
    expect(viewer.term.modes.bracketedPasteMode).toBe(true);
    expect(digest(viewer.addon.serialize())).toBe(
      digest(host.addon.serialize()),
    );
    expect(host.term.markers.length).toBe(0);
  } finally {
    host.term.dispose();
    viewer.term.dispose();
  }
});

it("streams over 12 MiB of UTF-8 and ANSI across a rolling 10,000-row buffer without gaps", async () => {
  const host = terminal(),
    viewer = terminal();
  try {
    const colors =
      Array.from(
        { length: 72 },
        (_, n) => "\x1b[38;2;" + (20 + n * 3) + ";149;233mx",
      ).join("") + "\x1b[0m";
    const data = Array.from(
      { length: 10040 },
      (_, i) => String(i) + "한글🐦" + colors + "\r\n",
    ).join("");
    await host.write(data);
    expect(host.term.buffer.normal.baseY).toBe(10000);
    const parts: string[] = [];
    let bytes = 0,
      largest = 0;
    const delta = lines(8);
    for (const part of historyBlocks(host.term, host.addon)) {
      const size = Buffer.byteLength(JSON.stringify(part.data)) - 2;
      largest = Math.max(largest, size);
      bytes += size;
      parts.push(part.data);
      if (parts.length === 20) await host.write(delta);
      expect(part.total).toBe(10000);
    }
    expect(bytes).toBeGreaterThan(limit);
    expect(largest).toBeLessThanOrEqual(historyBlockBytes);
    for (let i = 0; i < parts.length; i += 24)
      await viewer.write(
        parts
          .slice(i, i + 24)
          .map((s) => Buffer.from(s).toString())
          .join(""),
      );
    await viewer.write(delta);
    expect(digest(viewer.addon.serialize())).toBe(
      digest(host.addon.serialize()),
    );
  } finally {
    host.term.dispose();
    viewer.term.dispose();
  }
});

it("allows only three unacknowledged parts, ignores stale credits and frees the anchor on cancellation", async () => {
  const host = terminal(),
    frames: RemoteMessage[] = [];
  const source = serveHistory(
    host.term,
    host.addon,
    () => true,
    (msg) => frames.push(msg),
  );
  const request = (action: string, run = "one", index = 0) =>
    source.request({ kind: "history", action, run, index, hashes: [] });
  try {
    await host.write(lines(500));
    request("start");
    await vi.waitFor(() => expect(frames).toHaveLength(4));
    expect(frames[0].phase).toBe("begin");
    expect(Buffer.byteLength(JSON.stringify(frames))).toBeLessThan(128 * 1024);
    request("ack", "old");
    request("ack", "one", 2);
    expect(frames).toHaveLength(4);
    request("ack");
    request("ack");
    await vi.waitFor(() => expect(frames).toHaveLength(5));
    expect(frames.at(-1)?.index).toBe(3);
    request("cancel");
    expect(host.term.markers).toHaveLength(0);
    request("start", "two");
    source.invalidate();
    expect(frames.at(-1)?.phase).toBe("invalid");
    await host.write("\x1b[?1049h");
    request("start", "alt");
    await host.write("");
    expect(frames.at(-1)?.phase).toBe("invalid");
  } finally {
    source.cancel();
    host.term.dispose();
  }
});

it.each([1, 4, 16])(
  "prioritizes visible work and runs only one job for %i panes",
  async (n) => {
    vi.useFakeTimers();
    const queue = new HistoryQueue();
    try {
      const order: number[] = [];
      const add = (i: number, p: number) =>
        queue.schedule(String(i), p, () => order.push(i));
      for (let i = 0; i < n; i++) add(i, i === n - 1 ? 1 : 0);
      await vi.advanceTimersByTimeAsync(300);
      expect(order).toEqual([n - 1]);
      if (n > 1) {
        queue.finish("0");
        add(2, 2);
        queue.finish(String(n - 1));
        await vi.advanceTimersByTimeAsync(16);
        expect(order).toEqual([n - 1, 2]);
        for (let i = 1; i < order.length; i++) {
          queue.finish(String(order[i]));
          await vi.advanceTimersByTimeAsync(16);
        }
        expect(new Set(order).size).toBe(n - 1);
        expect(order).not.toContain(0);
      }
    } finally {
      queue.reset();
      vi.useRealTimers();
    }
  },
);

it("does not start queued siblings while a 16-pane tab is unmounting", async () => {
  vi.useFakeTimers();
  const queue = new HistoryQueue();
  const start = vi.fn();
  try {
    for (let i = 0; i < 16; i++) queue.schedule(String(i), 0, start);
    await vi.advanceTimersByTimeAsync(16);
    expect(start).toHaveBeenCalledOnce();
    for (let i = 0; i < 16; i++) queue.finish(String(i));
    await vi.runAllTimersAsync();
    expect(start).toHaveBeenCalledOnce();
  } finally {
    queue.reset();
    vi.useRealTimers();
  }
});

it("keeps live output exactly once, waits for a composition and reuses only verified blocks on a new watch", async () => {
  const host = terminal();
  const history = new HistoryQueue();
  const listeners = new Map();
  let busy = true,
    reuse = 0,
    insertions = 0;
  try {
    await host.write(lines(1000) + "a".repeat(430) + "\r\nready");
    for (let i = 0; i < 2; i++) {
      const stream = String(i);
      const view = terminal().term;
      await new Promise<void>((resolve) =>
        view.write(host.addon.serialize({ scrollback: 128 }), resolve),
      );
      let began = false;
      const source = serveHistory(
        host.term,
        host.addon,
        () => true,
        (msg) => {
          if (msg.reuse) reuse++;
          if (msg.phase === "begin") began = true;
          listeners.get(stream)(msg);
        },
      );
      const client = {
        history,
        listeners,
        call: async (_kind: string, request: RemoteMessage) =>
          source.request(request),
      } as unknown as Client;
      const watch = watchHistory(
        client,
        { id: "pane", generation: "v", stream },
        {
          term: view,
          busy: () => busy,
          progress: () => {},
          inserted: () => insertions++,
        },
      );
      listeners.set(stream, watch.frame);
      try {
        watch.need(true);
        watch.visible(true);
        watch.prioritize(2);
        await vi.waitFor(() => expect(began).toBe(true));
        if (!i) {
          const delta = "\r\n입력 중🐦";
          view.write(delta);
          await host.write(delta);
          await vi.waitFor(() => expect(host.term.markers.length).toBe(0));
          expect(insertions).toBe(0);
          expect(reuse).toBe(0);
          busy = false;
        }
        await vi.waitFor(() => expect(insertions).toBe(i + 1), {
          timeout: 3000,
        });
        expect(view.markers).toHaveLength(0);
        expect(view.buffer.normal.baseY).toBe(host.term.buffer.normal.baseY);
        for (let y = 0; y < host.term.buffer.normal.length; y++)
          expect(view.buffer.normal.getLine(y)?.translateToString()).toBe(
            host.term.buffer.normal.getLine(y)?.translateToString(),
          );
      } finally {
        watch.dispose();
        source.cancel();
        listeners.delete(stream);
        view.dispose();
      }
    }
    expect(reuse).toBeGreaterThan(10);
  } finally {
    host.term.dispose();
    history.reset();
  }
});

it.each([
  [
    "saved cursor and style",
    "\x1b[4;3H\x1b[32m\x1b7\x1b[0m\x1b[2;1H",
    "\x1b8NEW",
  ],
  ["scroll margins", "\x1b[3;7r\x1b[7;1H", "\r\nNEW"],
  ["incomplete CSI", "\x1b[4;3H\x1b[3", "1mNEW"],
  ["incomplete OSC", "\x1b[4;3H\x1b]0;demo-", "title\x07NEW"],
  ["pending wrap on the first row", "\x1b[1;999H#", "NEW"],
  ["origin mode", "\x1b[3;7r\x1b[?6h", "\x1b[2;1HNEW"],
])("preserves %s across history insertion", async (_name, before, after) => {
  const host = terminal(),
    view = terminal(),
    decoder = terminal();
  try {
    await host.write(lines(550) + "ready");
    await view.write(host.addon.serialize({ scrollback: 128 }));
    await Promise.all([host.write(before), view.write(before)]);
    const overlap = view.term.buffer.normal.baseY;
    const total = host.term.buffer.normal.baseY;
    for (const part of historyBlocks(host.term, host.addon))
      await decoder.write(part.data);
    expect(prependScrollback(view.term, decoder.term, overlap, total)).toBe(
      total - overlap,
    );
    expect(view.term.buffer.normal.cursorX).toBe(
      host.term.buffer.normal.cursorX,
    );
    expect(view.term.buffer.normal.cursorY).toBe(
      host.term.buffer.normal.cursorY,
    );
    await Promise.all([host.write(after), view.write(after)]);
    expect(view.addon.serialize()).toBe(host.addon.serialize());
  } finally {
    host.term.dispose();
    view.term.dispose();
    decoder.term.dispose();
  }
});

it("keeps the scrolled row, wrapped seam and markers when live output fills the history limit", async () => {
  const host = terminal(),
    view = terminal(),
    decoder = terminal();
  try {
    await host.write(lines(10010) + "한".repeat(57 * 180) + "last");
    await view.write(host.addon.serialize({ scrollback: 128 }));
    const overlap = view.term.buffer.normal.baseY;
    const total = host.term.buffer.normal.baseY;
    const marker = view.term.registerMarker(-5)!;
    const before = marker.line;
    await decoder.write(host.addon.serialize());
    await Promise.all([host.write(lines(8)), view.write(lines(8))]);
    view.term.scrollLines(-12);
    const top = view.term.buffer.normal.viewportY;
    const shift = prependScrollback(view.term, decoder.term, overlap, total);
    expect(view.term.buffer.normal.baseY).toBe(10000);
    expect(view.term.buffer.normal.viewportY).toBe(top + shift);
    expect(marker.line).toBe(before + shift);
    expect(view.term.buffer.normal.getLine(shift)?.isWrapped).toBe(true);
    expect(digest(view.addon.serialize())).toBe(digest(host.addon.serialize()));
  } finally {
    host.term.dispose();
    view.term.dispose();
    decoder.term.dispose();
  }
});

it("does not restore scrollback cleared while a history reply is in flight", async () => {
  const host = terminal(),
    view = terminal();
  const history = new HistoryQueue();
  const inserted = vi.fn();
  const next = vi.fn();
  const stream = "live";
  const client = {
    history,
    listeners: new Map([[stream, true]]),
    call: async (_kind: string, request: RemoteMessage) => {
      if (request.action !== "start") return;
      const frame = { kind: "history", run: request.run };
      watch.frame({
        ...frame,
        phase: "begin",
        cols: host.term.cols,
        rows: host.term.rows,
      });
      const total = host.term.buffer.normal.baseY;
      // The clear is queued after the fence, before decoding completes.
      view.term.write("\x1b[3J");
      watch.frame({
        ...frame,
        phase: "part",
        index: 0,
        total,
        loaded: total,
        done: true,
        reuse: false,
        data: host.addon.serialize(),
      });
      history.schedule("next", 0, next);
    },
  } as unknown as Client;
  const watch = watchHistory(
    client,
    { id: "pane", generation: "g", stream },
    {
      term: view.term,
      inserted,
      busy: () => false,
      progress: () => {},
    },
  );
  try {
    await host.write(lines(200) + "ready");
    await view.write(host.addon.serialize({ scrollback: 64 }));
    watch.need(true);
    watch.visible(true);
    watch.prioritize(2);
    await vi.waitFor(() => expect(next).toHaveBeenCalledOnce());
    expect(inserted).not.toHaveBeenCalled();
    expect(view.term.buffer.normal.baseY).toBe(0);
    expect(view.term.markers).toHaveLength(0);
  } finally {
    watch.dispose();
    history.reset();
    host.term.dispose();
    view.term.dispose();
  }
});

it("cancels hidden or resized watches, rejects corrupt ordering and ignores a late reply", async () => {
  const view = terminal(),
    history = new HistoryQueue(),
    sent: RemoteMessage[] = [];
  const stream = "s";
  const client = {
    history,
    listeners: new Map([[stream, true]]),
    call: async (_kind: string, request: RemoteMessage) => {
      sent.push(request);
    },
  } as unknown as Client;
  const inserted = vi.fn();
  const watch = watchHistory(
    client,
    { id: "i", generation: "g", stream },
    {
      term: view.term,
      busy: () => false,
      progress: () => {},
      inserted,
    },
  );
  try {
    watch.need(true);
    watch.prioritize(2);
    expect(sent).toHaveLength(0);
    watch.visible(true);
    watch.prioritize(2);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    watch.visible(false);
    expect(sent.at(-1)?.action).toBe("cancel");
    watch.visible(true);
    watch.prioritize(2);
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    const begin = {
      kind: "history",
      phase: "begin",
      cols: view.term.cols,
      rows: view.term.rows,
    };
    watch.frame({ ...begin, run: sent[0].run });
    expect(sent).toHaveLength(3);
    watch.frame({ ...begin, run: sent[2].run });
    watch.frame({
      kind: "history",
      run: sent[2].run,
      phase: "part",
      index: 1,
      loaded: 0,
      total: 0,
      done: true,
      reuse: false,
      data: "",
    });
    expect(sent.at(-1)?.action).toBe("cancel");
    await vi.waitFor(() => expect(sent).toHaveLength(5), { timeout: 2000 });
    watch.resize();
    expect(sent.at(-1)?.action).toBe("cancel");
    expect(inserted).not.toHaveBeenCalled();
  } finally {
    watch.dispose();
    view.term.dispose();
    history.reset();
  }
});

it("expires and evicts UTF-8 cache entries by connection, pane, generation and columns", async () => {
  vi.useFakeTimers();
  const cache = new HistoryQueue(6);
  try {
    const open = (id: string, version = "v", cols = 80) =>
      cache.open(id, version, cols);
    const a = open("a");
    await a.save(0, "한");
    await open("b").save(0, "글");
    expect(open("a").hashes).toEqual([await digestBlock("한")]);
    await open("c").save(0, "다");
    expect(a.read(0)).toBe("한");
    expect(open("b").hashes).toEqual([]);
    expect(open("a", "v", 81).hashes).toEqual([]);
    expect(() => a.read(0)).toThrow();
    expect(open("c", "other").hashes).toEqual([]);
    await open("a").save(0, "한");
    await vi.advanceTimersByTimeAsync(300000);
    expect(open("a").hashes).toEqual([]);
    await open("a").save(0, "한");
    cache.reset();
    expect(open("a").hashes).toEqual([]);
  } finally {
    cache.reset();
    vi.useRealTimers();
  }
});
