// Two disposable WebRTC peers in this process. Only the ICE addresses in the
// fixture are replaced, leaving the ordered data channel and app bytes intact.
// Both sockets bind, accept and send exclusively on IPv4 loopback.
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { createSocket } from "node:dgram";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
const { product, expected } = await import(
  pathToFileURL(path.resolve(process.argv[2], "station.mjs"))
);
const hash = (s) => createHash("sha256").update(s).digest("hex");
const stations = [];

const ip = "127.0.0.1";
const sides = [0, 1].map(() => ({
    socket: createSocket("udp4"),
    port: 0,
    seen: 0,
    dropped: 0,
    reordered: 0,
    last: 0,
  })),
  timers = new Set();
let loss = 0,
  rtt = 0,
  seed = 0x9ba3;
const rand = () =>
  (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
function condition(n, delay = 0) {
  loss = n;
  rtt = delay;
}
async function patchPeer(side, page, init) {
  const a = sides[side],
    b = sides[1 - side];
  a.socket.bind(0, ip);
  await once(a.socket, "listening");
  a.bound = true;
  a.socket.on("message", (bytes, from) => {
    if (
      from.address !== ip ||
      from.port === a.socket.address().port ||
      from.port === b.socket.address().port
    )
      return;
    // Learn each ephemeral source from its first STUN binding request.
    if (!a.port) {
      if (
        bytes.length < 20 ||
        bytes.readUInt16BE(0) !== 1 ||
        bytes.readUInt32BE(4) !== 0x2112a442
      )
        return;
      a.port = from.port;
    }
    if (from.port !== a.port || !b.port) return;
    a.seen++;
    if (rand() * 100 < loss) {
      a.dropped++;
      return;
    }
    const ms = rtt / 2 + (rtt ? (rand() - 0.5) * 20 : 0);
    const due = Date.now() + ms;
    if (due < a.last) a.reordered++;
    a.last = due;
    const timer = setTimeout(
      () => {
        timers.delete(timer);
        b.socket.send(bytes, b.port, ip);
      },
      Math.max(0, ms),
    );
    timers.add(timer);
  });
  function local({ port, ip }) {
    const p = RTCPeerConnection.prototype,
      orig = p.setRemoteDescription;
    p.setRemoteDescription = function (d) {
      if (!d?.sdp) return orig.call(this, d);
      let added = false;
      const sdp = d.sdp
        .split("\n")
        .map((l) => {
          if (!l.startsWith("a=candidate:")) return l;
          if (added || !/\sudp\s/i.test(l)) return;
          added = true;
          return (
            "a=candidate:1 1 udp 2122260223 " +
            ip +
            " " +
            port +
            " typ host generation 0\r"
          );
        })
        .filter((l) => l !== undefined)
        .join("\n");
      return orig.call(this, { type: d.type, sdp });
    };
  }
  const target = { port: a.socket.address().port, ip };
  if (init) await page.context().addInitScript(local, target);
  else await page.evaluate(local, target);
}
function counts() {
  return sides.map(({ seen, dropped, reordered }) => ({
    seen,
    dropped,
    reordered,
  }));
}

async function launch() {
  const app = await product();
  stations.push(app);
  return app;
}
async function main() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const host = await launch(),
    viewer = await launch(),
    h = host.commands,
    w = viewer.commands;
  const text = await h.guide({ address: "127.0.0.1", port });
  const id = await h.join({ text, name: "Replay lab" });
  await expect.poll(async () => (await h.state()).status).toBe("온라인");
  const peer = await w.join({ text, name: "Loss lab" });
  await expect.poll(async () => (await h.state()).requests.length).toBe(1);
  await h.approve(peer);
  await expect.poll(async () => (await w.state()).devices.length).toBe(2);
  const initial = await h.start(),
    { identity, generation } = initial;
  await patchPeer(0, host.station.page, false);
  await patchPeer(1, viewer.station.page, true);
  const shown = viewer.station.app.waitForEvent("window");
  console.log("open", await w.open({ id, identity }));
  const view = await shown;
  await w.take();
  let record = "작성 중";
  async function exact(timeout = 40000) {
    const target = hash(record);
    await expect
      .poll(
        async () => {
          const info = await h.info();
          assert.equal(info.generation, generation);
          return info.hash;
        },
        { timeout, intervals: [50, 75, 100, 200] },
      )
      .toBe(target);
  }
  await exact();
  assert(
    sides.every((s) => s.seen > 0),
    "A peer bypassed the test path",
  );
  condition(100);
  await wait(250);
  await view.keyboard.insertText("hold");
  await wait(1800);
  const seen = await h.info();
  condition(0);
  assert(sides[1].dropped > 0, "No viewer packets dropped");
  assert.equal(
    seen.hash,
    hash(record),
    "The viewer delivered input despite a total loss rule",
  );
  record += "hold";
  await exact();
  console.log("PASS verified 100% loss with 1.8s stall and exact recovery");
  for (const [loss, rtt] of [
    [0, 0],
    [3, 100],
    [5, 200],
    ...Array.from({ length: 5 }, () => [10, 320]),
  ]) {
    condition(loss, rtt);
    const start = Date.now();
    const n = Buffer.byteLength(record);
    // Keep the original UI budget visible, but keep checking the same receipt
    // without injecting the text again if the channel is slow.
    const { echoMs } = await w.input(n, 40000);
    record += expected.slice("작성 중".length);
    await exact();
    console.log(
      "PASS",
      JSON.stringify({
        loss,
        rtt,
        ms: Date.now() - start,
        echoMs,
        over9s: echoMs > 9000,
        bytes: Buffer.byteLength(record),
      }),
    );
  }
  condition(0);
  await wait(900);
  await exact();
  assert(sides.every((s) => s.dropped > 0 && s.reordered > 0));
  await w.closeWithButton();
  console.log("Final bytes", Buffer.byteLength(record));
}
try {
  await main();
} finally {
  console.log("Measured", counts());
  for (const t of timers) clearTimeout(t);
  for (const s of sides) if (s.bound) s.socket.close();
  const results = await Promise.allSettled(
    stations.reverse().map((a) => a.close()),
  );
  for (const result of results)
    if (result.status === "rejected") throw result.reason;
}
