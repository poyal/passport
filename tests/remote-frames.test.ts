import { expect, it, vi } from "vitest";
import { randomFillSync } from "node:crypto";
import {
  chunk,
  limit,
  frames,
  FrameReader,
  FrameQueue,
  pack,
  worthPacking,
} from "../src/renderer/remote/frames";
import { RemoteInput } from "../src/renderer/remote/input";

const text = (s: string) =>
  new TextEncoder().encode(
    JSON.stringify({ kind: "paste", input: { text: s } }),
  );
const paste = text("한글과 English 🧭\r\n".repeat(1300));
const length = (n: number) => {
  const value = new Uint8Array(4);
  new DataView(value.buffer).setUint32(0, n);
  return value;
};

it("decodes v1 fragments and v2 single messages without confusing header-like fragments", async () => {
  const reader = new FrameReader();
  const small = text("이거");
  for (const compact of [false, true]) {
    expect(frames(small, compact)).toHaveLength(compact ? 1 : 2);
    for (const bytes of [small, paste, new Uint8Array(chunk + 4)]) {
      if (bytes.length === chunk + 4) bytes[chunk] = 0xff;
      const packets = frames(bytes, compact);
      for (const piece of packets.slice(0, -1))
        expect(reader.read(piece, compact)).toBeUndefined();
      expect(await reader.read(packets.at(-1)!, compact)).toEqual(bytes);
    }
  }
  expect(() => reader.read(small, false)).toThrow();
});

it("packs only bounded text, round-trips UTF-8 and falls back for incompressible data", async () => {
  expect(worthPacking("paste", paste.length)).toBe(true);
  expect(worthPacking("file.part", paste.length)).toBe(false);
  expect(worthPacking("output", 256 * 1024 + 1)).toBe(false);
  expect(worthPacking("screen", 50)).toBe(false);
  const packed = await pack(paste);
  expect(packed.length).toBeLessThan(chunk);
  expect(frames(packed, true)).toHaveLength(1);
  expect(await new FrameReader().read(packed, true)).toEqual(paste);
  const noise = randomFillSync(new Uint8Array(chunk * 2));
  expect(await pack(noise)).toBe(noise);
});

it("rejects oversized, truncated, overflowing or falsely sized frames", async () => {
  const reader = new FrameReader();
  for (const bytes of [
    length(0),
    length(limit + 1),
    new Uint8Array(0),
    new Uint8Array(chunk + 1),
  ])
    expect(() => reader.read(bytes, true)).toThrow();
  reader.read(length(3), false);
  expect(() => reader.read(length(0), false)).toThrow();
  const packed = await pack(paste);
  await expect(
    new FrameReader().read(packed.slice(0, -3), true),
  ).rejects.toThrow();
  for (const size of [1, paste.length - 1, paste.length + 1, limit]) {
    const altered = packed.slice();
    altered.set(length(size), 1);
    await expect(new FrameReader().read(altered, true)).rejects.toThrow();
  }
});

it("keeps Enter behind asynchronous paste, bounds pending work and discards it on close", async () => {
  for (const stop of ["none", "close", "overflow", "invalid"]) {
    const fail = vi.fn(),
      queue = new FrameQueue(fail),
      seen: string[] = [];
    let finish!: () => void;
    const barrier = new Promise<void>((resolve) => {
      finish = resolve;
    });
    queue.push(1024, () => barrier);
    queue.push(2, () => {
      seen.push("Enter");
    });
    if (stop === "close") queue.close();
    if (stop === "overflow") queue.push(limit, () => {});
    if (stop === "invalid")
      queue.push(4, () => {
        throw Error();
      });
    expect(seen).toEqual([]);
    finish();
    await barrier;
    queue.push(1, () => {
      seen.push("next");
    });
    expect(seen).toEqual(
      stop === "none" ? ["Enter", "next"] : stop === "invalid" ? ["Enter"] : [],
    );
    expect(fail).toHaveBeenCalledTimes(
      stop === "overflow" || stop === "invalid" ? 1 : 0,
    );
  }
});

it("sends a leading key immediately, preserves editing order and drops a revoked lease's pending input", () => {
  vi.useFakeTimers();
  try {
    const send = vi.fn();
    const keys = new RemoteInput(send);
    keys.push("이");
    keys.push("거");
    keys.push(" 🧭");
    expect(send.mock.calls).toEqual([["이", false]]);
    vi.advanceTimersByTime(20);
    expect(send.mock.calls.at(-1)).toEqual(["거 🧭", false]);
    keys.push("ab");
    keys.push("\x1b[D");
    keys.push("\x7f");
    keys.push("수정");
    keys.push("\r");
    keys.push("\x03");
    keys.push("\xff", true);
    expect(send.mock.calls.slice(2)).toEqual([
      ["ab", false],
      ["\x1b[D", false],
      ["\x7f", false],
      ["수정", false],
      ["\r", false],
      ["\x03", false],
      ["\xff", true],
    ]);
    keys.push("새");
    keys.push("폐기");
    keys.cancel();
    vi.runAllTimers();
    keys.push("연결");
    expect(send.mock.calls.slice(-2)).toEqual([
      ["새", false],
      ["연결", false],
    ]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
