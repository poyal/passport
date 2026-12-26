'use strict'
const path = require('node:path'),
  assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const run = (...args) =>
  execFileSync(
    process.argv[2],
    ['-NoProfile', '-File', path.join(__dirname, 'desktop.ps1'), ...args],
    { maxBuffer: 96 * 1024 * 1024, windowsHide: true, timeout: 60000 },
  )
function unpack(buf, payloads, w) {
  let offset = 0
  const int = () => {
    const n = buf.readUInt32LE(offset)
    offset += 4
    return n
  }
  const h = (w * 9) / 16
  assert.equal(int(), w)
  assert.equal(int(), h)
  const frames = []
  for (let n = 0; n < 18; n++) {
    assert.equal(int(), n)
    const full = int(),
      count = int(),
      rects = []
    assert.equal(full, Number(n === 0 || n === 17))
    assert.equal(count, full ? 2 : 1)
    for (let i = 0; i < count; i++) {
      const x = int(),
        y = int(),
        width = int(),
        height = int(),
        length = width * height * 4
      assert(
        width &&
          height &&
          width + x <= w &&
          height + y <= h &&
          offset + length <= buf.length,
      )
      const names = []
      for (let j = 0; j < length; j += 4194304) {
        const name = 'chunk-' + payloads.size
        payloads.set(
          name,
          buf.subarray(offset + j, offset + Math.min(j + 4194304, length)),
        )
        names.push(name)
      }
      rects.push({ x, y, width, height, names })
      offset += length
    }
    frames.push({ n, full, rects })
  }
  const received = int(),
    sent = int()
  assert.equal(sent, 19)
  assert.equal(offset, buf.length)
  return { w, h, frames, received, sent }
}
async function render({ w, h, frames, received, sent, bundled }) {
  const module = bundled ? await import('/viewer.mjs') : null
  const Display = module?.Display ?? (await import('/core/display.js')).default
  const Raw =
    module?.RawDecoder ?? (await import('/core/decoders/raw.js')).default
  const canvas = document.querySelector('canvas')
  canvas.width = w
  canvas.height = h
  const output = new Display(canvas)
  output.resize(w, h)
  const ctx = canvas.getContext('2d')
  const truth = new Uint8Array(w * h * 4)
  let checked = 0,
    totalBytes = 0
  const stats = {}
  function draw(regions, path) {
    for (const r of regions) {
      if (path === 'rows') {
        let off = 0
        const reader = {
          rQwait: (_, count) => off + count > r.bytes.length,
          rQshiftBytes: (count) => {
            off += count
            return r.bytes.subarray(off - count, off)
          },
        }
        if (
          !new Raw().decodeRect(r.x, r.y, r.width, r.height, reader, output, 24)
        )
          throw Error('decode')
      } else output.blitImage(r.x, r.y, r.width, r.height, r.bytes, 0)
    }
    output.flip()
  }
  function time(regions, method, label) {
    const start = performance.now()
    draw(regions, method)
    const rect = regions[0]
    const pixel = ctx.getImageData(rect.x, rect.y, 1, 1).data
    if (pixel[0] !== rect.bytes[0] || pixel[2] !== rect.bytes[2])
      throw Error('marker')
    ;(stats[label] ??= []).push(performance.now() - start)
  }
  for (const { n, full, rects } of frames) {
    for (const r of rects) {
      r.bytes = new Uint8Array(r.width * r.height * 4)
      let at = 0
      for (const url of r.names) {
        const res = await fetch('/' + url, { cache: 'no-store' })
        if (!res.ok) throw Error('fixture transfer')
        const chunk = new Uint8Array(await res.arrayBuffer())
        r.bytes.set(chunk, at)
        at += chunk.length
        chunk.fill(0)
      }
      if (at !== r.bytes.length) throw Error('short')
      totalBytes += at
      for (let y = r.y; y < r.y + r.height; y++)
        for (let x = r.x; x < r.x + r.width; x++) {
          let i = (y * w + x) * 4
          truth[i] = x + n
          truth[i + 1] = y + 3 * n
          truth[i + 2] = x + y + 7 * n
          truth[i + 3] = 255
        }
    }
    if (full) {
      for (let i = 0; i < 4; i++) {
        for (const mode of i % 2 ? ['blit', 'rows'] : ['rows', 'blit']) {
          time(rects, mode, mode)
          if (i === 0) compare()
        }
      }
    } else {
      const all = [{ x: 0, y: 0, width: w, height: h, bytes: truth }]
      // Dirty region is always the first write to the old surface.
      time(rects, 'blit', 'dirty')
      compare()
      time(all, 'blit', 'repaint')
      time(rects, 'blit', 'dirtyRepeat')
    }
    function compare() {
      const actual = ctx.getImageData(0, 0, w, h).data
      if (actual.length !== truth.length) throw Error('dimensions')
      for (let i = 0; i < truth.length; i++)
        if (actual[i] !== truth[i]) throw Error('pixel ' + n + ' at ' + i)
      checked += truth.length / 4
      actual.fill(0)
    }
    compare()
    for (const r of rects) r.bytes.fill(0)
  }
  truth.fill(0)
  ctx.clearRect(0, 0, w, h)
  for (const [key, list] of Object.entries(stats)) {
    list.sort((a, b) => a - b)
    const q = (p) => Number(list[Math.ceil(list.length * p) - 1].toFixed(2))
    stats[key] = { samples: list.length, median: q(0.5), p95: q(0.95) }
  }
  return {
    w,
    h,
    frames: frames.length,
    received,
    sent,
    rawBytes: totalBytes,
    pixelComparisons: checked,
    stats,
  }
}
require('./browser.cjs')(async (page, map) => {
  const negatives = JSON.parse(run('-Negative').toString('utf8'))
  const results = []
  for (const width of [1920, 3840]) {
    const b = run('-Width', String(width))
    try {
      const trial = unpack(b, map, width)
      trial.bundled = process.argv.includes('--bundled')
      results.push(await page.evaluate(render, trial))
    } finally {
      b.fill(0)
      map.clear()
    }
  }
  return { results, negatives, bundled: process.argv.includes('--bundled') }
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
