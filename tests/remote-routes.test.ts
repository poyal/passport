import { expect, it, onTestFinished, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";
import { bindingReply, lanAnswer, localBinding } from "../src/main/remote/lan";
import { isLanAddress } from "../src/shared/remote";
import { ViewerRepaint } from "../src/main/remote/viewer-repaint";
import type { BrowserWindow } from "electron";

const local = "192.168.19.11";
const publicIP = "198.51.100.12";
const candidate = (ip: string, kind = "srflx") =>
  "a=candidate:960 1 udp 1677734911 " +
  ip +
  " 51990 typ " +
  kind +
  " raddr 0.0.0.0 rport 0\r\n";
const request = Buffer.from("000100002112a442000102030405060708090a0b", "hex");

it("only binds a host's own private IPv4 interface", async () => {
  for (const v of [
    "0.0.0.0",
    "127.0.0.1",
    "169.254.1.11",
    "::1",
    "fd00::2",
    "100.64.1.2",
    "172.32.0.1",
    "172.15.0.1",
    "10.1.0.999",
    "192.168.0.05",
    publicIP,
  ]) {
    expect(isLanAddress(v)).toBe(false);
    expect(await localBinding(v, candidate(publicIP))).toBeUndefined();
  }
  for (const v of ["10.12.33.1", "172.16.0.1", "172.31.255.1", local])
    expect(isLanAddress(v)).toBe(true);
  for (const sdp of [
    candidate(publicIP, "host"),
    candidate("0.0.0.0"),
    candidate(local),
    candidate("100.64.1.2"),
    candidate(publicIP).replace("udp", "tcp"),
  ]) {
    expect(await localBinding(local, sdp)).toBeUndefined();
  }
});

it("keeps direct ICE candidates on the same exit and removes LAN data on other exits", () => {
  const publicLine = candidate(publicIP);
  const mdns = candidate("c27da038.local", "host");
  const shared =
    "c=IN IP4 " +
    local +
    "\r\n" +
    mdns +
    candidate(local) +
    publicLine.replace("0.0.0.0", local);
  expect(lanAnswer(mdns + publicLine, shared, local)).toBe(shared);
  const expected = "c=IN IP4 0.0.0.0\r\n" + mdns + publicLine;
  for (const offer of [
    candidate("198.51.100.120"),
    mdns,
    "",
    candidate(local),
    candidate(publicIP, "host"),
  ]) {
    const filtered = lanAnswer(offer, shared, local);
    expect(filtered).not.toContain(local);
    expect(filtered).toBe(expected);
  }
  expect(lanAnswer(publicLine, mdns + candidate(local), local)).toBe(mdns);
});

it("only answers a valid STUN binding from the same IP and maps its actual UDP port", () => {
  const peer = { address: local, port: 51990 };
  const result = bindingReply(local, peer, request)!;
  expect(result.length).toBe(32);
  expect(result.readUInt16BE(0)).toBe(0x101);
  expect(result.readUInt16BE(20)).toBe(32);
  expect(result.subarray(4, 20)).toEqual(request.subarray(4, 20));
  expect(result.readUInt16BE(26) ^ 0x2112).toBe(peer.port);
  expect(result.readUInt32BE(28) ^ 0x2112a442).toBe(0xc0a8130b | 0);
  expect(
    bindingReply(local, { ...peer, address: "192.168.19.12" }, request),
  ).toBeUndefined();
  expect(bindingReply(local, { ...peer, port: 53 }, request)).toBeUndefined();
  const attribute = Buffer.concat([request, Buffer.from("80010004", "hex")]);
  attribute.writeUInt16BE(4, 2);
  const invalidType = Buffer.from(request);
  invalidType[0] = 1;
  const wrongCookie = Buffer.from(request);
  wrongCookie[7] = 0;
  const required = Buffer.from(attribute);
  required.writeUInt32BE(0x00010000, 20);
  for (const bad of [
    Buffer.alloc(0),
    request.subarray(1),
    attribute,
    invalidType,
    wrongCookie,
    required,
    Buffer.alloc(516),
  ])
    expect(bindingReply(local, peer, bad)).toBeUndefined();
});

const address = Object.values(networkInterfaces())
  .flat()
  .find((i) => !i?.internal && isLanAddress(i?.address))?.address;
it.skipIf(!address)(
  "releases its private socket after candidate gathering",
  async () => {
    const binding = await localBinding(address, candidate(publicIP));
    expect(binding).toBeDefined();
    const udp = createSocket("udp4");
    const port = Number(binding!.url.split(":").at(-1));
    try {
      const waiting = once(udp, "message", {
        signal: AbortSignal.timeout(1800),
      });
      udp.bind(0, address);
      await once(udp, "listening");
      udp.send(request, port, address);
      const [data] = await waiting;
      expect(data.readUInt16BE(26) ^ 0x2112).toBe(udp.address().port);
    } finally {
      udp.close();
      binding!.close();
      binding!.close();
    }
    const probe = createSocket("udp4");
    try {
      probe.bind(port, address);
      await once(probe, "listening");
    } finally {
      probe.close();
    }
  },
);

async function viewer() {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.doUnmock("../src/renderer/remote/link");
    vi.resetModules();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const target = new EventTarget();
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("navigator", { onLine: true });
  const request = vi
    .fn()
    .mockResolvedValueOnce({ sid: "test", name: "test", retired: [] })
    .mockRejectedValue(Error("연결 대기"));
  let endpoint: any;
  let notify!: (msg: {
    kind: string;
    sid?: string;
    check?: boolean;
    value?: boolean;
  }) => void;
  vi.stubGlobal(
    "window",
    Object.assign(target, {
      remotePassport: {
        listen(callback: typeof notify) {
          notify = callback;
          return () => {};
        },
        request,
      },
      setTimeout,
      clearTimeout,
    }),
  );
  vi.doMock("../src/renderer/remote/link", () => ({
    Link: class {
      constructor(
        public sid: string,
        public receive: any,
        public end: any,
        _stats: unknown,
        _stun: unknown,
        _local: unknown,
        _diagnostics: unknown,
        public phase: (phase: string) => void,
      ) {
        endpoint = this;
      }
      start() {}
      snapshot() {
        return undefined;
      }
      send = vi.fn();
      close(reason = "접속 종료") {
        this.end(reason);
      }
    },
  }));
  const { Client } = await import("../src/renderer/remote/client");
  const event = vi.fn();
  const c = new Client(event);
  await c.connect();
  return {
    c,
    event,
    endpoint,
    target,
    notify,
    request,
    current: () => endpoint,
  };
}

it("blocks new actions without replay and waits for a fresh workspace reply after ICE recovery", async () => {
  const { c, endpoint, request, notify } = await viewer();
  const pause = vi.fn();
  c.inputPauses.add(pause);
  endpoint.receive({ kind: "workspace" });
  endpoint.receive({ kind: "reply", seq: 1 });
  endpoint.send.mockClear();
  const pending = c.call("input", { data: "once" });
  endpoint.phase("waiting");
  endpoint.phase("restart");
  notify({ kind: "viewer-redraw", check: true });
  expect(pause).toHaveBeenCalledOnce();
  for (const kind of [
    "input",
    "paste",
    "take",
    "image.end",
    "layout",
    "share.send",
    "transfer.add",
  ])
    await expect(c.call(kind)).rejects.toThrow(/복구 중/);
  expect(endpoint.send).toHaveBeenCalledTimes(1);
  endpoint.phase("checking");
  expect(endpoint.send).toHaveBeenLastCalledWith({ kind: "probe", seq: 3 });
  endpoint.receive({ kind: "reply", seq: 2 });
  await pending;
  expect(c.recovering).toBe(true);
  notify({ kind: "visible", value: false });
  endpoint.receive({ kind: "reply", seq: 3 });
  expect(c.recovering).toBe(false);
  expect(endpoint.send).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledOnce();
  c.close();
});

it("cancels a pending automatic retry on a late signed host stop for the lost connection", async () => {
  const { c, endpoint, request, notify, target } = await viewer();
  endpoint.receive({ kind: "workspace" });
  endpoint.receive({ kind: "reply", seq: 1 });
  endpoint.close("통신 채널 오류 · 다시 연결 중");
  notify({ kind: "host-stop", sid: "test" });
  target.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(20000);
  expect(request).toHaveBeenCalledOnce();
  c.close();
});

it("coalesces local wake signals and retries a missing frame only on the local window", () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const invalidate = vi.fn(),
    post = vi.fn();
  let minimized = false;
  const win = {
    isDestroyed: () => false,
    isMinimized: () => minimized,
    webContents: {
      invalidate,
      isDestroyed: () => false,
      isCrashed: () => false,
    },
  } as unknown as BrowserWindow;
  const repaint = new ViewerRepaint(win, post);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  repaint.schedule(true);
  repaint.schedule(false);
  vi.advanceTimersByTime(110);
  expect(invalidate).toHaveBeenCalledOnce();
  const { frame, check } = post.mock.calls[0][1];
  expect(check).toBe(true);
  repaint.painted(frame - 1);
  vi.advanceTimersByTime(5000);
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenLastCalledWith(win, {
    kind: "viewer-redraw",
    frame,
    check: false,
  });
  expect(warn).toHaveBeenCalledOnce();
  repaint.schedule(true);
  vi.advanceTimersByTime(110);
  repaint.painted(post.mock.calls[2][1].frame);
  vi.advanceTimersByTime(5000);
  expect(post).toHaveBeenCalledTimes(3);
  repaint.schedule(true);
  minimized = true;
  vi.advanceTimersByTime(110);
  repaint.schedule(true);
  minimized = false;
  vi.advanceTimersByTime(5000);
  expect(post).toHaveBeenCalledTimes(3);
  repaint.schedule(true);
  repaint.cancel();
  vi.advanceTimersByTime(5000);
  expect(post).toHaveBeenCalledTimes(3);
});

