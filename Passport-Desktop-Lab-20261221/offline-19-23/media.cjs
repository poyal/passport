// Only a synthetic canvas. Block network and disable GPU acceleration in a fresh profile.
const { chromium } = require('../../passport/node_modules/playwright')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const fs = require('node:fs')
const assert = require('node:assert/strict')
async function measure([w, h, codec, count, bitrate, compare = false]) {
  const config = {
    codec,
    width: w,
    height: h,
    bitrate,
    framerate: 30,
    latencyMode: 'realtime',
    hardwareAcceleration: 'prefer-software',
    avc: { format: 'annexb' },
  }
  const dc = {
    codec,
    hardwareAcceleration: 'prefer-software',
    optimizeForLatency: true,
  }
  const enc =
    typeof VideoEncoder !== 'undefined' &&
    (await VideoEncoder.isConfigSupported(config)).supported
  const dec =
    typeof VideoDecoder !== 'undefined' &&
    (await VideoDecoder.isConfigSupported(dc)).supported
  if (!enc || !dec) return { w, h, codec, enc, dec }
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')
  const sink = new OffscreenCanvas(w, h)
  const original = sink.getContext('2d', { willReadFrequently: true })
  let out = original
  const drawCosts = []
  const chunks = [],
    errors = [],
    order = [],
    times = []
  const fail = (e) => errors.push(e.name)
  const encoder = new VideoEncoder({
    output: (chunk) => chunks.push(chunk),
    error: fail,
  })
  const decoder = new VideoDecoder({
    output: (frame) => {
      try {
        const i = Math.round((frame.timestamp * 30) / 1e6)
        if (frame.displayWidth !== w || frame.displayHeight !== h)
          errors.push('size')
        const drawAt = performance.now()
        out.drawImage(frame, 0, 0)
        const value = out.getImageData(16, 16, 1, 1).data[0]
        if (Math.abs(value - (i % 2 ? 220 : 20)) > 35) errors.push('marker')
        order.push(i)
        times.push(performance.now())
        drawCosts.push(times.at(-1) - drawAt)
      } finally {
        frame.close()
      }
    },
    error: fail,
  })
  try {
    encoder.configure(config)
    const started = performance.now()
    for (let i = 0; i < count; i++) {
      for (let y = 0; y < h; y += 96)
        for (let x = 0; x < w; x += 96) {
          ctx.fillStyle =
            'hsl(' + ((x * 7 + y * 3 + i * 41) % 360) + ' 80% 50%)'
          ctx.fillRect(x, y, 96, 96)
        }
      ctx.fillStyle = i % 2 ? '#dcdcdc' : '#141414'
      ctx.fillRect(0, 0, 64, 64)
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1e6) / 30),
      })
      try {
        encoder.encode(frame, { keyFrame: i % 6 === 0 })
      } finally {
        frame.close()
      }
      if (encoder.encodeQueueSize > 2)
        await new Promise((r) =>
          encoder.addEventListener('dequeue', r, { once: true }),
        )
    }
    await encoder.flush()
    const encodeMs = Math.round(performance.now() - started)
    decoder.configure(dc)
    const delta = chunks.find((c) => c.type === 'delta')
    let gated = false
    if (delta)
      try {
        decoder.decode(delta)
      } catch (e) {
        gated = e.name === 'DataError'
      }
    const start = performance.now()
    for (const chunk of chunks) {
      decoder.decode(chunk)
      if (decoder.decodeQueueSize > 2)
        await new Promise((r) =>
          decoder.addEventListener('dequeue', r, { once: true }),
        )
    }
    await decoder.flush()
    const decodeMs = performance.now() - start
    const ordered =
      order.length === count && order.every((item, i) => item === i)
    // A freshly configured decoder must resume on a real keyframe.
    const next = chunks.findIndex((c, i) => i > 0 && c.type === 'key')
    decoder.reset()
    decoder.configure(dc)
    if (next > 0) {
      for (const c of chunks.slice(next)) {
        decoder.decode(c)
        if (decoder.decodeQueueSize > 2)
          await new Promise((r) =>
            decoder.addEventListener('dequeue', r, { once: true }),
          )
      }
      await decoder.flush()
    }
    const resumed =
      next > 0 &&
      order.length === count * 2 - next &&
      order.slice(count).every((n, i) => n === next + i)
    const windows = {}
    for (const ms of [10, 100, 1000]) {
      let max = 0
      for (let i = 0; i < chunks.length; i++) {
        let bytes = 0
        for (
          let j = i;
          j < chunks.length &&
          chunks[j].timestamp - chunks[i].timestamp < ms * 1000;
          j++
        )
          bytes += chunks[j].byteLength
        max = Math.max(bytes, max)
      }
      windows[ms] = max
    }
    if (compare) {
      const stats = (values) => {
        values.sort((a, b) => a - b)
        const at = (f) =>
          Number(values[Math.ceil(values.length * f) - 1].toFixed(1))
        return {
          median: at(0.5),
          p95: at(0.95),
          max: at(1),
          over33: values.filter((t) => t > 1000 / 30).length,
        }
      }
      const tests = []
      const alt = compare === 'canvas' ? 'opaque' : 'scheduled'
      const full =
        alt === 'opaque'
          ? new OffscreenCanvas(w, h).getContext('2d', {
              alpha: false,
              willReadFrequently: true,
            })
          : null
      if (full) {
        full.globalCompositeOperation = 'copy'
        full.imageSmoothingEnabled = false
      }
      for (const mode of ['default', alt, alt, 'default']) {
        out = mode === 'opaque' ? full : original
        decoder.reset()
        decoder.configure(dc)
        const offset = times.length,
          base = performance.now(),
          scheduled = [],
          submitted = []
        if (mode === 'scheduled') {
          const dispatch = chunks.map((chunk) => {
            const target = base + chunk.timestamp / 1000
            scheduled.push(target)
            return new Promise((resolve) =>
              setTimeout(
                resolve,
                Math.max(0, Math.ceil(target - performance.now())),
              ),
            )
          })
          for (let i = 0; i < count; i++) {
            await dispatch[i]
            submitted.push(performance.now())
            decoder.decode(chunks[i])
            if (decoder.decodeQueueSize > 2)
              await new Promise((r) =>
                decoder.addEventListener('dequeue', r, { once: true }),
              )
          }
        } else
          for (const chunk of chunks) {
            const target = base + chunk.timestamp / 1000
            scheduled.push(target)
            const wait = target - performance.now()
            if (wait > 0) await new Promise((r) => setTimeout(r, wait))
            submitted.push(performance.now())
            decoder.decode(chunk)
            if (decoder.decodeQueueSize > 2)
              await new Promise((r) =>
                decoder.addEventListener('dequeue', r, { once: true }),
              )
          }
        await decoder.flush()
        if (
          times.length !== offset + count ||
          order.slice(offset).some((v, i) => v !== i)
        )
          throw Error('incomplete')
        const actual = times.slice(offset)
        const lag = (x, y) => stats(x.map((v, i) => v - y[i]))
        tests.push({
          mode,
          scheduleToRead: lag(actual, scheduled),
          timer: lag(submitted, scheduled),
          submitToRead: lag(actual, submitted),
          canvas: stats(drawCosts.slice(offset)),
        })
      }
      if (errors.length || !ordered || !gated || !resumed)
        throw Error('comparison correctness')
      return { w, h, count, tests }
    }
    const lags = []
    decoder.reset()
    decoder.configure(dc)
    const base = performance.now(),
      offset = times.length
    for (const chunk of chunks) {
      const wait = base + chunk.timestamp / 1000 - performance.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      decoder.decode(chunk)
      if (decoder.decodeQueueSize > 2)
        await new Promise((r) =>
          decoder.addEventListener('dequeue', r, { once: true }),
        )
    }
    await decoder.flush()
    for (let i = 0; i < count; i++) {
      if (order[offset + i] !== i) errors.push('paced-order')
      lags.push(times[offset + i] - base - chunks[i].timestamp / 1000)
    }
    lags.sort((a, b) => a - b)
    const at = (f) => Number(lags[Math.ceil(f * count) - 1].toFixed(1))
    return {
      w,
      h,
      codec,
      count,
      chunks: chunks.length,
      bytes: chunks.reduce((sum, c) => sum + c.byteLength, 0),
      encodeMs,
      decodeAndReadbackMs: Math.round(decodeMs),
      firstReadbackMs: Math.round(times[0] - start),
      ordered,
      gated,
      resetKeyIndex: next,
      resumed,
      errors,
      scheduledPayloadPeakBytes: windows,
      scheduledReadbackMs: { p50: at(0.5), p95: at(0.95), max: at(1) },
      over33ms: lags.filter((l) => l > 1000 / 30).length,
    }
  } finally {
    if (encoder.state !== 'closed') encoder.close()
    if (decoder.state !== 'closed') decoder.close()
  }
}
async function main() {
  const temp = fs.mkdtempSync(path.join(process.env.TEMP, 'edge-offline-'))
  const c = await chromium.launchPersistentContext(temp, {
    channel: 'msedge',
    headless: true,
    offline: true,
    args: [
      '--disable-background-networking',
      '--disable-sync',
      '--disable-extensions',
      '--disable-component-update',
      '--disable-gpu',
      '--disable-accelerated-video-decode',
      '--disable-accelerated-video-encode',
      '--disable-breakpad',
      '--no-first-run',
    ],
  })
  try {
    const p = c.pages()[0] || (await c.newPage())
    await p.route('**/*', (r) =>
      r.request().url().startsWith('file:') ? r.continue() : r.abort(),
    )
    await p.goto(pathToFileURL(path.resolve(__dirname, 'index.html')).href)
    const sizes = []
    for (const width of [375, 768, 1366]) {
      await p.setViewportSize({ width, height: 850 })
      const overflow = await p.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      )
      assert(overflow <= 0, 'report overflow at ' + width)
      sizes.push(width)
    }
    if (process.argv.includes('--compare')) {
      console.log(
        JSON.stringify(
          await p.evaluate(measure, [
            3840,
            2160,
            'avc1.420033',
            90,
            24e6,
            process.argv.includes('--canvas') ? 'canvas' : 'timer',
          ]),
        ),
      )
      return
    }
    const noVNC = await require('./vnc.cjs')(c)
    if (process.argv.includes('--report-only')) {
      assert((await p.locator('main section').count()) >= 5)
      const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8')
      for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
        if (href.startsWith('https://')) continue
        if (href.startsWith('#'))
          assert(html.includes('id="' + href.slice(1) + '"'), href)
        else assert(fs.existsSync(path.resolve(__dirname, href)), href)
      }
      const previous = require('./measurements.json').media
      for (const r of previous.runs) {
        for (const value of Object.values(r.scheduledReadbackMs))
          assert(html.includes(String(value)), String(value))
      }
      console.log(
        JSON.stringify({ engine: c.browser()?.version(), sizes, noVNC }),
      )
      return
    }
    const runs = []
    await p.bringToFront()
    for (const spec of [
      [1280, 720, 'avc1.42001f', 60, 4e6],
      [1920, 1080, 'avc1.420028', 60, 9e6],
      [3840, 2160, 'avc1.420033', 90, 24e6],
    ]) {
      const run = await p.evaluate(measure, spec)
      runs.push(run)
    }
    console.log(
      JSON.stringify(
        {
          engine: c.browser()?.version(),
          sizes,
          noVNC,
          softwareRequested: true,
          runs,
        },
        null,
        2,
      ),
    )
    for (const r of runs)
      assert(r.ordered && r.gated && r.resumed && r.errors.length === 0)
  } finally {
    await c.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
