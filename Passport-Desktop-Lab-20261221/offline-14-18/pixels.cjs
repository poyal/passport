"use strict";
// RFB 3.8: Raw, CopyRect and negotiated ExtendedDesktopSize, synthetic pixels only.
const {
  assert,
  wait,
  hex,
  cat,
  be16,
  be32,
  read,
  match,
  listen,
  connect,
  rfbHello,
  clientHello,
  update,
  rect,
  resize,
  layout,
  refresh,
  encodings,
  rfbServer,
  rfbClient,
  identity,
  secureServer,
  secureClient,
} = require("./wire.cjs");
const zlib = require("node:zlib");
// One negotiated ZRLE rectangle in the entire session. 64x64 tiles,
// subencoding 0, 3-byte compact pixels, the stream remains open at flush.
function tiles(w, h, buffer, encoded) {
  const size = w * h * 3 + Math.ceil(w / 64) * Math.ceil(h / 64);
  const raw = encoded
    ? zlib.inflateSync(encoded, {
        finishFlush: zlib.constants.Z_SYNC_FLUSH,
        maxOutputLength: size,
      })
    : Buffer.allocUnsafe(size);
  assert.equal(raw.length, size);
  let p = 0;
  for (let y = 0; y < h; y += 64)
    for (let x = 0; x < w; x += 64) {
      if (encoded) assert.equal(raw[p++], 0);
      else raw[p++] = 0;
      const hi = Math.min(y + 64, h),
        end = Math.min(x + 64, w);
      for (let row = y; row < hi; row++) {
        let o = 4 * (row * w + x);
        if (encoded)
          for (let col = x; col < end; col++) {
            buffer[o++] = raw[p++];
            buffer[o++] = raw[p++];
            buffer[o++] = raw[p++];
            buffer[o++] = 0;
          }
        else
          for (let col = x; col < end; col++) {
            raw[p++] = buffer[o++];
            raw[p++] = buffer[o++];
            raw[p++] = buffer[o++];
            o++;
          }
      }
    }
  assert.equal(p, size);
  if (!encoded)
    return zlib.deflateSync(raw, {
      level: 1,
      finishFlush: zlib.constants.Z_SYNC_FLUSH,
    });
}
const path = require("node:path"),
  fs = require("node:fs");
const { performance } = require("node:perf_hooks");
const input = hex("04010000000000610400000000000061");
const codecs = encodings(-308, 1, 0);
const sizes = { UHD: [3840, 2160], FHD: [1920, 1080], HD: [1280, 720] };
const base = (w, h, n) => {
  const pixels = Buffer.alloc(w * h * 4);
  const d = new Uint32Array(pixels.buffer, pixels.byteOffset, w * h);
  for (let y = 0; y < h; y++) {
    const p = y + n,
      ink = p % 18 < 12;
    for (let x = 0; x < w; x++)
      d[y * w + x] =
        ink && x % 12 < 9 && (((x / 12) | 0) + ((p / 18) | 0)) % 7 !== 0
          ? 0x18364b
          : 0xf1f3f7;
  }
  return pixels;
};
function motion(w, h, n) {
  const out = Buffer.allocUnsafe(w * h * 4),
    d = new Uint32Array(out.buffer, out.byteOffset, w * h);
  for (let y = 0; y < h; y++) {
    let c = (n + 1) * 0x131001 + y * 0x18345;
    for (let x = 0; x < w; x++) d[y * w + x] = (c += 0x014003) & 0xffffff;
  }
  return out;
}
function chunksPeak(rows, span) {
  let i = 0,
    total = 0,
    peak = 0;
  for (const [t, n] of rows) {
    total += n;
    while (rows[i][0] <= t - span) total -= rows[i++][1];
    peak = Math.max(total, peak);
  }
  return peak;
}
const round = (n) => +n.toFixed(2);
const idle = 650,
  transactions = [],
  events = [];