it("only probes an established workspace after local wake, accepting a 1.5.1 rejection as a reply", async () => {
  const { c, endpoint, notify, event, request } = await viewer();
  const wake = { kind: "viewer-redraw", check: true };
  notify(wake);
  expect(endpoint.send).not.toHaveBeenCalled();
  endpoint.receive({ kind: "workspace" });
  endpoint.receive({ kind: "reply", seq: 1 });
  endpoint.send.mockClear();
  event.mockClear();
  endpoint.receive(wake);
  endpoint.receive({ kind: "checking", value: true });
  expect(event).not.toHaveBeenCalled();
  notify({ kind: "viewer-redraw", check: false });
  expect(endpoint.send).not.toHaveBeenCalled();
  notify(wake);
  notify(wake);
  expect(endpoint.send).toHaveBeenCalledExactlyOnceWith({
    kind: "probe",
    seq: 2,
  });
  endpoint.receive({
    kind: "reply",
    seq: 2,
    error: "원격에서 허용되지 않은 작업입니다.",
  });
  expect(event).toHaveBeenLastCalledWith({ kind: "checking", value: false });
  await vi.advanceTimersByTimeAsync(14000);
  expect(request).toHaveBeenCalledOnce();
  expect(endpoint.send).toHaveBeenCalledOnce();
  c.close();
});

