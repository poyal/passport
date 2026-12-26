'use strict'
// Only the single-use local fixture and synthetic client use this ordered byte stream.
const net = require('node:net')
const { once } = require('node:events')
const host = '127.0.0.1'
async function bridge(
  port,
  { rtt = 0, stall = 0, cut = false, retryEvery = 0, loss = 0, seed = 17 },
) {
  let active = false,
    armed = false,
    holdUntil = 0,
    stop = false
  const sockets = new Set(),
    timers = new Set()
  const stats = {
    up: 0,
    down: 0,
    delayed: 0,
    retries: 0,
    stalls: 0,
    cut: 0,
    connections: 0,
    peakHeld: 0,
    segments: 0,
    lost: 0,
    resentBytes: 0,
  }
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const server = net.createServer((front) => {
    if (front.remoteAddress !== host || stats.connections) {
      front.destroy()
      return
    }
    stats.connections++
    server.close()
    const back = net.connect({ host, port })
    for (const s of [front, back]) {
      sockets.add(s)
      s.setNoDelay(true)
      s.on('error', close)
      s.on('close', close)
    }
    for (const [src, dst, dir] of [
      [front, back, 'up'],
      [back, front, 'down'],
    ]) {
      let last = 0,
        queued = 0,
        n = 0,
        wake = null
      const line = []
      function release() {
        if (wake) timers.delete(wake)
        wake = null
        while (line.length && !stop) {
          const head = line[0]
          const wait = head.at - performance.now()
          if (wait > 0) {
            wake = setTimeout(release, Math.ceil(wait))
            timers.add(wake)
            return
          }
          line.shift()
          queued -= head.buf.length
          if (dst.writable) dst.write(head.buf)
        }
      }
      src.on('data', (data) => {
        if (active && loss) {
          for (let offset = 0; offset < data.length; offset += 1200)
            queue(data.subarray(offset, offset + 1200))
        } else queue(data)
      })
      function queue(buf) {
        if (stop) return
        stats[dir] += buf.length
        const now = performance.now()
        if (active && armed && dir === 'up') {
          armed = false
          if (cut) {
            stats.cut++
            close()
            return
          }
          holdUntil = now + stall
          stats.stalls++
        }
        let at = now
        if (active) {
          at = Math.max(at + rtt / 2, last, holdUntil)
          stats.segments++
          // Withhold the first delivery in the model. Only a retained copy goes into the
          // ordered queue after one retry. The OS TCP stack is left alone.
          if (loss && random() < loss) {
            stats.lost++
            stats.resentBytes += buf.length
            buf = Buffer.from(buf)
            at = Math.max(at, now + rtt / 2 + Math.max(80, rtt))
            stats.retries++
          }
          if (retryEvery && ++n % retryEvery === 0) {
            // One delayed application chunk, not a kernel-level packet drop.
            at += Math.max(50, rtt)
            stats.retries++
          }
        }
        last = at
        if (at <= now && !line.length) {
          if (dst.writable) dst.write(buf)
          return
        }
        queued += buf.length
        stats.peakHeld = Math.max(stats.peakHeld, queued)
        stats.delayed++
        if (queued > 4 * 1024 * 1024) {
          close()
          return
        }
        line.push({ at, buf })
        if (!wake) release()
      }
    }
  })
  server.listen({ host, port: 0, exclusive: true })
  await once(server, 'listening')
  function close() {
    if (stop) return
    stop = true
    if (server.listening) server.close()
    for (const s of sockets) s.destroy()
    for (const t of timers) clearTimeout(t)
    timers.clear()
  }
  return {
    port: server.address().port,
    stats,
    close,
    enable: () => {
      active = true
    },
    echo: (index) => {
      if ((stall || cut) && index === 2) armed = true
    },
  }
}
module.exports = { bridge }
