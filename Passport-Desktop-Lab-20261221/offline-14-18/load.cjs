"use strict";
// A TCP connection per virtual tab, fresh TLS and RFB per open. No user data.
const { fork } = require("node:child_process");
const { once } = require("node:events");
const { generateKeyPairSync } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const {
  assert,
  wait,
  ip,
  hex,
  cat,
  read,
  match,
  listen,
  connect,
  rfbHello,
  clientHello,
  update,
  refresh,
  encodings,
  rfbServer,
  rfbClient,
  identity,
  secureServer,
  secureClient,
} = require("./wire.cjs");
const width = 256,
  height = 144,
  frameRequest = refresh(width, height),
  encode = encodings(0);
const mb = (b) => +(b / 1048576).toFixed(2);
const summary = (a) => {
  let v = a.slice().sort((a, b) => a - b);
  return {
    n: a.length,
    p50: +v[Math.floor(0.5 * v.length)].toFixed(2),
    p95: +v[Math.ceil(0.95 * v.length) - 1].toFixed(2),
    max: +v.at(-1).toFixed(2),
  };
};
function assertFrame(b, t) {
  assert.equal(b.readUInt16BE(2), 1);
  assert.equal(b.readUInt16BE(8), width);
  assert.equal(b.readUInt16BE(10), height);
  assert.equal(b[16], t & 255);
  assert.equal(b.at(-4), t & 255);
}
async function worker({
  port,
  cert,
  pin,
  rounds,
  duration,
  index,
  confirmClose,
}) {
  const costs = [],
    rss = [];
  let s,
    frames = 0,
    visible = false,
    hold = false,
    shutdown = false;
  process.on("disconnect", () => {
    shutdown = true;
    s?.destroy();
  });
  process.on("message", (m) => {
    if (m === "go") hold = false;
  });
  async function open() {
    const t = performance.now();
    s = await connect(port);
    try {
      await clientHello(s, "vnc");
      s = await secureClient(s, { cert, pin });
      assert.deepEqual(await rfbClient(s), [width, height]);
      s.write(cat(encode, frameRequest));
      assertFrame(await read(s, 16 + width * height * 4), 0);
      frames++;
      visible = true;
      costs.push(performance.now() - t);
    } catch (e) {
      s.destroy();
      throw e;
    }
  }
  async function release() {
    visible = false;
    if (!s || s.destroyed) return;
    if (!confirmClose) {
      s.destroy();
      return;
    }
    const closed = once(s, "close");
    s.end();
    await closed;
  }
  try {
    for (let i = 0; i < rounds; i++) {
      if (shutdown) throw Error("parent");
      await open();
      await release();
      if (i % 10 === 0) rss.push(mb(process.memoryUsage.rss()));
    }
    await open();
    hold = true;
    process.send({ kind: "ready", index });
    while (hold && !shutdown) await wait(10);
    const start = performance.now();
    let tick = 0,
      next = 0;
    while (visible && !shutdown && performance.now() - start < duration) {
      s.write(frameRequest);
      assertFrame(await read(s, 16 + width * height * 4), ++tick);
      frames++;
      const elapsed = performance.now() - start;
      if (elapsed >= next) {
        process.send({
          kind: "sample",
          rss: process.memoryUsage.rss(),
          heap: process.memoryUsage().heapUsed,
          index,
          tick,
        });
        next += 5000;
      }
      await wait(
        Math.max(1, Math.min(100, start + tick * 100 - performance.now())),
      );
    }
    await release();
    process.send({ kind: "done", index, frames, tick, rounds, costs, rss });
  } finally {
    s?.destroy();
  }
}
async function otherTabs() {
  const { Server, Client } = require(
    path.resolve(__dirname, "../../passport/node_modules/ssh2"),
  );
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const hostKey = pair.privateKey.export({ format: "pem", type: "pkcs1" });
  // The sole allowed identity is synthetic and scoped to this loopback server.
  const token = require("node:crypto").randomUUID();
  const server = new Server({ hostKeys: [hostKey] }, (peer) => {
    peer
      .on("error", () => {})
      .on("authentication", (ctx) => {
        if (
          ctx.method === "password" &&
          ctx.username === "fixture" &&
          ctx.password === token
        )
          ctx.accept();
        else ctx.reject();
      })
      .on("ready", () =>
        peer.on("session", (ok) => {
          const sess = ok();
          sess.on("shell", (ok) => {
            const ch = ok();
            ch.on("data", (b) => ch.write(b));
          });
          sess.on("sftp", (ok) => {
            const ch = ok();
            ch.on("STAT", (id, p) => {
              assert.equal(p, "/fixture");
              ch.attrs(id, {
                mode: 0o100644,
                size: 8142,
                uid: 1,
                gid: 1,
                atime: 1,
                mtime: 2,
              });
            });
          });
        }),
      );
  });
  const cli = new Client();
  const stop = () => {
    cli.end();
    server.close();
  };
  try {
    await new Promise((ok, bad) => server.once("error", bad).listen(0, ip, ok));
    cli.connect({
      host: ip,
      port: server.address().port,
      username: "fixture",
      password: token,
      readyTimeout: 10000,
      hostVerifier: (key) =>
        Buffer.compare(
          key,
          require(path.resolve(__dirname, "../../passport/node_modules/ssh2"))
            .utils.parseKey(hostKey)
            .getPublicSSH(),
        ) === 0,
    });
    await once(cli, "ready");
    const invoke = (f) =>
      new Promise((ok, bad) => f((e, v) => (e ? bad(e) : ok(v))));
    const shell = await invoke((cb) => cli.shell(false, cb));
    const file = await invoke((cb) => cli.sftp(cb));
    let n = 0;
    async function probe() {
      const value = Buffer.from("local-" + ++n),
        start = performance.now();
      const echoed = once(shell, "data").then(([b]) => {
        assert.deepEqual(b, value);
        return performance.now() - start;
      });
      shell.write(value);
      const stat = invoke((cb) => file.stat("/fixture", cb)).then((x) => {
        assert.equal(x.size, 8142);
        return performance.now() - start;
      });
      return Promise.all([echoed, stat]);
    }
    return { stop, probe };
  } catch (e) {
    stop();
    throw e;
  }
}
async function main() {
  const id = identity(),
    duration = Number(process.argv[2] || 180) * 1000;
  const group = Number(process.argv[3] || 1);
  assert([1, 4].includes(group));
  assert(Number.isFinite(duration) && duration >= 1000 && duration <= 3600000);
  const kids = [],
    rows = [],
    exits = [],
    events = [],
    stats = { tls: 0, frames: 0, peakSockets: 0 };
  const host = await listen(async (raw) => {
    stats.peakSockets = Math.max(stats.peakSockets, host.all.size);
    await rfbHello(raw);
    const s = await secureServer(raw, id);
    try {
      stats.tls++;
      await rfbServer(s, width, height);
      await match(s, encode);
      const body = Buffer.alloc(width * height * 4),
        packet = update(0, 0, width, height, 0, body);
      for (let i = 0; ; i++) {
        await match(s, frameRequest);
        packet[16] = packet[packet.length - 4] = i & 255;
        s.write(packet);
        stats.frames++;
      }
    } finally {
      s.destroy();
    }
  });
  let tabs,
    err,
    ready = 0,
    finished = 0;
  const latest = new Map(),
    baseline = [],
    concurrent = [];
  const deadline = Date.now() + duration + 180000;
  const check = () => {
    if (err) throw err;
    if (Date.now() > deadline) throw Error("overall timeout");
  };
  const watchdog = setTimeout(() => {
    for (const c of kids) if (c.exitCode === null) c.kill();
    tabs?.stop();
  }, duration + 185000);
  const processStats = () => {
    const v = [...latest.values()];
    if (v.length === kids.length)
      events.push({
        timeSec: Math.round((Date.now() - started) / 1000),
        workerRssMiB: mb(v.reduce((n, e) => n + e.rss, 0)),
        workerHeapMiB: mb(v.reduce((n, e) => n + e.heap, 0)),
        parentRssMiB: mb(process.memoryUsage.rss()),
        active: host.all.size,
      });
  };
  let started;
  try {
    tabs = await otherTabs();
    for (let i = 0; i < 30; i++) {
      baseline.push(await tabs.probe());
      await wait(15);
    }
    for (let i = 0; i < 12; i += group) {
      const child = fork(__filename, ["--worker"], {
        windowsHide: true,
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      });
      kids.push(child);
      exits.push(
        new Promise((ok) =>
          child.on("exit", (code, signal) => {
            if (code !== 0 || signal)
              err ??= Error("worker " + i + " exited " + (signal || code));
            ok({ code, signal });
          }),
        ),
      );
      child.on("error", (e) => {
        err = e;
      });
      child.on("message", (m) => {
        if (m.index < i || m.index >= i + group) return;
        if (m.kind === "ready") ready++;
        if (m.kind === "done") {
          rows.push(m);
          finished++;
        }
        if (m.kind === "sample") latest.set(i, m);
      });
      child.send(
        Array.from({ length: group }, (_, n) => ({
          port: host.port,
          cert: id.cert,
          pin: id.pin,
          rounds: i + n < 4 ? 84 : 83,
          duration,
          index: i + n,
          confirmClose: group > 1,
        })),
      );
    }
    while (ready < 12) {
      check();
      concurrent.push(await tabs.probe());
      await wait(50);
    }
    console.log("1000 openings and 12 concurrent RFB/TLS clients ready");
    assert.equal(host.all.size, 12);
    started = Date.now();
    for (const k of kids) k.send("go");
    let next = 1000;
    while (finished < 12) {
      check();
      concurrent.push(await tabs.probe());
      if (Date.now() - started >= next) {
        processStats();
        next += 5000;
      }
      await wait(100);
    }
    const codes = await Promise.all(exits);
    check();
    for (let i = 0; i < 100 && host.all.size; i++) await wait(10);
    assert.equal(host.all.size, 0);
    assert.equal(stats.tls, 1012);
    assert.equal(
      rows.reduce((n, r) => n + r.frames, 0),
      stats.frames,
    );
    assert.deepEqual(host.errors, []);
    const tabsStats = (v) => ({
      ssh: summary(v.map((p) => p[0])),
      sftp: summary(v.map((p) => p[1])),
    });
    const out = {
      ...stats,
      group,
      rounds: rows.reduce((n, r) => n + r.rounds, 0),
      concurrent: ready,
      seconds: duration / 1000,
      intervalMs: 100,
      width,
      height,
      firstFrameMs: summary(rows.flatMap((r) => r.costs)),
      baselineMs: tabsStats(baseline),
      loadedMs: tabsStats(concurrent),
      memory: events,
      payloadMiB: mb(stats.frames * width * height * 4),
      normalExits: codes.filter((e) => e.code === 0).length,
      remaining: host.all.size,
    };
    assert.equal(out.rounds, 1000);
    writeFileSync(
      path.join(
        __dirname,
        "load-" + duration / 1000 + (group === 1 ? "" : "-group") + ".json",
      ),
      JSON.stringify(out, null, 2) + "\n",
    );
    console.log({ ...out, memory: [events[0], events.at(-1)] });
  } finally {
    clearTimeout(watchdog);
    tabs?.stop();
    for (const c of kids)
      if (c.exitCode === null && c.signalCode === null) c.kill();
    await Promise.allSettled(exits);
    await host.close();
  }
}
if (process.argv[2] === "--worker")
  process.once("message", (jobs) =>
    Promise.all(jobs.map(worker))
      .then(() => {
        if (process.connected) process.disconnect();
      })
      .catch((e) => {
        console.error(e);
        process.exit(1);
      }),
  );
else
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
