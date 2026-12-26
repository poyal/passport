'use strict'
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { createInterface } = require('node:readline')
const { Broker } = require('../offline-19-23/broker.cjs')
const Governor = require('../offline-19-23/adaptive.cjs')
const b = new Broker()
const owner = {},
  h = { address: 'lab.invalid', protocol: 'rdp', account: 'fixture' }
const proof = {
  mode: 'NLA-TLS',
  identity: 'fixture',
  duplex: true,
  authenticated: true,
  rights: 'control',
}
b.review(h, proof.identity)
const pixels = Buffer.alloc(3840 * 2160 * 4, 49)
function data(w, h) {
  return pixels.subarray(0, w * h * 4)
}
function open(t = 0, w = 1280, height = 720) {
  const s = b.open(owner, 'desktop', h, proof, t)
  assert(s.offer(s.gen, 0, w, height, true, data(w, height), t))
  assert(s.presented(s.take(t), t))
  return s
}
function cleaned() {
  assert.equal(b.bytes, 0)
  assert.equal(b.reserved, 0)
  assert.equal(b.groups.size, 0)
  assert.equal(b.count(owner), 0)
}
function key(s, t) {
  return s.input(owner, s.gen, 'keyDown', 7, t)
}
async function display(executable) {
  const proc = spawn(executable, ['replay'], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const ended = once(proc, 'close')
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  const watchdog = setTimeout(() => proc.kill(), 30000)
  const op = async (a, t, w = 0, h = 0) => {
    proc.stdin.write([a, t, w, h].join(' ') + '\n')
    const { value, done } = await lines.next()
    assert(!done)
    const [ok, calls, width, height, enabled, fixed] = value
      .split(' ')
      .map(Number)
    return { ok, calls, width, height, enabled, fixed }
  }
  try {
    const s = open()
    assert((await op(3, 0, 1280, 720)).enabled)
    const sizes = [720],
      g = new Governor(true, 15)
    const change = async (w, height, t, automatic = false) => {
      const oldGen = s.gen,
        oldW = s.width,
        oldH = s.height
      assert(s.offer(oldGen, 10, oldW, oldH, true, data(oldW, oldH), t))
      const old = s.take(t)
      assert(key(s, t))
      assert((await op(1, t, w, height)).ok)
      assert(!(await op(2, t + 199)).ok)
      // Reserve the larger of the old and new surfaces before asking the channel to send.
      const gen = s.beginResize(oldGen, w - (w % 2), height, t + 200)
      assert(gen && !s.held.size)
      const sent = await op(2, t + 200)
      assert(
        sent.ok &&
          !sent.enabled &&
          sent.width === w - (w % 2) &&
          sent.height === height,
      )
      if (automatic) assert(g.submitted(t + 200, sent.width, sent.height))
      assert(!s.presented(old, t + 201))
      assert(!s.offer(oldGen, 11, oldW, oldH, true, data(oldW, oldH), t + 201))
      assert(!s.offer(gen, 0, oldW, oldH, true, data(oldW, oldH), t + 202))
      assert(!key(s, t + 202))
      assert(
        s.offer(
          gen,
          0,
          sent.width,
          sent.height,
          true,
          data(sent.width, sent.height),
          t + 210,
        ),
      )
      const ticket = s.take(t + 211)
      assert(!key(s, t + 212))
      const ready = await op(3, t + 220, sent.width, sent.height)
      assert(ready.ok && ready.enabled && s.presented(ticket, t + 220))
      if (automatic) assert(g.presented(t + 220, sent.height, sent.width))
      assert(!s.input(owner, oldGen, 'keyDown', 7, t + 220))
      assert(key(s, t + 220) && s.input(owner, gen, 'keyUp', 7, t + 221))
      assert.equal(s.h.address, h.address)
      assert.equal(b.count(owner), 1)
      assert.equal(b.reserved, 0)
      sizes.push(s.height)
    }
    await change(1921, 1080, 10)
    await change(3840, 2160, 400)
    for (let second = 0; second <= 42; second++) {
      const t = 1000 + 1000 * second
      const target = g.sample(
        t,
        second < 12
          ? { p95: 45, mbps: 17, depth: 2 }
          : { p95: 11, mbps: 5, depth: 0 },
      )
      if (target) await change((target * 16) / 9, target, t, true)
    }
    assert.deepEqual(sizes, [720, 1080, 2160, 1080, 720, 1080, 2160])
    assert((await op(1, 45000, 1280, 720)).ok)
    let token = s.beginResize(s.gen, 1280, 720, 45200)
    assert(token && (await op(2, 45200)).ok)
    assert(token && s.offer(token, 0, 1280, 720, true, data(1280, 720), 45210))
    const late = s.take(45211)
    const end = await op(3, 47200, 1280, 720)
    assert(end.fixed && !end.ok && !end.enabled)
    assert(!s.presented(late, 47200) && !key(s, 47200))
    assert(!s.offer(token, 1, 1280, 720, true, data(1280, 720), 47201))
    assert(s.offer(s.gen, 0, 3840, 2160, true, pixels, 47202))
    assert(
      (await op(3, 47203, 3840, 2160)).enabled &&
        s.presented(s.take(47203), 47203),
    )
    assert(key(s, 47203))
    b.closeWindow(owner, 47204)
    cleaned()
    return sizes
  } finally {
    proc.stdin.end()
    try {
      const [code] = await ended
      assert.equal(code, 0)
    } finally {
      clearTimeout(watchdog)
    }
  }
}
function cases() {
  const fresh = new Governor(true, 15, 720)
  for (let k = 0; k < 10; k++)
    fresh.sample(k * 1000, { p95: 5, mbps: 1, depth: 0 })
  assert(fresh.submitted(9200, 1920, 1080))
  assert(!fresh.presented(11050, 1080, 1280))
  assert(fresh.presented(11199, 1080, 1920))
  const hidden = open()
  assert(hidden.transition(hidden.gen, 'hide', 1))
  assert(hidden.transition(hidden.gen, 'lost', 2))
  assert(hidden.transition(hidden.gen, 'resume', 12001))
  assert.equal(hidden.state, 'hidden')
  assert(!key(hidden, 12001))
  assert(hidden.transition(hidden.gen, 'show', 12002))
  assert(hidden.offer(hidden.gen, 0, 1280, 720, true, data(1280, 720), 12003))
  assert(hidden.presented(hidden.take(12004), 12004))
  const declined = hidden.beginResize(hidden.gen, 1920, 1080, 12005)
  assert(declined && hidden.refuseResize(declined, 12006))
  assert(!key(hidden, 12006))
  assert(hidden.offer(hidden.gen, 0, 1280, 720, true, data(1280, 720), 12007))
  assert(hidden.presented(hidden.take(12008), 12008) && key(hidden, 12009))
  b.closeWindow(owner, 12010)
  cleaned()
  const direct = open()
  const unconfirmed = direct.gen
  assert(!direct.offer(unconfirmed, 1, 1920, 1080, true, data(1920, 1080), 1))
  assert.equal(b.count(owner), 1)
  assert(!key(direct, 2))
  const approved = direct.beginResize(direct.gen, 1920, 1080, 3)
  assert(
    approved &&
      direct.offer(approved, 0, 1920, 1080, true, data(1920, 1080), 4),
  )
  assert(direct.presented(direct.take(4), 5) && key(direct, 6))
  b.closeWindow(owner, 7)
  cleaned()
  const tabs = Array.from({ length: 12 }, () => open())
  for (const s of tabs) assert(!s.beginResize(s.gen, 1001, 1000, 1))
  let n = 0
  for (const s of tabs) if (s.beginResize(s.gen, 3840, 2160, 2)) n++
  assert.equal(
    n,
    Math.floor(
      (b.limit - 12 * 1280 * 720 * 8) / ((3840 * 2160 - 1280 * 720) * 8),
    ),
  )
  assert.equal(b.count(owner), 12)
  assert(b.bytes + b.reserved <= b.limit)
  for (const s of tabs.slice(n)) assert(key(s, 3))
  b.closeWindow(owner, 4)
  cleaned()
  for (const mode of [
    'hide',
    'lost',
    'fallback',
    'cancel',
    'revoke',
    'crash',
    'timeout',
  ]) {
    const s = open()
    const gen = s.beginResize(s.gen, 1920, 1080, 1)
    assert(gen)
    if (mode === 'timeout') s.tick(11001)
    else if (mode === 'crash') b.crash(s.group, 2)
    else s.transition(gen, mode, 2)
    assert(!s.offer(gen, 0, 1920, 1080, true, data(1920, 1080), 3))
    assert(!key(s, 3))
    b.closeWindow(owner, 12e3)
    cleaned()
  }
  for (let i = 0; i < 1000; i++) {
    const s = open(0, 320, 240)
    const gen = s.beginResize(s.gen, 400, 300, 5)
    assert(gen && s.offer(gen, 0, 400, 300, true, data(400, 300), 6))
    const token = s.take(6)
    const ackTime = 2004 + (i % 3)
    assert.equal(s.presented(token, ackTime), ackTime < 2005)
    assert.equal(key(s, ackTime), ackTime < 2005)
    assert.equal(b.count(owner), 1)
    b.closeWindow(owner, 3000)
    cleaned()
  }
  return {
    pending4kOf12: n,
    deniedWithoutClosing: 12 - n,
    interruptions: 7,
    deadlineCycles: 1000,
  }
}
async function main() {
  const heights = await display(process.argv[2])
  console.log(
    JSON.stringify({
      heights,
      continuousSessions: 1,
      unannouncedSize: 'held for approval',
      lateFrame: 'ignored',
      ...cases(),
      remaining: { tabs: b.count(owner), bytes: b.bytes, reserved: b.reserved },
    }),
  )
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
