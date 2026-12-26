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
import { RemoteInput, needsControl } from "../src/renderer/remote/input";
import { remoteScreen } from "../src/renderer/remote/screen";
import { Diagnostics, trafficLabel } from "../src/renderer/remote/diagnostics";
import { diagnosticEvents, EventTimeline } from "../src/shared/remote-events";
import {
  appFailure,
  channelFailure,
  requestFailure,
} from "../src/renderer/remote/error-details";
import {
  compatibleReport,
  diagnosticSamples,
  type DiagnosticReport,
} from "../src/shared/remote-diagnostics";
import {
  TransportProbes,
  probeLabel,
} from "../src/renderer/remote/transport-probes";

it.each([
  [0, "0 B"],
  [1023, "1023 B"],
  [1024, "1 KiB"],
  [1536, "1.5 KiB"],
  [1024 ** 2 - 1, "1 MiB"],
  [40087 * 1024, "39.1 MiB"],
  [1024 ** 3, "1 GiB"],
  [2.5 * 1024 ** 4, "2.5 TiB"],
  [Number.NaN, "—"],
] as const)("formats %d cumulative link bytes as %s", (bytes, label) => {
  expect(trafficLabel(bytes)).toBe(label);
});

it("pairs host stages only with the slowest reply and downgrades a copy for old guides", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(1000000);
    const log = new Diagnostics();
    log.reply(320, 240, { peerMs: 260, peerQueueMs: 5, decodeMs: 4 });
    log.reply(2929, 0, {
      peerMs: 8,
      peerQueueMs: 2,
      decodeMs: 1,
      peerLagMs: 7,
      peerBufferedKiB: 11,
    });
    log.reply(26, 5, { peerMs: 22, decodeMs: 1 });
    log.peak("orderedMs", 311);
    vi.advanceTimersByTime(5000);
    log.peak("viewerLagMs", 132);
    const rows = log.snapshot();
    expect(rows[0]).toMatchObject({
      slowReplies: 2,
      replyMs: 2929,
      peerMs: 8,
      peerQueueMs: 2,
      decodeMs: 1,
      peerBufferedKiB: 11,
      hostMs: 240,
      outsideMs: 2920,
    });
    expect(diagnosticSamples.safeParse(rows).success).toBe(true);
    const old = compatibleReport(
      {
        format: 1,
        platform: "darwin",
        version: "1.5.4",
        samples: rows,
      },
      "basic",
    );
    expect(old.samples).toEqual([
      { agoSec: 5, slowReplies: 2, replies: 3, replyMs: 2929, hostMs: 240 },
    ]);
    expect(rows[0].orderedMs).toBe(311);
    log.reply(1, 0, { peerMs: 100, decodeMs: 0 });
    expect(log.snapshot()[1].outsideMs).toBeUndefined();
    log.reply(300, 0, { peerMs: 200, decodeMs: 0 });
    log.reply(400, 0);
    expect(log.snapshot()[1]).not.toHaveProperty("peerMs");
  } finally {
    vi.useRealTimers();
  }
});

