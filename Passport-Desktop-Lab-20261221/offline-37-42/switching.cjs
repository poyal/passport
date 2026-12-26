'use strict'
// Extra comparison for independent H.264 streams with inter-frame dependencies.
// Cache encoded chunks only. Decoded frames never enter the history.
async function rotate(stream, mode, count, seconds, strict = false) {
  const width = 3840,
    height = 2160,
    rate = 30,
    step = 1000 / rate,
    frames = seconds * rate
  const clock = () => performance.now()
  const round = (n) => Math.round(n * 100) / 100
  const sleep = (n) => new Promise((resolve) => setTimeout(resolve, n))
  const budget = 2 * 1024 * 1024
  const history = Array.from({ length: count }, () => ({
    bytes: 0,
    entries: [],
  }))
  let held = 0,
    peak = 0,
    discarded = 0
  function clear(q) {
    held -= q.bytes
    for (const v of q.entries) v.data.fill(0)
    q.entries.length = 0
    q.bytes = 0
  }
  function keep(q, chunk, t) {
    if (chunk.type === 'key') clear(q)
    else if (!q.entries.length) return
    if (q.bytes + chunk.data.length > budget || q.entries.length >= 30) {
      clear(q)
      discarded++
      return
    }
    const data = chunk.data.slice()
    q.entries.push({ type: chunk.type, data, timestamp: t })
    q.bytes += data.length
    held += data.length
    peak = Math.max(held, peak)
    if (held > budget * count) throw Error('history limit')
  }
  const test = { bytes: 0, entries: [] }
  keep(test, { type: 'delta', data: new Uint8Array(2) }, 0)
  if (test.bytes) throw Error('orphan delta')
  keep(test, { type: 'key', data: new Uint8Array([1, 2, 3]) }, 1)
  const ref = test.entries[0].data
  keep(test, { type: 'delta', data: new Uint8Array(budget) }, 2)
  if (test.bytes || held || ref.some((x) => x)) throw Error('history reset')
  discarded = 0
  peak = 0
  const screen = new OffscreenCanvas(width, height)
  const ctx = screen.getContext('2d', {
    alpha: false,
    willReadFrequently: true,
  })
  const delays = [],
    gaps = [],
    transitions = []
  const at = (data, q) =>
    [...data].sort((a, b) => a - b)[Math.ceil(data.length * q) - 1] || 0
  const stats = (data) => ({
    n: data.length,
    median: round(at(data, 0.5)),
    p95: round(at(data, 0.95)),
    max: round(at(data, 1)),
    late: data.filter((x) => x > step).length,
  })
  let d = null,
    token = 0,
    id = 0,
    warm = 0,
    replay = 0,
    waiting = 0,
    shown = 0,
    outdated = 0,
    queued = 0,
    maxQueued = 0,
    last = -1
  let start = 0,
    lastShown = 0,
    error = null,
    ready = false,
    waitingSince = 0,
    first = 0,
    allowInput = false,
    cancelled = 0
  function open(t) {
    const current = ++token
    const selected = id
    allowInput = false
    ctx.clearRect(0, 0, width, height)
    if (d) {
      cancelled += queued
      d.close()
    }
    queued = 0
    d = new VideoDecoder({
      error: (e) => {
        error = e
      },
      output: (f) => {
        try {
          if (current !== token || id !== selected) {
            outdated++
            return
          }
          queued--
          if (f.timestamp < t) {
            warm++
            if (allowInput) throw Error('late history')
            return
          }
          if (
            f.timestamp <= last ||
            f.displayWidth !== width ||
            f.displayHeight !== height
          )
            throw Error('stale frame')
          ctx.drawImage(f, 0, 0)
          const label = ctx.getImageData(16, 16, strict ? 241 : 1, 1).data
          const sample = label[0]
          const index = (f.timestamp + id * 5) % stream.length
          if (Math.abs(sample - (index % 2 ? 220 : 20)) > 30)
            throw Error('cross-tab marker')
          if (strict) {
            let marker = 0
            for (let bit = 0; bit < 6; bit++)
              if (label[4 * (64 + 32 * bit)] > 128) marker |= 1 << bit
            if (marker !== index) throw Error('wrong tab frame')
          }
          const now = clock()
          if (!allowInput) {
            if (t) transitions.push(now - waitingSince)
            else first = now - start
            allowInput = true
          }
          if (lastShown) gaps.push(now - lastShown)
          lastShown = now
          last = f.timestamp
          delays.push(now - (start + last * step))
          shown++
        } catch (e) {
          error = e
        } finally {
          f.close()
        }
      },
    })
    d.configure({
      codec: 'avc1.420033',
      hardwareAcceleration: 'prefer-software',
      optimizeForLatency: true,
    })
    ready = false
  }
  function submit(chunk) {
    if (!ready && chunk.type !== 'key') return false
    ready = true
    queued++
    maxQueued = Math.max(queued, maxQueued)
    d.decode(new EncodedVideoChunk(chunk))
    return true
  }
  try {
    start = clock()
    for (let t = 0; t < frames; t++) {
      const wait = start + t * step - clock()
      if (wait > 0) await sleep(wait)
      if (error) throw error
      const switching = t % 43 === 0
      if (switching) {
        waitingSince = clock()
        id = Math.floor(t / 43) % count
        open(t)
      }
      const next = stream[(t + id * 5) % stream.length]
      if (switching && mode === 'history' && next.type !== 'key') {
        for (const e of history[id].entries) {
          if (!submit(e)) throw Error('no reference')
          replay++
        }
      }
      if (mode === 'history')
        for (let k = 0; k < count; k++)
          keep(history[k], stream[(t + k * 5) % stream.length], t)
      if (!submit({ ...next, timestamp: t })) waiting++
      if (d.decodeQueueSize > 16)
        await new Promise((r) =>
          d.addEventListener('dequeue', r, { once: true }),
        )
    }
    await d.flush()
    if (error) throw error
    const elapsed = Math.max(seconds * 1000, clock() - start)
    for (const q of history) clear(q)
    if (
      held ||
      queued ||
      outdated ||
      shown + waiting + warm + cancelled !== frames + replay ||
      !allowInput
    )
      throw Error('unfinished')
    return {
      mode,
      tabs: count,
      frames,
      strict,
      visibleFPS: round((1000 * shown) / elapsed),
      elapsed: round(elapsed),
      first: round(first),
      shown,
      waiting,
      cancelled,
      replay,
      warm,
      peak,
      discarded,
      maxQueued,
      held,
      outdated,
      switching: stats(transitions),
      spacing: stats(gaps),
      delay: stats(delays),
    }
  } finally {
    if (d && d.state !== 'closed') d.close()
    for (const q of history) clear(q)
    screen.width = 1
  }
}
module.exports = rotate