// Two slow updates before switching. Retry full resolution only after the scene settles.
class Policy {
  size = "UHD";
  slow = 0;
  blocked = false;
  visible = true;
  inflight = 0;
  replaced = 0;
  pending = null;
  admit(n) {
    if (!this.visible) return false;
    if (this.inflight) {
      if (this.pending !== null) this.replaced++;
      this.pending = n;
      return false;
    }
    this.inflight = 1;
    return true;
  }
  finish(ms, moving) {
    assert.equal(this.inflight, 1);
    this.inflight = 0;
    this.slow = moving && ms > 500 ? this.slow + 1 : 0;
    if (this.slow >= 2 && !this.blocked && this.size === "UHD") return "HD";
  }
  acknowledge(size, code) {
    if (code !== 0) this.blocked = true;
    else this.size = size;
    this.slow = 0;
  }
}
async function run() {
  const policy = new Policy(),
    id = identity();
  let terminal,
    job,
    txCount = 0,
    controlCount = 0,
    frames = 0,
    previous,
    buffer,
    reads = [];
  const h = await listen(async (raw) => {
    await rfbHello(raw);
    const s = await secureServer(raw, id);
    try {
      let [w, h] = sizes.UHD;
      await rfbServer(s, w, h);
      await match(s, codecs);
      await match(s, refresh(w, h));
      s.write(update(0, 0, w, h, -308, layout(w, h)));
      let zrle = false;
      for (;;) {
        const tag = (await read(s, 1))[0];
        if (tag === 2) {
          await match(s, encodings(16, 1, 0, -308).subarray(1));
          zrle = true;
          continue;
        }
        if (tag === 251) {
          const b = await read(s, 23),
            nw = b.readUInt16BE(1),
            nh = b.readUInt16BE(3);
          assert.deepEqual(b, resize(nw, nh).subarray(1));
          const deny = job === "deny";
          if (!deny) {
            w = nw;
            h = nh;
          }
          s.write(update(1, deny ? 1 : 0, w, h, -308, layout(w, h)));
          continue;
        }
        assert.equal(tag, 4);
        await match(s, input.subarray(1));
        controlCount++;
        await match(s, refresh(w, h));
        const { kind, n, limit } = job;
        const t = performance.now();
        let answer;
        if (kind === "zrle") {
          assert(zrle);
          const compressed = tiles(w, h, base(w, h, n));
          answer = update(
            0,
            0,
            w,
            h,
            16,
            cat(be32(compressed.length), compressed),
          );
        } else if (kind === "copy") {
          const strip = 64;
          answer = cat(
            hex("00000002"),
            rect(0, 0, w, h - strip, 1),
            be16(0),
            be16(strip),
            rect(0, h - strip, w, strip, 0),
            base(w, strip, n + h - strip),
          );
        } else
          answer = update(
            0,
            0,
            w,
            h,
            0,
            kind === "motion" ? motion(w, h, n) : base(w, h, n),
          );
        job.drawMs = round(performance.now() - t);
        job.bytes = answer.length;
        frames++;
        if (!limit) s.write(answer);
        else {
          // 95 ms base delay. A scheduled stall simulates TCP delivery catching up.
          await wait(95);
          const begin = performance.now();
          for (let p = 0; p < answer.length; p += 65536) {
            const due =
              begin + (1000 * p) / (24 * 1024 * 1024) + (p >= 1048576 ? 45 : 0);
            if (due > performance.now())
              await wait(Math.ceil(due - performance.now()));
            if (s.destroyed) break;
            s.write(answer.subarray(p, p + 65536));
          }
        }
      }
    } finally {
      s.destroy();
    }
  });
  try {
    terminal = await connect(h.port);
    await clientHello(terminal, "vnc");
    terminal = await secureClient(terminal, id);
    const s = terminal;
    const [w, h0] = await rfbClient(s);
    assert.deepEqual([w, h0], sizes.UHD);
    s.write(cat(codecs, refresh(w, h0)));
    await match(s, update(0, 0, w, h0, -308, layout(w, h0)));
    s.onLabRead = (n) => reads.push([performance.now(), n]);
    let size = "UHD";
    async function change(to, deny = false) {
      assert.equal(policy.inflight, 0);
      job = deny ? "deny" : "resize";
      const target = sizes[to];
      s.write(resize(...target));
      const layoutSize = deny ? sizes[size] : target;
      await match(
        s,
        update(1, deny ? 1 : 0, ...layoutSize, -308, layout(...layoutSize)),
      );
      policy.acknowledge(to, deny ? 1 : 0);
      if (!deny) size = to;
      events.push({ event: "resize", target: to, applied: size, denied: deny });
    }
    async function paint(kind, n, limit = false) {
      const [w, h] = sizes[size];
      assert(policy.admit(n));
      job = { kind, n, limit };
      reads = [];
      const cpu = process.cpuUsage(),
        t0 = performance.now();
      s.write(cat(input, refresh(w, h)));
      txCount++;
      const header = await read(s, 4),
        count = header.readUInt16BE(2);
      const first = performance.now();
      assert.equal(header[0], 0);
      assert.equal(count, kind === "copy" ? 2 : 1);
      if (!buffer || buffer.length !== w * h * 4)
        buffer = Buffer.alloc(w * h * 4);
      let decode = 0;
      for (let j = 0; j < count; j++) {
        const hdr = await read(s, 12),
          x = hdr.readUInt16BE(0),
          y = hdr.readUInt16BE(2),
          width = hdr.readUInt16BE(4),
          height = hdr.readUInt16BE(6),
          enc = hdr.readInt32BE(8);
        assert.equal(x, 0);
        assert.equal(width, w);
        assert(height && y + height <= h);
        if (enc === 16) {
          assert.equal(kind, "zrle");
          assert.equal(height, h);
          const b = await read(s, (await read(s, 4)).readUInt32BE());
          const start = performance.now();
          tiles(w, h, buffer, b);
          decode += performance.now() - start;
        } else if (enc === 1) {
          assert.equal(previous, n - 64);
          const from = await read(s, 4);
          assert.equal(from.readUInt16BE(0), 0);
          const offset = from.readUInt16BE(2),
            start = performance.now();
          assert(offset + height <= h);
          buffer.copyWithin(
            y * w * 4,
            offset * w * 4,
            (offset + height) * w * 4,
          );
          decode += performance.now() - start;
        } else {
          assert.equal(enc, 0);
          const b = await read(s, width * height * 4);
          const start = performance.now();
          b.copy(buffer, y * w * 4);
          decode += performance.now() - start;
        }
      }
      const ms = performance.now() - t0,
        cpuUsed = process.cpuUsage(cpu);
      previous = n;
      const reference = kind === "motion" ? motion(w, h, n) : base(w, h, n);
      assert(buffer.equals(reference), "pixel mismatch");
      const bytes = reads.reduce((n, c) => n + c[1], 0);
      assert.equal(bytes, job.bytes);
      const requested = policy.finish(ms, kind === "motion" && limit);
      transactions.push({
        kind,
        n,
        size,
        limited: limit,
        bytes,
        ms: round(ms),
        firstByteMs: round(first - t0),
        blitMs: round(decode),
        drawMs: job.drawMs,
        cpuCombinedMs: round((cpuUsed.user + cpuUsed.system) / 1000),
        peakBytes: [10, 100, 1000].map((v) => chunksPeak(reads, v)),
        exact: true,
      });
      if (requested) await change(requested);
    }
    for (const k of ["FHD", "UHD"]) {
      if (k !== size) await change(k);
      await paint("text", 0);
      for (let i = 1; i <= 3; i++) await paint("copy", i * 64);
      for (let i = 1; i <= 3; i++) await paint("motion", i);
    }
    await paint("motion", 4, true);
    assert.equal(size, "UHD");
    await paint("motion", 5, true);
    assert.equal(size, "HD");
    for (let i = 6; i <= 8; i++) await paint("motion", i, true);
    const start = performance.now();
    await wait(idle);
    await change("UHD");
    await paint("text", 0, true);
    const restoreMs = round(performance.now() - start);
    await change("HD");
    await paint("motion", 8, true);
    const compressedStart = performance.now();
    await wait(idle);
    s.write(encodings(16, 1, 0, -308));
    await change("UHD");
    await paint("zrle", 0, true);
    const compressedRestoreMs = round(performance.now() - compressedStart);
    const sent = frames,
      control = controlCount;
    policy.visible = false;
    for (let i = 0; i < 60; i++) assert(!policy.admit(i));
    await wait(1000);
    assert.equal(frames, sent);
    assert.equal(control, controlCount);
    policy.visible = true;
    await paint("text", 0);
    await change("HD", true);
    assert(policy.blocked);
    assert.equal(size, "UHD");
    await paint("text", 0);
    assert.equal(frames, txCount);
    assert.equal(controlCount, txCount);
    const q = new Policy();
    assert(q.admit(0));
    for (let i = 1; i <= 100; i++) assert(!q.admit(i));
    assert.equal(q.pending, 100);
    assert.equal(q.replaced, 99);
    const results = {
      transactions,
      events,
      policy: {
        idleMs: idle,
        restoreMs,
        compressedRestoreMs,
        hiddenRequestsSuppressed: 60,
        replacedPendingRefresh: q.replaced,
        controlCount,
        frames,
        deniedRetained: size,
      },
      peakRssMiB: round(process.resourceUsage().maxRSS / 1024),
    };
    fs.writeFileSync(
      path.join(__dirname, "pixels.json"),
      JSON.stringify(results, null, 2) + "\n",
    );
    console.log(results.policy, results.peakRssMiB);
    console.table(
      transactions.map(({ kind, size, ms, limited, bytes }) => ({
        kind,
        size,
        ms,
        limited,
        bytes,
      })),
    );
  } finally {
    terminal?.destroy();
    await h.close();
    if (h.errors.length) console.error(h.errors);
  }
  assert.deepEqual(h.errors, []);
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