it("does not replay a tab request on probe timeout or use old checks to close a new link", async () => {
  const { c, endpoint, notify, request, current } = await viewer();
  endpoint.receive({ kind: "workspace" });
  endpoint.receive({ kind: "reply", seq: 1 });
  endpoint.send.mockClear();
  const add = expect(c.call("add", { window: 1 })).rejects.toThrow(
    /결과를 확인/,
  );
  notify({ kind: "viewer-redraw", check: true });
  await vi.advanceTimersByTimeAsync(5001);
  expect(
    endpoint.send.mock.calls.map(([m]: [{ kind: string }]) => m.kind),
  ).toEqual(["add", "probe", "probe"]);
  endpoint.receive({ kind: "reply", seq: 999 });
  await vi.advanceTimersByTimeAsync(7000);
  await add;
  request.mockResolvedValueOnce({ sid: "new", name: "test", retired: [] });
  await vi.advanceTimersByTimeAsync(15000);
  const next = current();
  expect(next).not.toBe(endpoint);
  next.receive({ kind: "workspace" });
  next.receive({ kind: "reply", seq: 1 });
  notify({ kind: "viewer-redraw", check: true });
  endpoint.receive({ kind: "reply", seq: 2 });
  endpoint.end("기기 간 연결 끊김");
  await vi.advanceTimersByTimeAsync(5100);
  expect(next.send).toHaveBeenLastCalledWith({ kind: "probe", seq: 3 });
  const response = c.call("activities");
  next.receive({ kind: "reply", seq: 4, value: [] });
  await expect(response).resolves.toEqual([]);
  await vi.advanceTimersByTimeAsync(15000);
  expect(request).toHaveBeenCalledTimes(2);
  expect(endpoint.send).toHaveBeenCalledTimes(3);
  c.close();
});

