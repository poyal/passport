'use strict'
const browser = require('../offline-27-36/browser.cjs')
async function study({ seconds, suite }) {
  const width = 3840,
    height = 2160,
    crf = 30,
    frameMs = 1000 / crf,
    codec = 'avc1.420033'
  const dc = {
    codec,
    hardwareAcceleration: 'prefer-software',
    optimizeForLatency: true,
  }
  const ec = {
    codec,
    width,
    height,
    bitrate: 24e6,
    framerate: crf,
    latencyMode: 'realtime',
    hardwareAcceleration: 'prefer-software',
    avc: { format: 'annexb' },
  }
  const clock = () => performance.now()
  const round = (v) => Math.round(v * 100) / 100
  function stats(nums) {
    const sorted = nums.slice().sort((a, b) => a - b)
    const q = (p) => round(sorted[Math.ceil(p * sorted.length) - 1] || 0)
    return {
      n: nums.length,
      median: q(0.5),
      p95: q(0.95),
      max: q(1),
      aboveBudget: nums.filter((n) => n > frameMs).length,
    }
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const room = (q) => q > 0
  async function source(kind) {
    const c = new OffscreenCanvas(width, height),
      ctx = c.getContext('2d', { alpha: false })
    const out = []
    let err
    const e = new VideoEncoder({
      error: (x) => (err = x),
      output: (chunk) => {
        const data = new Uint8Array(chunk.byteLength)
        chunk.copyTo(data)
        out.push({ type: chunk.type, data })
      },
    })
    const start = clock()
    try {
      e.configure(ec)
      for (let i = 0; i < 60; i++) {
        if (kind === 'motion') {
          for (let y = 0; y < height; y += 96)
            for (let x = 0; x < width; x += 96) {
              ctx.fillStyle =
                'hsl(' + ((x * 7 + y * 3 + i * 41) % 360) + ' 80% 50%)'
              ctx.fillRect(x, y, 96, 96)
            }
        } else {
          ctx.fillStyle = '#192632'
          ctx.fillRect(0, 0, width, height)
          ctx.fillStyle = '#a7f6dd'
          ctx.font = '24px monospace'
          for (let y = 0; y < 60; y++)
            ctx.fillText(
              'lab  ' +
                (100 + i + y) +
                '   1.0  →  2.0       $ build     PASS      console · virtual display',
              100,
              98 + 32 * y,
            )
          ctx.fillRect(110 + ((i * 5) % 640), 2020, 14, 27)
        }
        ctx.fillStyle = i % 2 ? '#dcdcdc' : '#141414'
        ctx.fillRect(0, 0, 64, 64)
        if (suite === 'sustain')
          for (let bit = 0; bit < 6; bit++) {
            ctx.fillStyle = i & (1 << bit) ? '#efefef' : '#101010'
            ctx.fillRect(64 + 32 * bit, 0, 32, 64)
          }
        const frame = new VideoFrame(c, {
          timestamp: Math.round((i * 1e6) / crf),
        })
        try {
          e.encode(frame, { keyFrame: i % 15 === 0 })
        } finally {
          frame.close()
        }
        if (e.encodeQueueSize > 2)
          await new Promise((r) =>
            e.addEventListener('dequeue', r, { once: true }),
          )
      }
      await e.flush()
      if (
        err ||
        out.length !== 60 ||
        !out.every((x, i) => i % 15 || x.type === 'key')
      )
        throw err || Error('fixtures')
      return {
        out,
        info: {
          kind,
          bytes: out.reduce((s, x) => s + x.data.length, 0),
          encodeMs: round(clock() - start),
          keys: out.filter((x) => x.type === 'key').length,
        },
      }
    } finally {
      e.close()
      c.width = c.height = 1
    }
  }
  function surface() {
    const c = new OffscreenCanvas(width, height)
    return c.getContext('2d', { alpha: false, willReadFrequently: true })
  }
  function submit(d, chunk, i) {
    d.decode(new EncodedVideoChunk({ ...chunk, timestamp: i }))
  }
  function marker(ctx, i) {
    const v = ctx.getImageData(16, 16, 1, 1).data[0]
    if (Math.abs(v - (i % 2 ? 220 : 20)) > 30)
      throw Error('marker ' + i + ' got ' + v)
  }
  async function profile(stream, mode) {
    const src = surface(),
      dest = surface()
    const receipt = [],
      decoded = [],
      draw = [],
      copy = [],
      read = [],
      totals = []
    let seen = 0,
      error
    const d = new VideoDecoder({
      error: (e) => (error = e),
      output: (f) => {
        try {
          let t = clock()
          const i = seen++
          if (
            f.timestamp !== i ||
            f.displayWidth !== width ||
            f.displayHeight !== height
          )
            throw Error('profile order')
          decoded.push(t - receipt[i])
          if (mode === 'decode') return
          src.drawImage(f, 0, 0)
          let a = clock()
          draw.push(a - t)
          if (mode === 'copy') {
            const rgba = src.getImageData(0, 0, width, height)
            dest.putImageData(rgba, 0, 0)
            copy.push(clock() - a)
          }
          const mark = clock()
          marker(mode === 'copy' ? dest : src, i)
          read.push(clock() - mark)
          totals.push(clock() - receipt[i])
        } catch (e) {
          error = e
        } finally {
          f.close()
        }
      },
    })
    try {
      d.configure(dc)
      const begin = clock()
      for (let i = 0; i < stream.length; i++) {
        receipt.push(clock())
        submit(d, stream[i], i)
        if (room(d.decodeQueueSize))
          await new Promise((r) =>
            d.addEventListener('dequeue', r, { once: true }),
          )
      }
      await d.flush()
      const ms = clock() - begin
      if (error || seen !== stream.length) throw error || Error('profile lost')
      return {
        mode,
        seen,
        ms: round(ms),
        fps: round((1000 * seen) / ms),
        submitToOutput: stats(decoded),
        draw: stats(draw),
        copy: stats(copy),
        read: stats(read),
        submitToMarker: stats(totals),
      }
    } finally {
      if (d.state !== 'closed') d.close()
      src.canvas.width = dest.canvas.width = 1
    }
  }
  async function tabs(stream, policy, turns) {
    const total = seconds * crf
    const canvas = [surface(), surface()]
    const startTimes = [],
      latency = [],
      visibleGaps = [],
      switchDelay = [],
      service = [],
      blocked = []
    let active = 0,
      generation = 0,
      shown = 0,
      hidden = 0,
      decoded = 0,
      skipped = 0,
      stale = 0,
      expected = 0
    let last = 0,
      error,
      start = 0,
      switched = 0,
      waiting = false,
      first = 0,
      maxQueue = 0
    const tickets = [new Map(), new Map()]
    const decoders = [0, 1].map(
      (id) =>
        new VideoDecoder({
          error: (e) => (error = e),
          output: (f) => {
            try {
              const i = f.timestamp
              const ticket = tickets[id].get(i)
              if (ticket === undefined) throw Error('unannounced frame')
              tickets[id].delete(i)
              decoded++
              const current = id === active && ticket === generation
              if (!current && ticket !== generation) stale++
              if (!current && policy !== 'both') return
              const serviceStart = clock()
              const ctx = canvas[id]
              ctx.drawImage(f, 0, 0)
              marker(ctx, i + id)
              if (!current) {
                hidden++
                return
              }
              if (i <= expected - 1) throw Error('backwards')
              expected = i + 1
              const now = clock()
              if (waiting) {
                switchDelay.push(now - switched)
                waiting = false
              }
              if (last) visibleGaps.push(now - last)
              else first = now - start
              last = now
              shown++
              service.push(now - serviceStart)
              latency.push(now - startTimes[i])
            } catch (e) {
              error = e
            } finally {
              f.close()
            }
          },
        }),
    )
    try {
      for (const d of decoders) d.configure(dc)
      start = clock()
      let nextSwitch = turns ? 67 : total
      let cold = [false, true]
      for (let i = 0; i < total; i++) {
        const target = start + i * frameMs
        const delay = target - clock()
        if (delay > 0) await sleep(delay)
        if (error) throw error
        startTimes.push(target)
        if (i === nextSwitch) {
          nextSwitch += 67
          switched = clock()
          waiting = true
          generation++
          if (policy === 'park') {
            decoders[active].reset()
            skipped += tickets[active].size
            tickets[active].clear()
            cold[active] = true
            decoders[active].configure(dc)
          }
          active = 1 - active
        }
        for (const id of [active, 1 - active]) {
          if (id !== active && policy === 'park') continue
          const k = (i + (id === 1 ? 15 : 0)) % stream.length
          const d = decoders[id]
          if (policy === 'park' && cold[id] && stream[k].type !== 'key') {
            blocked.push(i)
            continue
          }
          cold[id] = false
          if (d.decodeQueueSize > 4) {
            await new Promise((r) =>
              d.addEventListener('dequeue', r, { once: true }),
            )
          }
          tickets[id].set(i, generation)
          submit(d, stream[k], i)
          maxQueue = Math.max(maxQueue, d.decodeQueueSize)
        }
      }
      await Promise.all(decoders.map((d) => d.flush()))
      if (error) throw error
      if (tickets.some((t) => t.size)) throw Error('undelivered')
      const duration = Math.max(total * frameMs, clock() - start)
      return {
        policy,
        turns,
        total,
        ms: round(duration),
        shown,
        hidden,
        decoded,
        skipped,
        stale,
        waitingForKey: blocked.length,
        maxQueue,
        visibleFPS: round((shown * 1000) / duration),
        firstMs: round(first),
        arrivalToMarker: stats(latency),
        drawToMarker: stats(service),
        spacing: stats(visibleGaps),
        switchMs: stats(switchDelay),
      }
    } finally {
      for (const d of decoders) if (d.state !== 'closed') d.close()
      for (const c of canvas) c.canvas.width = 1
    }
  }
  if (
    !(await VideoEncoder.isConfigSupported(ec)).supported ||
    !(await VideoDecoder.isConfigSupported(dc)).supported
  )
    throw Error('codec unavailable')
  const workloads = []
  for (const kind of ['motion', 'text']) {
    const { out, info } = await source(kind)
    const data = { info, profile: [], tabs: [] }
    if (['rotate', 'sustain'].includes(suite)) {
      const runs =
        suite === 'sustain'
          ? ['history']
          : ['park', 'history', 'history', 'park']
      for (const mode of runs)
        data.tabs.push(
          await window.rotate(out, mode, 12, seconds, suite === 'sustain'),
        )
      workloads.push(data)
      continue
    }
    if (suite !== 'tabs') {
      for (const mode of [
        'decode',
        'direct',
        'copy',
        'copy',
        'direct',
        'decode',
      ])
        data.profile.push(await profile(out, mode))
    }
    if (suite !== 'profile') {
      for (const mode of ['both', 'visible', 'park', 'park', 'visible', 'both'])
        data.tabs.push(await tabs(out, mode, false))
      for (const mode of ['visible', 'park'])
        data.tabs.push(await tabs(out, mode, true))
    }
    workloads.push(data)
  }
  return { width, height, seconds, fps: crf, workloads }
}
const seconds = Number(process.argv[2] || 6)
if (!Number.isInteger(seconds) || seconds < 3 || seconds > 60)
  throw Error('duration')
browser(async (p) => {
  const suite = process.argv[3] || 'all'
  if (['rotate', 'sustain'].includes(suite))
    await p.addScriptTag({
      content: 'window.rotate=' + require('./switching.cjs').toString(),
    })
  return p.evaluate(study, { seconds, suite })
}).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
