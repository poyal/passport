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
import { measure } from "./typing.mjs";
import { checkDiagnostics } from "./diagnostics.mjs";
import { observe, interrupt, reconnect } from "./transfer-check.mjs";
const { product, expected } = await import(
  pathToFileURL(path.resolve(process.argv[2], "station.mjs"))
);
// An optional second build exercises both directions of a rolling update.
const other = process.argv.slice(3).find((arg) => !arg.startsWith("--"));
const viewerProduct = other
  ? (await import(pathToFileURL(path.resolve(other, "station.mjs")))).product
  : product;
const hash = (s) => createHash("sha256").update(s).digest("hex");
const stations = [];

const ip = "127.0.0.1";
const sides = [0, 1].map(() => ({
    socket: createSocket("udp4"),
    port: 0,
    seen: 0,
    udpBytes: 0,
    dropped: 0,
    reordered: 0,
    last: 0,
  })),
  timers = new Set();
const stages = process.argv.includes("--stages");
let dropNext = false;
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
    a.udpBytes += bytes.length;
    // In this isolated loopback case keep STUN checks alive during a
    // data outage. Also try dropping just one viewer DTLS application
    // record while allowing subsequent traffic in both directions.
    const stun = bytes.length >= 20 && bytes.readUInt32BE(4) === 0x2112a442;
    if (dropNext && side === 1 && !stun && bytes.length > 120) {
      dropNext = false;
      a.dropped++;
      return;
    }
    if ((!stages || !stun) && rand() * 100 < loss) {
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
  return sides.map(({ seen, udpBytes, dropped, reordered }) => ({
    seen,
    udpBytes,
    dropped,
    reordered,
  }));
}