it("cancels wake checks on minimize, late responses and intentional disconnect", async () => {
  const { c, endpoint, notify, request } = await viewer();
  const wake = { kind: "viewer-redraw", check: true };
  endpoint.receive({ kind: "workspace" });
  endpoint.receive({ kind: "reply", seq: 1 });
  notify(wake);
  await vi.advanceTimersByTimeAsync(5100);
  endpoint.receive({ kind: "reply", seq: 2 });
  await vi.advanceTimersByTimeAsync(13000);
  notify(wake);
  notify({ kind: "visible", value: false });
  await vi.advanceTimersByTimeAsync(13000);
  notify(wake);
  endpoint.end("접속 종료");
  notify(wake);
  await vi.advanceTimersByTimeAsync(13000);
  expect(request).toHaveBeenCalledOnce();
  c.close();
});

it("keeps device identity, connection state and visibility local to the viewer", async () => {
  const { c, event, endpoint, notify } = await viewer();
  expect(event).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "name", name: "test" }),
  );
  event.mockClear();
  for (const kind of [
    "name",
    "stats",
    "visible",
    "offline",
    "viewer-color",
    "unknown",
  ])
    endpoint.receive({ kind, name: "other", value: false });
  expect(event).not.toHaveBeenCalled();
  notify({ kind: "visible" });
  endpoint.receive({ kind: "workspace" });
  expect(event.mock.calls.map(([msg]) => msg.kind)).toEqual([
    "visible",
    "workspace",
  ]);
  c.close();
});

it("snapshots failures without payloads and excludes stale or unsubscribed usage", async () => {
  const { c, endpoint } = await viewer();
  endpoint.receive({ kind: "workspace", value: { deviceUsage: true } });
  endpoint.receive({ kind: "reply", seq: 1 });
  let seq = 1;
  const subscribe = async (enabled: boolean) => {
    const pending = c.call("device-usage", enabled);
    endpoint.receive({ kind: "reply", seq: ++seq });
    await pending;
    endpoint.receive({ kind: "device-usage", value: { cpu: 72, memory: 57 } });
  };
  await subscribe(true);
  const failed = c.call("files.action", { path: "private" });
  endpoint.receive({
    kind: "reply",
    seq: ++seq,
    error: "private",
    cause: "EACCES",
  });
  await expect(failed).rejects.toThrow();
  const reviewed = c.diagnostics.events.snapshot();
  expect(reviewed.at(-1)).toMatchObject({
    code: "requestFailed",
    detail: { operation: "files", cause: "EACCES" },
    context: { pending: 1, remoteUsage: { cpu: 72, memory: 57, ageMs: 0 } },
  });
  expect(JSON.stringify(reviewed)).not.toContain("private");
  vi.advanceTimersByTime(10000);
  c.diagnostics.events.record("probeTimeout");
  expect(
    c.diagnostics.events.snapshot().at(-1)?.context?.remoteUsage,
  ).toBeUndefined();
  await subscribe(false);
  c.diagnostics.events.record("slowReply");
  expect(
    c.diagnostics.events.snapshot().at(-1)?.context?.remoteUsage,
  ).toBeUndefined();
  c.close();
});

it("accepts only numeric host usage percentages on an established workspace", async () => {
  const { c, endpoint, event } = await viewer();
  const value = { cpu: 0, memory: 100 };
  event.mockClear();
  endpoint.receive({ kind: "device-usage", value });
  expect(event).not.toHaveBeenCalled();
  endpoint.receive({ kind: "workspace", value: { deviceUsage: true } });
  event.mockClear();
  for (const invalid of [
    { cpu: 101, memory: 5 },
    { cpu: 4, memory: -1 },
    { cpu: "20", memory: 3 },
    { ...value, name: "other" },
  ])
    endpoint.receive({ kind: "device-usage", value: invalid });
  endpoint.receive({ kind: "device-usage", value, stream: "wrong" });
  expect(event).not.toHaveBeenCalled();
  endpoint.receive({ kind: "device-usage", value });
  expect(event).toHaveBeenCalledWith({ kind: "device-usage", value });
  c.close();
});

