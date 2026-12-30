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
import { observe, interrupt, reconnect, largeFile } from "./transfer-check.mjs";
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
const createPath = () =>
  [0, 1].map(() => ({
    socket: createSocket("udp4"),
    port: 0,
    seen: 0,
    udpBytes: 0,
    dropped: 0,
    reordered: 0,
    last: 0,
  }));
const sides = createPath(),
  alternate = [],
  timers = new Set();
const stages = process.argv.includes("--stages");
const extendedFiles = process.argv.includes("--recovery-files-10");
const files = extendedFiles || process.argv.includes("--recovery-files");
const controls = process.argv.includes("--recovery-controls");
const recovery = process.argv.includes("--recovery") || files || controls;
let blockedSide;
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
async function openPath(side, pair, address) {
  const a = pair[side],
    b = pair[1 - side];
  a.socket.bind(0, address);
  await once(a.socket, "listening");
  a.bound = true;
  a.socket.on("message", (bytes, from) => {
    if (
      a.disabled ||
      from.address !== ip ||
      from.port === a.socket.address().port ||
      from.port === b.socket.address().port
    )
      return;
    // Learn each ephemeral source from its first STUN binding request.
    if (
      !a.port ||
      (recovery &&
        a.port !== from.port &&
        bytes.length >= 20 &&
        bytes.readUInt16BE(0) === 1 &&
        bytes.readUInt32BE(4) === 0x2112a442)
    ) {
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
    if (
      (blockedSide === undefined || blockedSide === side) &&
      (!stages || !stun) &&
      rand() * 100 < loss
    ) {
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
}
async function patchPeer(side, page, init) {
  await openPath(side, sides, ip);
  function local(target) {
    const p = RTCPeerConnection.prototype,
      orig = p.setRemoteDescription;
    const stamp = (text) => {
      (window.labEvents ??= []).push([Date.now(), text]);
    };
    for (const name of target.trace
      ? ["restartIce", "setLocalDescription", "close"]
      : []) {
      const run = p[name];
      p[name] = function (...args) {
        stamp(name + " " + this.signalingState);
        return run.apply(this, args);
      };
    }
    p.setRemoteDescription = function (d) {
      if (!d?.sdp) return orig.call(this, d);
      const { port, ip } = window.labPath ?? target;
      if (target.recovery && window.testConnection !== this) {
        window.testConnection = this;
        window.testTransitions = [];
        this.addEventListener("connectionstatechange", () =>
          window.testTransitions.push(this.connectionState),
        );
        if (target.trace)
          for (const field of [
            "connectionState",
            "iceConnectionState",
            "iceGatheringState",
            "signalingState",
          ])
            this.addEventListener(field.toLowerCase() + "change", () =>
              stamp(field + " " + this[field]),
            );
      }
      if (target.recovery && this.remoteDescription)
        window.testRestarts = (window.testRestarts ?? 0) + 1;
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
  const target = {
    port: sides[side].socket.address().port,
    ip,
    recovery,
    trace: process.argv.includes("--trace-ice"),
  };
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
  if (recovery) {
    const sid = async () =>
      (await w.state()).connections.find((c) => c.ready)?.sid;
    const status = view.locator(".orbit-status");
    const transitions = () =>
      view.evaluate(() => ({
        changes: window.testTransitions,
        restarts: window.testRestarts ?? 0,
      }));
    const before = await sid();
    assert(before);
    if (process.argv.includes("--offline-stop")) {
      condition(100);
      await h.stop();
      await expect.poll(async () => (await h.state()).serverOnline).toBe(false);
      await expect(status).toContainText("입력 일시 중지", { timeout: 9000 });
      await host.station.page.evaluate(
        (sid) => window.remotePassport.request({ kind: "disconnect", sid }),
        before,
      );
      await expect(view.locator(".remote-empty")).toBeVisible({
        timeout: 20000,
      });
      condition(0);
      await h.guide({ address: ip, port });
      await expect
        .poll(
          async () => (await w.state()).devices.filter((d) => d.online).length,
          { timeout: 20000 },
        )
        .toBe(2);
      await view.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(view.locator(".remote-empty")).toContainText("접속 종료", {
        timeout: 15000,
      });
      await wait(1800);
      assert.equal((await w.state()).connections.length, 0);
      assert.equal((await h.state()).connections.length, 0);
      await view.getByRole("button", { name: "다시 연결" }).click();
      await expect(status).toContainText("직결 ·", { timeout: 20000 });
      await w.take();
      await exact();
      console.log(
        "PASS offline host stop prevents auto-resume, explicit reconnect still works",
      );
      await w.closeWithButton();
      return;
    }
    if (controls) {
      const button = (name) => view.getByRole("button", { name, exact: true });
      const tabs = view.locator("aside .workspace-select");
      await h.template();
      await button("템플릿").click();
      await view
        .locator(".workspace-template-open")
        .filter({ hasText: "Lab tab" })
        .click();
      await expect(tabs).toHaveCount(2);
      await expect(tabs.last()).toHaveAttribute("aria-current", "page", {
        timeout: 15000,
      });
      await expect(view.locator(".remote-pane.controlled")).toBeVisible();
      // Replace both endpoints. Only a new ICE generation can reach this path.
      alternate.push(...createPath());
      const address = process.platform === "win32" ? "127.0.0.2" : ip;
      for (const [index, page] of [host.station.page, view].entries()) {
        await openPath(index, alternate, address);
        await page.evaluate(
          (path) => {
            window.labPath = path;
          },
          { ip: address, port: alternate[index].socket.address().port },
        );
      }
      for (const s of sides) s.disabled = true;
      await viewer.station.app.evaluate(({ powerMonitor }) => {
        powerMonitor.emit("suspend");
      });
      await expect(status).toContainText("입력 일시 중지", { timeout: 9000 });
      await viewer.station.app.evaluate(({ powerMonitor }) => {
        powerMonitor.emit("resume");
      });
      await expect(status).toContainText("직결 ·", { timeout: 18000 });
      assert.equal(await sid(), before);
      assert(alternate.every((s) => s.seen > 0));
      assert.equal(
        await view.evaluate(
          () =>
            window.testConnection.sctp.transport.iceTransport.getSelectedCandidatePair()
              ?.remote.port,
        ),
        alternate[1].socket.address().port,
      );
      await expect(tabs).toHaveCount(2);
      await expect(tabs.last()).toHaveAttribute("aria-current", "page");
      await expect(view.locator(".remote-pane.controlled")).toBeVisible();
      await tabs.first().click();
      await expect(view.locator(".remote-pane.controlled")).toBeVisible();
      await view.locator(".xterm-helper-textarea").first().focus();
      await view.keyboard.insertText("after-move");
      record += "after-move";
      await exact(9000);
      console.log(
        "PASS changed ICE endpoint, simulated sleep and resume, two tabs and control",
      );
      condition(100);
      await expect(status).toContainText("입력 일시 중지", { timeout: 9000 });
      await host.station.page.evaluate(
        (sid) => window.remotePassport.request({ kind: "disconnect", sid }),
        before,
      );
      await expect(view.locator(".remote-empty")).toContainText("접속 종료");
      condition(0);
      await view.evaluate(() => window.dispatchEvent(new Event("online")));
      await wait(2200);
      assert.equal((await w.state()).connections.length, 0);
      console.log("PASS host disconnect during loss prevents retry");
      await button("다시 연결").click();
      await expect(status).toContainText("직결 ·", { timeout: 20000 });
      condition(100);
      await expect(status).toContainText("입력 일시 중지", { timeout: 9000 });
      await h.remove(peer);
      condition(0);
      await expect.poll(() => view.isClosed()).toBe(true);
      assert(await w.denied(id));
      await exact();
      console.log("PASS revoke during loss prevents retry");
      return;
    }
    if (files) {
      condition(0, 22);
      await largeFile(
        (op) => h[op](),
        viewer,
        view,
        async (name) => {
          const count = sides.reduce((n, s) => n + s.dropped, 0);
          condition(100);
          const started = Date.now();
          if (extendedFiles)
            await expect(status).toContainText("입력 일시 중지", {
              timeout: 9000,
            });
          const duration = extendedFiles ? 10000 : 5500;
          await wait(Math.max(0, duration - (Date.now() - started)));
          const restored = Date.now();
          const lag = extendedFiles && process.argv.includes("--restore-lag");
          condition(0, lag ? 180 : 0);
          if (lag) {
            const timer = setTimeout(() => {
              timers.delete(timer);
              condition(0);
            }, 2000);
            timers.add(timer);
          }
          assert(sides.reduce((n, s) => n + s.dropped, 0) > count);
          await expect(view.locator(".orbit-status.connected")).toHaveCount(1, {
            timeout: extendedFiles ? 35000 : 12000,
          });
          assert.equal(await sid(), before, name);
          console.log("Same session", name, Date.now() - restored, "ms");
        },
      );
      assert.equal(await sid(), before);
      await exact();
      await w.closeWithButton();
      return;
    }
    const cases = process.argv.includes("--quick-recovery")
      ? [[10], [20]]
      : [[1], [3], [5], [5, 0], [5, 1], [10], [20]];
    for (const [seconds, direction] of cases) {
      const start = Date.now(),
        count = sides.reduce((n, s) => n + s.dropped, 0);
      blockedSide = direction;
      condition(100);
      if (seconds >= 10) {
        await expect(status).toContainText("입력 일시 중지", { timeout: 9000 });
        await view.locator(".xterm-helper-textarea").first().focus();
        await view.keyboard.insertText("do-not-replay");
      }
      await wait(Math.max(0, start + seconds * 1000 - Date.now()));
      condition(0);
      blockedSide = undefined;
      const restored = Date.now();
      assert(sides.reduce((n, s) => n + s.dropped, 0) > count);
      await expect(status).toContainText("직결 ·", { timeout: 42000 });
      const after = await sid();
      if (process.argv.includes("--trace-ice"))
        for (const page of [view, host.station.page])
          console.log(
            "path",
            (await page.evaluate(() => window.labEvents))
              .filter(([t]) => t >= start - 3000)
              .map(([t, v]) => [t - start, v]),
          );
      console.log("RECOVERY", {
        seconds,
        direction,
        same: before === after,
        ms: Date.now() - restored,
        ...(await transitions()),
      });
      if (seconds < 20) {
        assert.equal(after, before);
        await expect(view.locator(".remote-pane.controlled")).toHaveCount(1);
      } else {
        assert(after && after !== before);
        await w.take();
      }
      await exact();
      const marker = "ok" + seconds + (direction ?? "both");
      await view.locator(".xterm-helper-textarea").first().focus();
      await view.keyboard.insertText(marker);
      record += marker;
      await exact(9000);
      // The PTY hash alone is a one-way check. Require the corresponding
      // terminal update on the viewer before injecting the next outage.
      await expect(
        view.locator(".remote-screen .xterm-rows").first(),
      ).toContainText("bytes=" + Buffer.byteLength(record), { timeout: 12000 });
      await expect(status).toContainText("직결 ·", { timeout: 12000 });
      console.log(
        "PASS same PTY, exact input with no replay after outage",
        seconds,
        direction,
      );
      await wait(2500);
    }
    assert((await transitions()).restarts > 0, "missing ICE restart");
    await w.closeWithButton();
    return;
  }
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
} catch (error) {
  console.error("Network scenario failed", error);
  throw error;
} finally {
  console.log("Measured", counts());
  for (const t of timers) clearTimeout(t);
  for (const s of [...sides, ...alternate]) if (s.bound) s.socket.close();
  const errors = [];
  for (const station of stations.reverse()) {
    try {
      await station.close();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, "Test cleanup failed");
}
