"use strict";
// Timed holds at the application boundary. No OS adapter or packet filter changes.
const {
  assert,
  wait,
  read,
  match,
  connect,
  listen,
  clientHello,
  rfbHello,
  refresh,
  update,
  encodings,
  rfbServer,
  rfbClient,
  identity,
  secureServer,
  secureClient,
  hex,
} = require("./wire.cjs");
const { performance } = require("node:perf_hooks");
const fs = require("node:fs"),
  path = require("node:path");
const request = refresh(64, 32),
  encoding = encodings(0);
const pixel = (n) => update(0, 0, 64, 32, 0, Buffer.alloc(8192, n));
const key = hex("04010000000000610400000000000061");
async function run(id, side) {
  const results = [];
  for (const seconds of [1, 3, 5, 10, 20]) {
    let links = 0,
      keys = 0,
      s,
      active = false,
      discarded = 0,
      backlog = 0;
    const h = await listen(async (raw) => {
      const session = ++links;
      await rfbHello(raw);
      const conn = await secureServer(raw, id);
      try {
        await rfbServer(conn, 64, 32);
        await match(conn, encoding);
        await match(conn, request);
        conn.write(pixel(1));
        if (session === 1) {
          await match(conn, request);
          if (side === "screen") {
            conn.write(pixel(2).subarray(0, 1000));
            await wait(seconds * 1000);
            if (conn.destroyed) return;
            conn.write(pixel(2).subarray(1000));
          } else conn.write(pixel(2));
        }
        await match(conn, key);
        keys++;
        conn.write(pixel(3));
        await wait(30);
      } finally {
        conn.destroy();
      }
    });
    async function open() {
      const raw = await connect(h.port);
      s = raw;
      await clientHello(s, "vnc");
      s = await secureClient(raw, id);
      await rfbClient(s);
      s.write(encoding);
      s.write(request);
      await match(s, pixel(1));
      active = true;
    }
    function type() {
      if (!active) {
        discarded++;
        return false;
      }
      s.write(key);
      return true;
    }
    let timer;
    try {
      await open();
      const old = s;
      // Represent an already detected outage. The test policy expires a
      // stalled frame at 12s and only the test runner can reopen the fixture.
      active = false;
      const start = performance.now();
      timer = setTimeout(() => old.destroy(), 12000);
      const response = match(old, pixel(2)).then(
        () => true,
        () => false,
      );
      if (side === "screen") old.write(request);
      assert(!type());
      await wait(seconds * 1000);
      if (side === "request" && !old.destroyed) old.write(request);
      const same = await response;
      clearTimeout(timer);
      if (!same) {
        old.destroy();
        await open();
      } else active = true;
      assert.equal(same, seconds <= 10);
      assert.equal(keys, 0);
      assert(type());
      await match(s, pixel(3));
      assert.equal(keys, 1);
      backlog = s.readableLength;
      results.push({
        side,
        seconds,
        same,
        links,
        discarded,
        keys,
        elapsedMs: Math.round(performance.now() - start),
        backlog,
      });
    } finally {
      clearTimeout(timer);
      s?.destroy();
      await h.close();
    }
    assert.deepEqual(h.errors, []);
    assert.equal(links, seconds <= 10 ? 1 : 2);
  }
  return results;
}
const id = identity();
Promise.all([run(id, "screen"), run(id, "request")])
  .then((groups) => {
    const rows = groups.flat();
    fs.writeFileSync(
      path.join(__dirname, "outage.json"),
      JSON.stringify(rows, null, 2) + "\n",
    );
    console.table(rows);
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
