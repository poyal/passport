'use strict'
async function bench() {
  async function consume({ w, h, codec, bitstream, copies }) {
    const dc = {
      codec,
      hardwareAcceleration: 'prefer-software',
      optimizeForLatency: true,
    }
    const decode = async () => {
      let seen = 0,
        err = null,
        t0 = 0
      const ctx = new OffscreenCanvas(w, h).getContext('2d', {
        willReadFrequently: true,
      })
      const d = new VideoDecoder({
        error: (e) => (err = e.name),
        output: (f) => {
          try {
            if (!seen) t0 = performance.now()
            if (
              f.displayWidth !== w ||
              f.displayHeight !== h ||
              f.timestamp !== bitstream[seen].timestamp
            )
              err = 'order'
            ctx.drawImage(f, 0, 0)
            const value = ctx.getImageData(16, 16, 1, 1).data[0]
            if (Math.abs(value - (seen % 2 ? 220 : 20)) > 30) err = 'pixels'
            seen++
          } finally {
            f.close()
          }
        },
      })
      try {
        d.configure(dc)
        for (const c of bitstream) {
          d.decode(new EncodedVideoChunk(c))
          if (d.decodeQueueSize > 2)
            await new Promise((r) =>
              d.addEventListener('dequeue', r, { once: true }),
            )
        }
        await d.flush()
        if (err || seen !== bitstream.length) throw Error(err || 'missing')
        return { seen, active: performance.now() - t0 }
      } finally {
        if (d.state !== 'closed') d.close()
      }
    }
    return Promise.all(Array.from({ length: copies }, decode))
  }
  const codec = 'avc1.420033',
    w = 3840,
    h = 2160,
    count = 36,
    bitstream = []
  const surface = new OffscreenCanvas(w, h)
  const ctx = surface.getContext('2d')
  const encoder = new VideoEncoder({
    error: (e) => {
      throw e
    },
    output: (c) => {
      const data = new Uint8Array(c.byteLength)
      c.copyTo(data)
      bitstream.push({ data, timestamp: c.timestamp, type: c.type })
    },
  })
  try {
    encoder.configure({
      codec,
      width: w,
      height: h,
      bitrate: 24e6,
      framerate: 30,
      latencyMode: 'realtime',
      hardwareAcceleration: 'prefer-software',
      avc: { format: 'annexb' },
    })
    for (let i = 0; i < count; i++) {
      for (let y = 0; y < h; y += 96)
        for (let x = 0; x < w; x += 96) {
          ctx.fillStyle =
            'hsl(' + ((x * 7 + y * 3 + i * 41) % 360) + ' 80% 50%)'
          ctx.fillRect(x, y, 96, 96)
        }
      ctx.fillStyle = i % 2 ? '#dcdcdc' : '#141414'
      ctx.fillRect(0, 0, 64, 64)
      const f = new VideoFrame(surface, {
        timestamp: Math.round((i * 1e6) / 30),
      })
      try {
        encoder.encode(f, { keyFrame: i % 6 === 0 })
      } finally {
        f.close()
      }
      if (encoder.encodeQueueSize > 2)
        await new Promise((r) =>
          encoder.addEventListener('dequeue', r, { once: true }),
        )
    }
    await encoder.flush()
  } finally {
    encoder.close()
  }
  if (bitstream.length !== count) throw Error('encoding')
  const url = URL.createObjectURL(
    new Blob(
      [
        'onmessage=async function(e){try{postMessage(await (' +
          consume.toString() +
          ')(e.data))}catch(e){postMessage({error:e.message})}}',
      ],
      { type: 'text/javascript' },
    ),
  )
  const trials = []
  try {
    for (const workers of [1, 2, 2, 1]) {
      const pool = Array.from({ length: workers }, () => new Worker(url))
      try {
        const started = performance.now()
        const pending = pool.map(
          (worker) =>
            new Promise((resolve, reject) => {
              worker.onmessage = (e) =>
                e.data.error ? reject(Error(e.data.error)) : resolve(e.data)
              worker.onerror = (e) => reject(Error(e.message))
              worker.postMessage({
                w,
                h,
                codec,
                bitstream,
                copies: 2 / workers,
              })
            }),
        )
        const result = (await Promise.all(pending)).flat()
        const ms = performance.now() - started
        trials.push({
          workers,
          streams: 2,
          total: result.reduce((sum, x) => sum + x.seen, 0),
          ms: Math.round(ms),
          perStreamFPS: Number(((1000 * count) / ms).toFixed(1)),
        })
      } finally {
        pool.forEach((w) => w.terminate())
      }
    }
  } finally {
    URL.revokeObjectURL(url)
  }
  return { w, h, count, trials }
}
require('./browser.cjs')((p) => p.evaluate(bench)).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
