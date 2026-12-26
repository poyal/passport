'use strict'
// Sustained synthetic surfaces in independent OS processes. Only counts cross IPC.
const assert = require('node:assert/strict')
const os = require('node:os')
const { fork } = require('node:child_process')
const { setTimeout: sleep } = require('node:timers/promises')
const duration = Number(process.argv[2] || 900)
assert(Number.isInteger(duration) && duration >= 1 && duration <= 7200)
async function worker(i) {
  const { Broker } = require('../offline-19-23/broker.cjs')
  const w = i === 0 ? 3840 : 1920,
    h = i === 0 ? 2160 : 1080
  const fps = i === 0 ? 15 : 12
  const raw = Buffer.alloc(w * h * 4)
  const b = new Broker(),
    owner = {},
    host = {
      protocol: i === 1 ? 'rdp' : 'vnc',
      address: 'local.invalid',
      account: 'fixture',
    }
  const proof = {
    identity: 'generated',
    authenticated: true,
    duplex: true,
    rights: 'control',
    mode: i === 1 ? 'NLA-TLS' : 'X509-TLS',
  }
  b.review(host, proof.identity)
  const tabs = Array.from({ length: 4 }, () =>
    b.open(owner, 'desktop', host, proof, 0),
  )
  const tiny = Buffer.alloc(320 * 180 * 4)
  const start = performance.now(),
    end = start + duration * 1000
  let frames = 0,
    bytes = 0,
    updates = 0,
    late = 0,
    peak = 0,
    switches = 0,
    side = 0,
    maxTick = 0
  const stats = []
  let next = start,
    measure = start + 15000
  function present(s, n, data, width, height, time) {
    assert(s.offer(s.gen, n, width, height, true, data, time))
    const ticket = s.take(time)
    assert(ticket && ticket.seq === n)
    const a = ticket.index * data.length
    assert(s.pixels.subarray(a, a + data.length).equals(data))
    assert(s.presented(ticket, time))
    bytes += data.length
  }
  function sample() {
    const m = process.memoryUsage()
    const stat = {
      sec: Math.round((performance.now() - start) / 1000),
      frames,
      rss: m.rss,
      heap: m.heapUsed,
      external: m.arrayBuffers,
      held: b.bytes,
      active: b.count(owner),
      resources: process.getActiveResourcesInfo().length,
    }
    stats.push(stat)
    process.send({ progress: stat.sec })
  }
  while (performance.now() < end) {
    if (!process.connected) throw Error('orphan')
    const now = performance.now()
    if (now < next) {
      await sleep(Math.max(1, next - now))
      continue
    }
    const t = Math.floor(now - start)
    const s = tabs[0]
    if (frames && frames % (fps * 30) === 0) {
      assert(s.transition(s.gen, 'hide', t))
      assert(!s.input(owner, s.gen, 'keyDown', 64, t))
      assert(s.transition(s.gen, 'show', t))
      switches++
    }
    raw.fill((frames * 31) % 256)
    raw.writeUInt32LE(frames)
    if (frames % 25 === 0) {
      assert(s.offer(s.gen, updates++, w, h, true, raw, t))
      raw.writeUInt32LE(frames ^ 0xaaaa)
    }
    present(s, updates++, raw, w, h, t)
    if (frames % fps === 0)
      for (const x of tabs.slice(1)) {
        tiny.writeUInt32LE(side)
        present(x, side++, tiny, 320, 180, t)
      }
    if (frames % fps === 0) {
      assert(
        s.input(owner, s.gen, 'keyDown', 30, t) &&
          s.input(owner, s.gen, 'keyUp', 30, t),
      )
      assert(b.count(owner) === 4 && b.groups.size === 1)
      peak = Math.max(peak, process.memoryUsage.rss())
    }
    frames++
    maxTick = Math.max(maxTick, performance.now() - now)
    next += 1000 / fps
    if (next < performance.now() - 1000 / fps) {
      late++
      next = performance.now() + 1000 / fps
    }
    if (now >= measure) {
      sample()
      measure += 15000
    }
  }
  sample()
  const activeMs = Math.round(performance.now() - start)
  const merged = tabs[0].dropped
  assert.equal(merged, updates - frames)
  b.closeWindow(owner, activeMs)
  assert.equal(b.bytes + b.reserved + b.sessions.size + b.groups.size, 0)
  assert(tabs.every((x) => !x.pixels && !x.held.size))
  raw.fill(0)
  tiny.fill(0)
  process.send(
    {
      result: {
        w,
        h,
        fps,
        frames,
        side,
        bytes,
        merged,
        switches,
        late,
        maxTickMs: Math.round(maxTick),
        activeMs,
        peak,
        stats,
        remaining: 0,
      },
    },
    () => process.disconnect(),
  )
}
async function parent() {
  const children = []
  function run(i) {
    const c = fork(__filename, [String(duration), String(i)], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    })
    children.push(c)
    let result
    return new Promise((resolve, reject) => {
      c.on('message', (m) => {
        if (m.result) result = m.result
      })
      c.once('error', reject)
      c.once('exit', (code) => {
        if (code === 0 && result) resolve(result)
        else reject(Error('worker ' + i + ' exit ' + code))
      })
    })
  }
  const started = new Date().toISOString()
  console.error('start', started, 'duration', duration)
  try {
    const runs = await Promise.all([0, 1, 2].map(run))
    console.log(
      JSON.stringify({
        started,
        duration,
        runs,
        exited: children.filter((c) => c.exitCode === 0).length,
      }),
    )
  } finally {
    for (const c of children) if (c.exitCode === null && !c.killed) c.kill()
  }
}
;(process.send ? worker(Number(process.argv[3])) : parent()).catch((e) => {
  console.error(e)
  if (process.connected) process.disconnect()
  process.exitCode = 1
})