it("keeps a local reclaim only for the lifetime of that terminal", async () => {
  const { c, endpoint } = await viewer();
  const id = randomUUID();
  const generation = randomUUID();
  const removed = randomUUID();
  c.reclaimed.set(id, generation);
  c.reclaimed.set(removed, randomUUID());
  const update = (generation: string) =>
    endpoint.receive({
      kind: "workspace",
      value: { sessions: { [id]: { generation } } },
    });
  update(generation);
  expect([...c.reclaimed]).toEqual([[id, generation]]);
  update(randomUUID());
  expect(c.reclaimed.size).toBe(0);
  c.close();
});

it("only grants input after a local take and its matching successful reply", async () => {
  const { c, endpoint } = await viewer();
  const id = randomUUID(),
    stream = randomUUID();
  const listener = vi.fn();
  c.listeners.set(stream, listener);
  const grant = { kind: "control", id, stream, lease: randomUUID() };
  endpoint.receive(grant);
  const first = c.take(id, stream);
  endpoint.receive({ ...grant, id: randomUUID() });
  endpoint.receive({ ...grant, stream: randomUUID() });
  endpoint.receive({ ...grant, lease: "invalid" });
  endpoint.receive({ kind: "reply", seq: 1 });
  await expect(first).rejects.toThrow(/조작권/);
  const denied = c.take(id, stream);
  endpoint.receive(grant);
  endpoint.receive({ kind: "reply", seq: 2, error: "거절" });
  await expect(denied).rejects.toThrow("거절");
  const accepted = c.take(id, stream);
  endpoint.receive(grant);
  expect(listener).not.toHaveBeenCalled();
  endpoint.receive({ kind: "reply", seq: 3 });
  await accepted;
  expect(listener).toHaveBeenCalledWith(grant);
  endpoint.receive({ ...grant, lease: randomUUID() });
  expect(listener).toHaveBeenCalledOnce();
  endpoint.receive({ kind: "control", id, stream });
  expect(listener).toHaveBeenLastCalledWith({ kind: "control", id, stream });
  c.close();
});

it("discards grants on revocation, retry, timeout, panel teardown and link loss", async () => {
  const { c, endpoint } = await viewer();
  const id = randomUUID(),
    stream = randomUUID();
  const listener = vi.fn();
  c.listeners.set(stream, listener);
  const grant = { kind: "control", id, stream, lease: randomUUID() };
  let seq = 0;
  for (const kind of ["control", "retry"]) {
    const pending = c.take(id, stream);
    endpoint.receive(grant);
    endpoint.receive({ kind, id, stream });
    endpoint.receive({ kind: "reply", seq: ++seq });
    await pending;
  }
  const timeout = expect(c.take(id, stream)).rejects.toThrow(/시간 초과/);
  await vi.advanceTimersByTimeAsync(45001);
  await timeout;
  seq++;
  endpoint.receive(grant);
  const detached = c.take(id, stream);
  endpoint.receive(grant);
  c.listeners.delete(stream);
  endpoint.receive({ kind: "reply", seq: ++seq });
  await detached;
  c.listeners.set(stream, listener);
  const disconnected = c.take(id, stream);
  endpoint.receive(grant);
  endpoint.end("접속 종료");
  await expect(disconnected).rejects.toThrow(/결과를 확인/);
  expect(listener.mock.calls.map(([msg]) => msg.lease)).toEqual([
    undefined,
    undefined,
  ]);
  c.close();
});

it("keeps trying past a stalled guide heartbeat, never resends input and stops on explicit close", async () => {
  const { c, endpoint, target, notify, request } = await viewer();
  endpoint.receive({ kind: "workspace" });
  notify({ kind: "peer-online" });
  expect(request).toHaveBeenCalledTimes(1);
  const pending = c.call("input", "one");
  endpoint.end("기기 간 연결 끊김");
  await expect(pending).rejects.toThrow(/결과를 확인/);
  notify({ kind: "peer-online" });
  notify({ kind: "peer-online" });
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(55000);
  const attempts = request.mock.calls.length;
  expect(attempts).toBeGreaterThan(4);
  target.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledTimes(attempts + 1);
  c.close();
  notify({ kind: "peer-online" });
  target.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(90000);
  expect(request).toHaveBeenCalledTimes(attempts + 1);
  expect(request.mock.calls.every(([m]) => m.kind === "open")).toBe(true);
});
