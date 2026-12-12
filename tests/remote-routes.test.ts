import { expect, it, vi } from "vitest";
import { once } from "node:events";
import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";
import { bindingReply, lanAnswer, localBinding } from "../src/main/remote/lan";
import { isLanAddress } from "../src/shared/remote";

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

it("keeps trying past a stalled guide heartbeat, never resends input and stops on explicit close", async () => {
  vi.useFakeTimers();
  const target = new EventTarget();
  const request = vi
    .fn()
    .mockResolvedValueOnce({ sid: "test", name: "test", retired: [] })
    .mockRejectedValue(Error("연결 대기"));
  let endpoint: any;
  let notify!: (msg: { kind: string }) => void;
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
      ) {
        endpoint = this;
      }
      start() {}
      send() {}
      close() {
        this.end("접속 종료");
      }
    },
  }));
  try {
    const { Client } = await import("../src/renderer/remote/client");
    const c = new Client(() => {});
    await c.connect();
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
  } finally {
    vi.doUnmock("../src/renderer/remote/link");
    vi.resetModules();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
