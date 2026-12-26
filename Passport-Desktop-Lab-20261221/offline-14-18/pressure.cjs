"use strict";
// Delay completed application chunks to reproduce ordered-delivery stalls.
// Never drop bytes from a real TCP stream, filter host traffic or change an adapter.
const {
  wait,
  assert,
  read,
  match,
  listen,
  connect,
  rfbHello,
  clientHello,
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
const path = require("node:path"),
  fs = require("node:fs");
const { performance } = require("node:perf_hooks");
const key = hex("04010000000000610400000000000061");
const W = 3840,
  H = 2160,
  MSS = 1460,
  rtt = 95,
  bps = 24 * 1024 * 1024;
const round = (n) => +n.toFixed(2);
function timeline(size, prob, seed) {
  let last = 0,
    lost = 0,
    backlog = 0,
    segments = 0;
  const plan = [];
  for (let p = 0; p < size; p += 65536) {
    const end = Math.min(p + 65536, size);
    for (let j = p; j < end; j += MSS) {
      const drop =
        (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 <
        prob;
      lost += Number(drop);
      segments++;
      const t = (Math.min(j + MSS, end) / bps) * 1000;
      last = Math.max(last, t + (drop ? rtt : 0));
      backlog = Math.max(backlog, last - t);
    }
    plan.push({ end, due: last });
  }
  return { plan, segments, lost, maxOrderedHoldMs: round(backlog) };
}
async function one(id, rows, prob, seed) {
  const query = refresh(W, rows),
    body = Buffer.alloc(4 * W * rows, 8);
  const image = update(0, 0, W, rows, 0, body),
    ack = update(0, 0, 1, 1, 0, hex("12345600"));
  const { plan, ...summary } = timeline(image.length, prob, seed);
  let t,
    arrived,
    pressed,
    delivered = 0,
    first;
  const h = await listen(async (raw) => {
    await rfbHello(raw);
    const s = await secureServer(raw, id);
    try {
      await rfbServer(s, W, H);
      await match(s, encodings(0));
      await match(s, query);
      const sender = async () => {
        const start = performance.now();
        let offset = 0;
        for (const { end, due } of plan) {
          const delay = start + due - performance.now();
          if (delay > 0) await wait(Math.ceil(delay));
          s.write(image.subarray(offset, end));
          offset = end;
        }
      };
      const actions = async () => {
        await match(s, key);
        await wait(rtt / 2);
        arrived = performance.now();
        delivered++;
        await match(s, refresh(1, 1));
      };
      await Promise.all([sender(), actions()]);
      await wait(rtt / 2);
      s.write(ack);
      await wait(30);
    } finally {
      s.destroy();
    }
  });
  try {
    t = await connect(h.port);
    await clientHello(t, "vnc");
    t = await secureClient(t, id);
    await rfbClient(t);
    t.write(encodings(0));
    t.write(query);
    await match(t, image.subarray(0, 16));
    first = performance.now();
    // An input reaches the sender on the independent upstream direction.
    // RFB still has to complete its earlier rectangle before updating the pixel.
    pressed = performance.now();
    t.write(key);
    t.write(refresh(1, 1));
    await match(t, body);
    const previous = performance.now();
    await match(t, ack);
    const painted = performance.now();
    assert.equal(delivered, 1);
    return {
      rows,
      probability: prob,
      bytes: image.length,
      ...summary,
      orderedWaitMs: round(previous - first),
      inputToHostMs: round(arrived - pressed),
      inputToPixelMs: round(painted - pressed),
    };
  } finally {
    t?.destroy();
    await h.close();
    assert.deepEqual(h.errors, []);
  }
}
async function run() {
  const id = identity(),
    rows = [];
  for (const p of [0, 0.002])
    for (const height of [2160, 256, 64])
      rows.push(await one(id, height, p, 803));
  assert(rows[3].lost > 0);
  // Same pause model with a fixed total 4K area. Smaller queries require more requests.
  const out = {
    rows,
    baseRttMs: rtt,
    bytesPerSec: bps,
    nominalSegmentBytes: MSS,
    queryCountForFullArea: rows.slice(0, 3).map((v) => Math.ceil(H / v.rows)),
  };
  fs.writeFileSync(
    path.join(__dirname, "pressure.json"),
    JSON.stringify(out, null, 2) + "\n",
  );
  console.table(rows);
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
