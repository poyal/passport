"use strict";
// Use the load worker unchanged. A worker is killed only after it has
// acknowledged all 4 loopback displays. No subprocess outside this file's children.
const {
  assert,
  wait,
  match,
  listen,
  rfbHello,
  rfbServer,
  secureServer,
  identity,
  update,
  refresh,
  encodings,
} = require("./wire.cjs");
const { fork } = require("node:child_process");
const path = require("node:path"),
  fs = require("node:fs");
async function run() {
  const id = identity(),
    children = [],
    faults = [],
    samples = [];
  const host = await listen(async (raw) => {
    await rfbHello(raw);
    const s = await secureServer(raw, id);
    try {
      await rfbServer(s, 256, 144);
      await match(s, encodings(0));
      const packet = update(0, 0, 256, 144, 0, Buffer.alloc(256 * 144 * 4));
      for (let n = 0; ; n++) {
        await match(s, refresh(256, 144));
        packet[16] = packet[packet.length - 4] = n & 255;
        s.write(packet);
      }
    } finally {
      s.destroy();
    }
  });
  const stages = [];
  async function until(count, ready, tag) {
    const stop = Date.now() + 9000;
    while (host.all.size !== count || !ready()) {
      if (Date.now() > stop || faults.length)
        throw Error(tag + " " + faults.join(","));
      await wait(12);
    }
    stages.push({ tag, count });
  }
  function start(first) {
    const p = fork(path.join(__dirname, "load.cjs"), ["--worker"], {
      windowsHide: true,
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    const w = { p, first, open: new Set(), done: new Map(), closed: false };
    children.push(w);
    p.on("error", (e) => faults.push(e.code));
    p.on("message", (m) => {
      assert(m.index >= first && m.index < first + 4);
      if (m.kind === "ready") w.open.add(m.index);
      if (m.kind === "done") w.done.set(m.index, m);
      if (m.kind === "sample") samples.push(m.index);
    });
    w.exit = new Promise((ok) =>
      p.on("exit", (code, signal) => {
        w.closed = true;
        ok({ code, signal });
      }),
    );
    p.send(
      Array.from({ length: 4 }, (_, n) => ({
        port: host.port,
        cert: id.cert,
        pin: id.pin,
        rounds: 0,
        duration: 5000,
        index: first + n,
        confirmClose: true,
      })),
    );
    return w;
  }
  try {
    const a = start(0),
      b = start(4),
      c = start(8);
    await until(12, () => children.every((w) => w.open.size === 4), "ready");
    for (const w of children) w.p.send("go");
    await until(12, () => new Set(samples).size === 12, "live");
    const survivorSockets = new Set(host.all);
    b.p.kill();
    const failed = await b.exit;
    assert(failed.code !== 0 || failed.signal);
    await until(8, () => true, "after-worker-exit");
    const same = [...host.all];
    assert(same.every((s) => survivorSockets.has(s)));
    const fresh = start(4);
    await until(12, () => fresh.open.size === 4, "new-worker-ready");
    assert(same.every((s) => host.all.has(s)));
    fresh.p.send("go");
    const ok = [a, c, fresh];
    await Promise.all(
      ok.map(async (w) => {
        assert.deepEqual(await w.exit, { code: 0, signal: null });
        assert.equal(w.done.size, 4);
        for (const msg of w.done.values()) assert(msg.tick >= 20);
      }),
    );
    await until(0, () => true, "closed");
    const out = {
      stages,
      affected: 4,
      survivors: same.length,
      reopened: fresh.done.size,
      workersExited: children.filter((w) => w.closed).length,
      delivered: ok.map((w) => [...w.done.values()].map((m) => m.tick)),
      remaining: host.all.size,
    };
    assert.equal(faults.length, 0);
    fs.writeFileSync(
      path.join(__dirname, "isolation.json"),
      JSON.stringify(out, null, 2) + "\n",
    );
    console.log(out);
  } finally {
    for (const w of children) if (!w.closed) w.p.kill();
    await Promise.allSettled(children.map((w) => w.exit));
    await host.close();
    if (host.errors.length) throw Error(host.errors.join(","));
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
