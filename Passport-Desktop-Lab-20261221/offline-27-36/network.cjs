'use strict'
// A synthetic ordered application stream, in virtual time. No host interfaces or sockets.
const { deflateRawSync, inflateRawSync } = require('node:zlib')
const assert = require('node:assert/strict')
const W = 3840,
  H = 2160,
  w = 512,
  h = 256,
  x0 = 1600,
  y0 = 950
const frame = Buffer.alloc(W * H * 4, 223),
  stop = 2000
function scene(n) {
  const rgb = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x)
      const text = (x + n * 3) % 41 < 17 && (y + n * 7) % 24 < 15
      rgb[i] = text ? 25 : (x + n * 17) & 255
      rgb[i + 1] = text ? 255 : (y + n * 5) & 255
      rgb[i + 2] = text ? 30 : (x + y + n * 3) & 255
      rgb[i + 3] = 255
    }
  return rgb
}
function write(buf, patch) {
  for (let y = 0; y < h; y++)
    patch.copy(buf, 4 * ((y0 + y) * W + x0), 4 * y * w, 4 * (y + 1) * w)
}
function preview(buf) {
  const down = Buffer.alloc((w * h) / 4)
  for (let y = 0; y < h; y += 4)
    for (let x = 0; x < w; x += 4) {
      let i = (y * w + x) * 4
      down.writeUInt32LE(buf.readUInt32LE(i), (((y / 4) * w) / 4 + x / 4) * 4)
    }
  return down
}
function expand(buf) {
  const out = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = ((Math.floor(y / 4) * w) / 4 + Math.floor(x / 4)) * 4
      out.writeUInt32LE(buf.readUInt32LE(i), (y * w + x) * 4)
    }
  return out
}
const compress = (b) => deflateRawSync(b, { level: 1 })
const source = Array.from({ length: 60 }, (_, n) => {
  const tile = scene(n)
  return { full: compress(tile), preview: compress(preview(tile)) }
})
const last = scene(59)
const reference = Buffer.from(frame)
write(reference, last)
const fullRefresh = compress(reference)
const round = (n) => Math.round(n * 100) / 100
function replay(rate, rtt, prob, seed, optimized, previewMode = optimized) {
  let free = 0,
    complete = 0,
    sent = 0,
    retries = 0,
    peaks = 0,
    updates = 0
  const received = Buffer.from(frame),
    packets = []
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  function deliver(buf, at) {
    let arrival = at
    function push(bytes) {
      free = Math.max(free, at) + (bytes * 8) / (rate * 1000)
      sent += bytes
      packets.push([free, bytes])
      return free + rtt / 2 + (rand() - 0.5) * Math.min(10, rtt / 4)
    }
    let delayed = []
    for (let i = 0; i < buf.length; i += 1200) {
      const bytes = Math.min(1200, buf.length - i)
      const end = push(bytes)
      if (rand() < prob) {
        delayed.push([bytes, end + rtt / 2])
        retries++
      } else arrival = Math.max(end, arrival)
    }
    // Each affected fragment is delivered once after a modeled retry.
    for (const [size, t] of delayed) {
      free = Math.max(t, free)
      arrival = Math.max(arrival, push(size))
    }
    complete = Math.max(complete, arrival)
    return complete
  }
  let i = 0,
    lastStart = 0,
    previewSeen = false
  while (i < source.length) {
    let start = (i * 1000) / 30
    if (optimized) {
      start = Math.max(start, lastStart)
      if (start >= stop) break
      i = Math.min(59, Math.max(i, Math.floor((start * 30) / 1000)))
    }
    const buf = previewMode ? source[i].preview : source[i].full
    const arrival = deliver(buf, start)
    const patch = inflateRawSync(buf, { maxOutputLength: w * h * 4 })
    const decoded = previewMode ? expand(patch) : patch
    if (previewMode && !previewSeen) {
      assert(!decoded.equals(scene(i)))
      previewSeen = true
    }
    write(received, decoded)
    lastStart = arrival + rtt / 2
    peaks = Math.max(peaks, arrival - start)
    updates++
    i++
  }
  // Exact refresh is absolute, so it does not depend on skipped motion frames.
  const refresh = optimized ? source[59].full : fullRefresh
  // Reserve a single terminal request after idle instead of awaiting the preceding round trip.
  // The serialized transfer still respects wire availability and ordered delivery.
  const begin = stop + 100
  const done = deliver(refresh, begin)
  const raw = inflateRawSync(refresh, { maxOutputLength: W * H * 4 })
  if (optimized) write(received, raw)
  else raw.copy(received)
  assert(received.equals(reference))
  const windows = {}
  for (const width of [10, 100, 1000]) {
    let j = 0,
      bytes = 0,
      max = 0
    for (const [when, size] of packets) {
      bytes += size
      while (when - packets[j][0] >= width) {
        bytes -= packets[j][1]
        j++
      }
      max = Math.max(max, bytes)
    }
    assert(max <= Math.ceil((width * rate * 1000) / 8) + 1200)
    windows[width] = max
  }
  return {
    updates,
    bytes: sent,
    retries,
    maxDeliveryMs: round(peaks),
    restoreMs: round(done - stop),
    windows,
    exact: true,
  }
}
const rows = []
for (const rate of [5, 15, 50])
  for (const rtt of [10, 95, 250])
    for (const loss of [0, 0.005, 0.02, 0.05])
      for (const seed of [17, 893, 4411]) {
        const original = replay(rate, rtt, loss, seed, false)
        const bounded = replay(rate, rtt, loss, seed, true, false)
        const adapted = replay(rate, rtt, loss, seed, true)
        rows.push({ rate, rtt, loss, seed, original, bounded, adapted })
      }
const percentile = (a, p) =>
  a.sort((x, y) => x - y)[Math.ceil(a.length * p) - 1]
const summary = (key) => {
  const runs = rows.map((x) => x[key])
  const delays = runs.map((x) => x.restoreMs)
  const delivered = runs.map((x) => x.updates)
  return {
    medianMs: percentile(delays, 0.5),
    p95Ms: percentile(delays, 0.95),
    maxMs: Math.max(...delays),
    minMotion: Math.min(...delivered),
    maxMotion: Math.max(...delivered),
    bytes: runs.reduce((a, r) => a + r.bytes, 0),
  }
}
console.log(
  JSON.stringify({
    size: [W, H],
    area: [w, h],
    frames: 60,
    scenarios: rows.length,
    improved: rows.filter((r) => r.adapted.restoreMs < r.original.restoreMs)
      .length,
    boundedImproved: rows.filter(
      (r) => r.bounded.restoreMs < r.original.restoreMs,
    ).length,
    original: summary('original'),
    bounded: summary('bounded'),
    adapted: summary('adapted'),
    rows,
  }),
)