async function launch(start = product) {
  const app = await start();
  stations.push(app);
  return app;
}
async function main() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const host = await launch(),
    viewer = await launch(viewerProduct),
    h = host.commands,
    w = viewer.commands;
  const text = await h.guide({ address: "127.0.0.1", port });
  const id = await h.join({ text, name: "Replay lab" });
  await expect.poll(async () => (await h.state()).status).toBe("온라인");
  const peer = await w.join({ text, name: "Loss lab" });
  await expect.poll(async () => (await h.state()).requests.length).toBe(1);
  await h.approve(peer);
  await expect.poll(async () => (await w.state()).devices.length).toBe(2);
  const initial = await h.start({
      nativePaste: process.argv.includes("--boundaries"),
    }),
    { identity, generation } = initial;
  await patchPeer(0, host.station.page, false);
  await patchPeer(1, viewer.station.page, true);
  const events = process.argv.includes("--events");
  if (events) await observe(viewer);
  const shown = viewer.station.app.waitForEvent("window");
  console.log("open", await w.open({ id, identity }));
  const view = await shown;
  await w.take();
  async function reconnectBeforeReport() {
    if (!events) return;
    const previous = (await w.state()).connections[0].sid;
    await interrupt(view);
    // The fresh ICE transports use new source ports on the same test path.
    for (const side of sides) side.port = 0;
    await reconnect(view);
    await expect
      .poll(async () =>
        (await h.state()).connections
          .filter((c) => c.ready && c.eventLog)
          .map((c) => c.sid),
      )
      .toEqual([(await w.state()).connections[0].sid]);
    assert.notEqual((await w.state()).connections[0].sid, previous);
    console.log(
      "PASS fresh link in the same viewer before the diagnostic snapshot",
    );
  }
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
  if (stages) {
    // Put the next input in a separate 5s bucket. Block only the fixture
    // main process so its WebRTC renderer can continue to answer probes.
    await wait(5300);
    await host.station.app.evaluate(() => {
      setTimeout(
        () =>
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100),
        100,
      );
    });
    await wait(260);
    await view.keyboard.insertText("ipc");
    record += "ipc";
    await exact();
    await wait(5300);
    // Simulate a full host send buffer. Only the normal stream is held,
    // leaving the comparison stream and main process responsive.
    await host.station.page.evaluate(() => {
      const proto = RTCDataChannel.prototype;
      const saved = Object.getOwnPropertyDescriptor(proto, "bufferedAmount");
      const blocked = new Set();
      Object.defineProperty(proto, "bufferedAmount", {
        configurable: true,
        get() {
          if (this.label !== "passport-v1") return saved.get.call(this);
          blocked.add(this);
          return 512 * 1024;
        },
      });
      setTimeout(() => {
        Object.defineProperty(proto, "bufferedAmount", saved);
        for (const dc of blocked)
          dc.dispatchEvent(new Event("bufferedamountlow"));
      }, 1400);
    });
    await view.keyboard.insertText("queue");
    record += "queue";
    await exact();
    await wait(6800);
    const before = sides[1].dropped;
    dropNext = true;
    await view.keyboard.insertText("gap");
    await wait(40);
    await view.keyboard.insertText("end");
    record += "gapend";
    await exact();
    assert.equal(sides[1].dropped, before + 1);
    await wait(850);
    await reconnectBeforeReport();
    await checkDiagnostics(host, viewer, view, false);
    await exact();
    return;
  }
  if (process.argv.includes("--typing")) {
    for (const [loss, rtt] of [
      [0, 80],
      [2, 80],
    ]) {
      condition(loss, rtt);
      console.log("Simulated network", { loss, rtt });
      await measure(view, Buffer.byteLength(record), 20, 90);
      record += "a".repeat(90);
      await exact();
    }
    condition(0);
    await wait(800);
    await exact();
    if (process.argv.includes("--diagnostics")) {
      await reconnectBeforeReport();
      await checkDiagnostics(
        host,
        viewer,
        view,
        process.argv.includes("--old-guide"),
      );
      await exact();
    }
    console.log(
      "PASS delayed typing with packet loss, exact input, no replay",
      counts(),
    );
    return;
  }
  const totalBytes = () => sides[0].udpBytes + sides[1].udpBytes;
  const initialBytes = totalBytes();
  for (const [loss, rtt] of [
    [0, 0],
    [3, 100],
    [5, 200],
    ...Array.from({ length: 5 }, () => [10, 320]),
  ]) {
    condition(loss, rtt);
    const before = totalBytes();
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
        udpBytes: totalBytes() - before,
        bytes: Buffer.byteLength(record),
      }),
    );
  }
  condition(0);
  await wait(900);
  await exact();
  console.log(
    "UDP payload bytes including retransmissions",
    totalBytes() - initialBytes,
  );
  assert(sides.every((s) => s.dropped > 0 && s.reordered > 0));
  if (process.argv.includes("--boundaries")) {
    const paste = (text) =>
      view
        .locator(".xterm-helper-textarea")
        .first()
        .evaluate((el, value) => {
          const clipboardData = new DataTransfer();
          clipboardData.setData("text/plain", value);
          el.dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData,
              bubbles: true,
              cancelable: true,
            }),
          );
        }, text);
    // Test both the asynchronous compressed path and the fragmented fallback.
    // Submit without waiting for the paste to echo or for the host's reply.
    const entropy = Array.from({ length: 800 }, (_, n) =>
      createHash("sha256").update(String(n)).digest("base64"),
    ).join("\r\n");
    for (const value of [
      "한글 🧭\te\u0301\r\n".repeat(1200) + "끝",
      entropy,
      "a".repeat(4 * 1024 * 1024 - 3) + "끝",
    ]) {
      await paste(value);
      await view.keyboard.press("Enter");
      record += "\x1b[200~" + value.replace(/\r?\n/g, "\r") + "\x1b[201~\r";
      await exact();
      console.log("PASS paste and immediate Enter", Buffer.byteLength(value));
    }
    await paste("b".repeat(4 * 1024 * 1024 + 1));
    await expect(view.locator(".remote-alert")).toContainText("4 MiB");
    await view.getByRole("button", { name: "닫기", exact: true }).click();
    await view.locator(".xterm-helper-textarea").first().focus();
    await view.keyboard.insertText("유지");
    record += "유지";
    await exact();
    console.log("PASS oversized paste blocked, next input intact");
    await h.remove(peer);
    await expect.poll(() => view.isClosed()).toBe(true);
    await expect.poll(async () => (await h.state()).connections.length).toBe(0);
    assert(await w.denied(id));
    await exact();
    console.log(
      "PASS live revocation and reconnect denied, original PTY intact",
    );
  } else await w.closeWithButton();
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
