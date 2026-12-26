'use strict'
// Deterministic interleavings. Never allocate more than the synthetic pool cap.
const { Broker } = require('../offline-19-23/broker.cjs')
const assert = require('node:assert/strict')
const pixels = Buffer.alloc(96 * 96 * 4, 31)
let transitions = 0,
  resizes = 0,
  shown = 0,
  peak = 0,
  reopens = 0,
  rollbacks = 0,
  oldTickets = 0
const owner = [{}, {}]
const proof = {
  mode: 'X509-TLS',
  identity: 'fixture',
  duplex: true,
  authenticated: true,
  rights: 'control',
}
const host = { address: 'stress.invalid', protocol: 'vnc' }
function run(seed) {
  const b = new Broker(300 * 1024)
  b.review(host, proof.identity)
  let t = 0
  const random = (n) => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) % n
  }
  function make(i) {
    reopens++
    return {
      s: b.open(owner[i % 2], 'desktop', host, proof, t),
      seq: 0,
      newest: null,
      old: null,
    }
  }
  const tabs = Array.from({ length: 12 }, (_, i) => make(i))
  const offer = (slot, w, h) =>
    slot.s.offer(
      slot.s.gen,
      ++slot.seq,
      w,
      h,
      true,
      pixels.subarray(0, w * h * 4),
      t,
    )
  for (let i = 0; i < 50000; i++) {
    transitions++
    t += random(4)
    const index = random(tabs.length)
    const slot = tabs[index]
    const s = slot.s
    if (s.state === 'closed') {
      assert(!s.input(s.group.owner, s.gen, 'keyDown', 2, t))
      assert(!s.presented(slot.newest, t))
      assert(!s.pixels && !s.reservation && !s.held.size)
      tabs[index] = make(index)
      continue
    }
    const before = s.gen
    s.tick(t)
    if (s.state === 'closed') continue
    if (s.state === 'hidden' && random(3)) s.transition(s.gen, 'show', t)
    if (s.state === 'waiting' && random(3)) s.transition(s.gen, 'resume', t)
    const w = s.target?.w ?? s.width ?? 16,
      h = s.target?.h ?? s.height ?? 16
    switch (random(24)) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
        if (offer(slot, w, h)) {
          const pending = s.take(t)
          if (pending) {
            slot.old = slot.newest
            slot.newest = pending
          }
          if (random(2) && s.presented(slot.newest, t)) shown++
        }
        break
      case 6:
      case 7:
      case 8:
        if (s.beginResize(s.gen, 8 * (1 + random(12)), 8 * (1 + random(12)), t))
          resizes++
        break
      case 9:
        if (s.refuseResize(s.gen, t)) rollbacks++
        break
      case 10:
        s.transition(s.gen, 'hide', t)
        break
      case 11:
        if (!s.held.size) s.transition(s.gen, 'lost', t)
        break
      case 12:
        s.input(s.group.owner, s.gen, 'blur', 0, t)
        break
      case 13:
      case 14:
      case 15:
        if (s.presented(slot.newest, t)) shown++
        break
      case 16:
        assert.equal(
          s.input(s.group.owner, s.gen, 'keyDown', 9, t),
          s.state === 'live' && s.shown,
        )
        break
      case 17:
        if (!random(8)) b.crash(s.group, t)
        break
      case 18:
        if (!random(12)) s.transition(s.gen, 'revoke', t)
        break
      case 19:
        if (!random(8)) s.transition(s.gen, 'fallback', t)
        break
      case 20:
        if (!random(10)) t += 2000
        break
      case 21:
        offer(slot, 48, 48)
        break
      case 22:
        if (!random(20)) b.closeWindow(s.group.owner, t)
        break
      case 23:
        s.transition(s.gen, 'cancel', t)
        break
    }
    if (slot.old) {
      assert(!s.presented(slot.old, t))
      oldTickets++
    }
    if (before !== s.gen)
      assert(!s.input(s.group.owner, before, 'keyDown', 1, t))
    assert(!s.input(owner[(index + 1) % 2], s.gen, 'keyDown', 1, t))
    let bytes = 0,
      reserved = 0
    for (const a of b.sessions) {
      assert(a.group.items.has(a) && b.groups.has(a.group))
      assert.equal(a.h.address, host.address)
      assert(a.state !== 'closed' && a.group.items.size <= 4)
      if (a.state !== 'live') assert(!a.shown && !a.held.size)
      if (a.resize) assert(!a.shown && a.target)
      if (a.flight) assert.equal(a.flight.gen, a.gen)
      bytes += a.pixels?.length || 0
      reserved += a.reservation
    }
    assert.equal(bytes, b.bytes)
    assert.equal(reserved, b.reserved)
    assert.equal(b.count(owner[0]) + b.count(owner[1]), b.sessions.size)
    assert(bytes + reserved <= b.limit)
    peak = Math.max(peak, bytes + reserved)
  }
  for (const w of owner) b.closeWindow(w, t)
  assert.equal(b.bytes + b.reserved + b.sessions.size + b.groups.size, 0)
}
for (const seed of [1, 42, 1925, 6127, 8423, 35687]) run(seed)
console.log(
  JSON.stringify({
    seeds: 6,
    transitions,
    reopens,
    resizes,
    shown,
    rollbacks,
    oldTickets,
    peak,
    remaining: 0,
  }),
)