it("limits the timeline to ten minutes, coalesces bursts and freezes the reviewed ages", () => {
  vi.useFakeTimers();
  try {
    const log = new EventTimeline();
    log.record("offline");
    vi.advanceTimersByTime(499);
    log.record("offline");
    vi.advanceTimersByTime(1);
    log.record("offline");
    vi.advanceTimersByTime(599499);
    const reviewed = log.snapshot();
    expect(reviewed.map((e) => e.agoMs)).toEqual([599999, 599499]);
    vi.advanceTimersByTime(1);
    expect(log.snapshot().map((e) => e.agoMs)).toEqual([599500]);
    vi.advanceTimersByTime(500);
    expect(log.snapshot()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    expect(reviewed).toHaveLength(2);
    log.record("online");
    vi.setSystemTime(Date.now() - 10000);
    expect(log.snapshot()).toEqual([]);
    log.clear();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("rebases only validated host events and preserves local evidence in a full timeline", () => {
  vi.useFakeTimers();
  try {
    const log = new EventTimeline();
    for (let i = 0; i < 110; i++) {
      log.record(i % 2 ? "connected" : "retry");
      vi.advanceTimersByTime(10);
    }
    const local = log.snapshot();
    expect(local).toHaveLength(100);
    expect(local[0].agoMs).toBe(1000);
    const row = { source: "local", code: "iceFailed", agoMs: 250 } as const;
    for (const invalid of [
      [],
      Array(101).fill(row),
      [{ ...row, agoMs: 600000 }],
      [{ ...row, agoMs: -1 }],
      [{ ...row, agoMs: 0.5 }],
      [{ ...row, code: "raw error" }],
      [{ ...row, text: "private" }],
      [row, { ...row, agoMs: 251 }],
      [{ ...row, source: "peer" }],
    ])
      expect(log.acceptPeer(invalid)).toBe(false);
    expect(log.snapshot()).toEqual(local);
    expect(log.acceptPeer(Array(100).fill(row))).toBe(true);
    const merged = log.snapshot();
    expect(diagnosticEvents.safeParse(merged).success).toBe(true);
    expect(merged).toHaveLength(100);
    expect(merged.filter((e) => e.source === "local")).toEqual(
      local.slice(-50),
    );
    expect(log.acceptPeer([row])).toBe(true);
    vi.advanceTimersByTime(50);
    const events = log.snapshot();
    expect(events.filter((e) => e.source === "peer")).toEqual([
      { ...row, source: "peer", agoMs: 300 },
    ]);
    const report = {
      format: 1,
      platform: "win32",
      version: "1.5.4",
      samples: [{ agoSec: 0, inputs: 1 }],
      events,
    } satisfies DiagnosticReport;
    expect(compatibleReport(report, "stages")).not.toHaveProperty("events");
    expect(report.events).toEqual(log.snapshot());
    log.clear();
    expect(log.snapshot()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps only recognized causes and never retains a thrown object", () => {
  const reason = new TypeError(
    "Cannot read properties of undefined (reading 'private')",
  );
  reason.stack = "TypeError\n    at private (file:///private:17:42)";
  const fail = (reason: unknown) =>
    appFailure({ type: "unhandledrejection", reason } as PromiseRejectionEvent);
  expect(fail(reason)).toEqual({
    kind: "rejection",
    category: "ReadUndefined",
  });
  expect(fail("private")).toEqual({ kind: "rejection", category: "Unknown" });
  expect(
    fail(Object.assign(Error("private"), { name: "private" })).category,
  ).toBe("Unknown");
  expect(
    fail(
      new Proxy(Error(), {
        get() {
          throw Error("private");
        },
      }),
    ).category,
  ).toBe("Unknown");
  expect(requestFailure("files.list", "private")).toEqual({
    operation: "files",
  });
  expect(requestFailure("private")).toEqual({ operation: "other" });
  expect(
    channelFailure({
      error: {
        errorDetail: "sctp-failure",
        sctpCauseCode: 12,
        message: "private",
      },
    } as unknown as Event),
  ).toEqual({ rtcError: "sctp-failure", sctpCause: 12 });
  expect(
    channelFailure({
      error: { errorDetail: "private", sctpCauseCode: 65536 },
    } as unknown as Event),
  ).toEqual({ rtcError: "unknown" });
});

it("keeps distinct incident evidence and rejects extra or mismatched fields from a peer", () => {
  const log = new EventTimeline();
  const detail = {
    kind: "rejection",
    category: "Error",
    site: { line: 2, column: 34 },
  } as const;
  const context = { online: true, hidden: false };
  log.record("appError", detail, context);
  log.record("appError", detail, context);
  log.record("appError", { ...detail, kind: "exception" }, context);
  expect(log.snapshot()).toHaveLength(2);
  const row = log.snapshot()[0];
  for (const invalid of [
    { ...row, detail: { ...detail, stack: "private" } },
    { ...row, detail: { ...detail, site: { line: 1, column: -1 } } },
    { ...row, context: { ...context, ip: "private" } },
    {
      ...row,
      context: { ...context, remoteUsage: { cpu: 1, memory: 2, ageMs: 500 } },
    },
    { ...row, code: "online" },
    { ...row, detail: { operation: "files" } },
  ])
    expect(log.acceptPeer([invalid])).toBe(false);
  expect(log.acceptPeer([row])).toBe(true);
  expect(log.snapshot().find((e) => e.source === "peer")).toMatchObject({
    detail,
    context,
  });
  log.clear();
});

it("captures the WebRTC state before teardown and emits no duplicate close signal", async () => {
  const request = vi.fn().mockResolvedValue(undefined);
  class Peer {
    static latest: Peer;
    connectionState = "connected";
    iceConnectionState = "completed";
    sctp?: object;
    onconnectionstatechange?: () => void;
    constructor() {
      Peer.latest = this;
    }
    close() {
      this.connectionState = "closed";
    }
  }
  vi.stubGlobal("window", { remotePassport: { request } });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("RTCPeerConnection", Peer);
  vi.useFakeTimers();
  try {
    const { Link } = await import("../src/renderer/remote/link");
    for (const [state, trigger] of [
      ["disconnected", "rtcDisconnects"],
      ["failed", "rtcFailures"],
    ] as const) {
      const ended = vi.fn();
      const link = new Link("fixture", vi.fn(), ended);
      vi.advanceTimersByTime(65);
      Peer.latest.connectionState = state;
      Peer.latest.onconnectionstatechange!();
      link.close();
      expect(ended).toHaveBeenCalledTimes(1);
      expect(ended).toHaveBeenCalledWith(expect.any(String), trigger, 65);
      expect(Peer.latest.connectionState).toBe("closed");
    }
    const context = (rtc: string) => ({
      online: true,
      hidden: false,
      link: {
        rtc,
        ice: "completed",
        channel: "none",
        sctp: "none",
        receiveGapMs: 65,
        queuedKiB: 0,
        bufferedKiB: 0,
      },
    });
    expect(request.mock.calls.map(([message]) => message)).toEqual([
      {
        kind: "link-event",
        sid: "fixture",
        code: "rtcDisconnects",
        context: context("disconnected"),
      },
      { kind: "closed", sid: "fixture" },
      {
        kind: "link-event",
        sid: "fixture",
        code: "rtcFailures",
        context: context("failed"),
      },
      { kind: "closed", sid: "fixture" },
    ]);
    const fresh = new Link("fixture", vi.fn(), vi.fn());
    Peer.latest.sctp = {
      state: "connected",
      transport: {
        iceTransport: {
          getSelectedCandidatePair: () => ({
            local: { type: "host", protocol: "udp", address: "private" },
            remote: { type: "prflx", address: "private" },
          }),
        },
      },
    };
    expect(fresh.snapshot()?.route).toEqual({
      local: "host",
      remote: "prflx",
      protocol: "udp",
      ageMs: 0,
    });
    Peer.latest.sctp = {
      state: "closed",
      transport: {
        iceTransport: {
          getSelectedCandidatePair() {
            throw Error("closed");
          },
        },
      },
    };
    expect(fresh.snapshot()?.route).toBeUndefined();
    Peer.latest.connectionState = "closed";
    Peer.latest.onconnectionstatechange!();
    expect(request.mock.calls.at(-2)?.[0]).toMatchObject({
      code: "channelCloses",
      detail: { via: "connection" },
      context: { link: { rtc: "closed", sctp: "closed" } },
    });
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

it("tracks one outage through retries and times recovery only on a new workspace", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(1000000);
    const log = new Diagnostics();
    log.workspaceReady();
    expect(log.snapshot()).toEqual([]);
    log.disconnected("rtcDisconnects", 87);
    vi.advanceTimersByTime(1500);
    log.disconnected("otherCloses");
    vi.advanceTimersByTime(990);
    log.workspaceReady();
    vi.advanceTimersByTime(1000);
    log.workspaceReady();
    vi.advanceTimersByTime(2000);
    log.disconnected("workspaceTimeouts", 12000);
    log.peak("peerLagMs", 5);
    vi.advanceTimersByTime(5000);
    log.workspaceReady();
    const samples = log.snapshot();
    expect(samples).toEqual([
      {
        agoSec: 10,
        disconnects: 1,
        rtcDisconnects: 1,
        lastReceiveGapMs: 87,
        reconnectMs: 2490,
      },
      {
        agoSec: 5,
        disconnects: 1,
        workspaceTimeouts: 1,
        lastReceiveGapMs: 12000,
        peerLagMs: 5,
      },
      { agoSec: 0, reconnectMs: 5000 },
    ]);
    expect(diagnosticSamples.safeParse(samples).success).toBe(true);
    const report = {
      format: 1,
      platform: "darwin",
      version: "1.5.4",
      samples,
    } as const;
    expect(compatibleReport(report, "stages").samples).toEqual([
      { agoSec: 10, disconnects: 1 },
      { agoSec: 5, disconnects: 1, peerLagMs: 5 },
    ]);
    expect(compatibleReport(report, "basic").samples).toEqual([
      { agoSec: 10, disconnects: 1 },
      { agoSec: 5, disconnects: 1 },
    ]);
    expect(samples[0].rtcDisconnects).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it("compares echoes by sequence, ignores duplicates and stops measuring on close", () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  try {
    vi.setSystemTime(1000000);
    const log = new Diagnostics();
    const ordered = vi.fn();
    let direct = true;
    const probes = new TransportProbes(log, ordered, () => direct);
    const channel = {
      label: probeLabel,
      maxRetransmits: 0,
      ordered: false,
      send: vi.fn(),
      close: vi.fn(),
      readyState: "open",
      bufferedAmount: 0,
    } as unknown as RTCDataChannel;
    const echo = (id: number) =>
      channel.onmessage!.call(
        channel,
        new MessageEvent("message", { data: new Uint32Array([id]).buffer }),
      );
    probes.attach(channel);
    probes.input();
    vi.advanceTimersByTime(500);
    expect(ordered).toHaveBeenCalledWith(1);
    vi.advanceTimersByTime(9);
    echo(1);
    echo(1);
    vi.advanceTimersByTime(510);
    probes.orderedEcho(2);
    vi.advanceTimersByTime(91);
    probes.orderedEcho(1);
    echo(2);
    expect(probes.snapshot()).toEqual({
      orderedMs: 19,
      unorderedMs: 110,
      ageMs: 0,
    });
    expect(log.snapshot()[0]).toMatchObject({
      probes: 2,
      orderedMs: 610,
      unorderedMs: 110,
      probeGapMs: 601,
    });
    vi.advanceTimersByTime(5500);
    expect(log.snapshot().some((row) => row.probeTimeouts)).toBe(true);
    direct = false;
    const sent = ordered.mock.calls.length;
    probes.input();
    vi.advanceTimersByTime(1500);
    expect(channel.send).toHaveBeenCalledTimes(sent);
    expect(ordered).toHaveBeenCalledTimes(sent);
    probes.close();
    const before = log.snapshot();
    vi.advanceTimersByTime(1000);
    expect(log.snapshot()).toEqual(before);
    expect(channel.close).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(10000);
    expect(probes.snapshot()).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("keeps brief stalls, not individual keystrokes, in a bounded diagnostic window", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(1000000);
    const log = new Diagnostics();
    log.add("inputs");
    log.peak("queueMs", 8);
    log.reply(401.2, 3);
    log.reply(65, "private");
    log.peak("rttMs", NaN);
    log.traffic("sentKiB", 10);
    log.traffic("sentKiB", 1013);
    const snapshot = log.snapshot();
    expect(snapshot).toEqual([
      {
        agoSec: 0,
        inputs: 1,
        queueMs: 8,
        replies: 2,
        replyMs: 401,
        hostMs: 3,
        slowReplies: 1,
        sentKiB: 1,
      },
    ]);
    log.peak("queueMs", 99);
    expect(snapshot[0].queueMs).toBe(8);
    for (let i = 1; i <= 120; i++) {
      vi.advanceTimersByTime(5000);
      log.peak("rttMs", i);
    }
    expect(log.snapshot()).toHaveLength(120);
    expect(log.snapshot()[0]).toEqual({ agoSec: 595, rttMs: 1 });
    expect(diagnosticSamples.safeParse(log.snapshot()).success).toBe(true);
    vi.setSystemTime(1200000);
    expect(log.snapshot().every((s) => s.agoSec >= 0)).toBe(true);
    vi.advanceTimersByTime(600000);
    expect(log.snapshot()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("rejects free text, impossible times and unbounded diagnostic counters", () => {
  const sample = { agoSec: 0, inputs: 2 };
  for (const rows of [
    [],
    [{ ...sample, data: "text" }],
    [{ ...sample, hostMs: -1 }],
    [{ ...sample, agoSec: 600 }],
    [sample, sample],
    [{ ...sample, inputs: 1_000_001 }],
  ])
    expect(diagnosticSamples.safeParse(rows).success).toBe(false);
});

it("keeps up to 10000 prior lines within the Orbit history budget", () => {
  const render = vi.fn((n: number) => n + "\r\n현재 화면");
  expect(remoteScreen(12345, render)).toBe("10000\r\n현재 화면");
  expect(remoteScreen(0, render)).toBe("0\r\n현재 화면");
  const row = "\x1b[31m" + "한".repeat(80) + "\x1b[0m\r\n";
  const dense = vi.fn((n: number) => row.repeat(n) + "live");
  const data = remoteScreen(10000, dense);
  expect(dense.mock.calls).toEqual([[10000], [5000]]);
  expect(data).toBe(row.repeat(5000) + "live");
  expect(Buffer.byteLength(JSON.stringify(data))).toBeLessThanOrEqual(
    2 * 1024 * 1024,
  );
});

it("counts JSON escaping and falls back to an intact current screen", () => {
  const render = vi.fn((n: number) =>
    n ? "\x1b".repeat(400000) : "\x1b[H현재 화면",
  );
  expect(remoteScreen(3, render)).toBe("\x1b[H현재 화면");
  expect(render.mock.calls).toEqual([[3], [1], [0]]);
});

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

it("warns on blocked terminal input without interrupting copy, view shortcuts or scroll", () => {
  const key = {
    key: "a",
    code: "KeyA",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  };
  expect(needsControl(key, false, false)).toBe(true);
  expect(
    needsControl({ ...key, key: "Process", keyCode: 229 }, false, true),
  ).toBe(true);
  expect(
    needsControl({ ...key, key: "Enter", code: "Enter" }, false, false),
  ).toBe(true);
  expect(
    needsControl(
      { ...key, metaKey: true, key: "v", code: "KeyV" },
      false,
      true,
    ),
  ).toBe(true);
  const copy = { ...key, key: "c", code: "KeyC" };
  expect(needsControl({ ...copy, ctrlKey: true }, false, false)).toBe(true);
  expect(needsControl({ ...copy, ctrlKey: true }, true, false)).toBe(false);
  expect(needsControl({ ...copy, metaKey: true }, true, true)).toBe(false);
  expect(
    needsControl(
      { ...key, ctrlKey: true, shiftKey: true, key: "F", code: "KeyF" },
      false,
      false,
    ),
  ).toBe(false);
  expect(
    needsControl(
      { ...key, altKey: true, key: "ArrowRight", code: "ArrowRight" },
      false,
      true,
    ),
  ).toBe(false);
  expect(
    needsControl(
      { ...key, shiftKey: true, key: "PageUp", code: "PageUp" },
      false,
      false,
    ),
  ).toBe(false);
  expect(
    needsControl({ ...key, key: "Meta", code: "MetaLeft" }, false, true),
  ).toBe(false);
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
    vi.advanceTimersByTime(5);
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
