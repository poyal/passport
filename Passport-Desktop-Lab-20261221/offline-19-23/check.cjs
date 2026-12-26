'use strict'
const assert = require('node:assert/strict')
const { Broker, backup, restore, host } = require('./broker.cjs')
const b = new Broker()
const a = {},
  other = {}
const rdp = { address: 'unit.invalid', protocol: 'rdp', account: 'PRIVATE' }
const proof = {
  mode: 'NLA-TLS',
  identity: 'TEST-ID',
  duplex: true,
  authenticated: true,
  rights: 'control',
}
const vnc = { protocol: 'vnc', address: 'unit.invalid' }
const vp = { ...proof, mode: 'X509-TLS', identity: 'TEST-SECOND' }
const raw = Buffer.alloc(64 * 32 * 4, 200)
const open = (w = a, h = rdp, p = proof, src = 'desktop') =>
  b.open(w, src, h, p, 0)
const frame = (s, t = 1, seq = 0) => s.offer(s.gen, seq, 64, 32, true, raw, t)
function first(s) {
  assert(frame(s))
  assert(!s.input(a, s.gen, 'keyDown', 1, 1))
  const ticket = s.take(2)
  assert(!s.input(a, s.gen, 'keyDown', 1, 2))
  assert(ticket && s.presented(ticket, 3))
  return s
}
let refused = 0
function deny(f) {
  assert.throws(f, /denied/)
  refused++
}
function empty() {
  assert.equal(b.reserved, 0)
  assert.equal(b.bytes, 0)
  assert.equal(b.groups.size, 0)
  assert.equal(b.sessions.size, 0)
}
assert.equal(host(rdp).port, 3389)
assert.equal(host(vnc).port, 5900)
assert.equal(host({ ...rdp, address: '2001:db8::1', port: 3390 }).port, 3390)
deny(() => open())
b.review(rdp, proof.identity)
b.review(vnc, vp.identity)
for (const field of [
  'authId',
  'groupAuth',
  'keyId',
  'token',
  '__proto__',
  'password',
  'clipboard',
  'files',
  'redirect',
  'command',
  'relay',
  'tunnel',
])
  deny(() => open(a, { ...rdp, [field]: 'PRIVATE' }))
for (const address of [
  '127.1',
  '10.1.1.1:80',
  'x@unit.invalid',
  'a/b',
  'ssh://foo',
  'unit.invalid.',
  'a b',
  '\0',
  'a\nb',
])
  deny(() => host({ ...rdp, address }))
for (const protocol of [
  'ftp',
  'sftp',
  'ftps',
  'ssh',
  '__proto__',
  'toString',
  '',
])
  deny(() => open(a, { ...rdp, protocol }))
for (const src of ['orbit', 'ssh', 'files', 'external'])
  deny(() => open(a, rdp, proof, src))
for (const change of [
  { port: 0 },
  { port: -1 },
  { port: 66000 },
  { port: 3390 },
  { protocol: 'vnc' },
  { account: 'someone' },
  { account: '' },
  { address: 'other.invalid' },
])
  deny(() => open(a, { ...rdp, ...change }))
for (const change of [
  { identity: 'new' },
  { mode: 'X509-TLS' },
  { mode: 'plain' },
  { authenticated: false },
  { duplex: false },
  { rights: 'admin' },
])
  deny(() => open(a, rdp, { ...proof, ...change }))
for (const mode of ['None', 'Apple30', 'Apple33', 'auth-only', 'RFB'])
  deny(() => open(a, vnc, { ...vp, mode }))
const snapshot = backup([rdp, vnc])
assert(!/PRIVATE|auth|TEST-|account|password/.test(snapshot))
const rows = restore(snapshot)
assert(rows.every((h) => h.needsReview))
deny(() => open(a, rows[0]))
deny(() => restore(snapshot.replace('"version":1', '"version":2')))
deny(() => restore(snapshot.replace('"port":3389', '"port":3389,"authId":"x"')))
deny(() =>
  restore(snapshot.replace('"port":3389', '"port":3389,"account":"x"')),
)
const apple = { ...vnc, account: 'fixture' }
const ap = { ...vp, rights: 'view', mode: 'Apple33-1103' }
deny(() => open(a, vnc, ap))
b.review(apple, ap.identity)
const view = first(open(a, apple, ap))
assert(!view.input(a, view.gen, 'keyDown', 65, 4))
const ctrl = first(open(a, vnc, vp))
assert(view.group !== ctrl.group)
for (const cmd of [
  'paste',
  'clipboard',
  'files',
  'text',
  'shell',
  'ctrlAltDel',
  'sendPassword',
])
  assert(!ctrl.input(a, ctrl.gen, cmd, 0, 5))
assert(!ctrl.input(other, ctrl.gen, 'keyDown', 1, 5))
b.review(vnc, 'NEW')
assert.equal(b.count(a), 1)
b.review(apple, 'NEW')
empty()
const blocked = { ...rdp, address: 'previous-incident.invalid' }
b.review(blocked, 'INCIDENT', true)
deny(() => open(a, blocked, { ...proof, identity: 'INCIDENT' }))
b.review(blocked, 'REPLACED')
deny(() => open(a, blocked, { ...proof, identity: 'REPLACED' }))
const s = first(open())
assert(s.input(a, s.gen, 'keyDown', 17, 10))
assert(s.input(a, s.gen, 'buttonDown', 1, 10))
assert(s.input(a, s.gen, 'blur', 0, 11) && s.releases === 2 && !s.held.size)
assert(!s.offer(s.gen, 1, 64, 32, false, raw, 12))
assert(frame(s, 12, 1))
const old = s.take(13)
assert(s.transition(s.gen, 'lost', 14))
assert(!s.presented(old, 15) && !s.input(a, s.gen, 'keyUp', 17, 15))
assert(s.transition(s.gen, 'resume', 12013))
assert(!s.input(a, s.gen, 'keyDown', 1, 12013))
assert(frame(s, 12014) && s.presented(s.take(12014), 12014))
assert(!s.input(a, old.gen, 'keyDown', 1, 12015))
assert(s.transition(s.gen, 'fallback', 12015) && s.software)
assert(!s.input(a, s.gen, 'buttonDown', 1, 12016))
assert(frame(s, 12017) && s.presented(s.take(12017), 12017))
assert(!s.transition(s.gen, 'fallback', 12017))
empty()
const stuck = first(open())
assert(stuck.input(a, stuck.gen, 'keyDown', 17, 5))
assert(!stuck.transition(stuck.gen, 'lost', 6))
empty()
const wait = first(open())
assert(wait.transition(wait.gen, 'lost', 6))
assert(!wait.transition(wait.gen, 'resume', 12006))
empty()
const stale = first(open())
assert(stale.transition(stale.gen, 'lost', 6))
stale.transition(stale.gen, 'cancel', 7)
assert(!stale.transition(stale.gen, 'resume', 8))
empty()
const late = open()
assert(!frame(late, 8000))
empty()
const bad = first(open())
assert(!bad.offer(bad.gen, 1, 32, 64, true, raw, 5))
assert.equal(bad.state, 'awaitSize')
assert(!bad.input(a, bad.gen, 'keyDown', 1, 6))
assert(!bad.tick(8005))
empty()
const huge = open()
assert(!huge.offer(huge.gen, 0, 65535, 65535, true, raw, 1))
empty()
const paused = first(open())
frame(paused, 4, 1)
paused.take(5)
assert(!paused.tick(8005))
empty()
const slow = first(open())
frame(slow, 4, 1)
const pending = slow.take(5)
for (let i = 2; i <= 1001; i++) {
  raw[0] = i % 256
  assert(frame(slow, i + 5, i))
}
assert.equal(slow.pixels[pending.index * raw.length], 200)
assert(slow.presented(pending, 1010))
const newest = slow.take(1011)
assert.equal(newest.seq, 1001)
assert.equal(slow.pixels[newest.index * raw.length], 1001 % 256)
assert(slow.presented(newest, 1011))
assert.equal(slow.dropped, 999)
const bytes = slow.pixels
assert(slow.transition(slow.gen, 'hide', 1012) && bytes.every((n) => n === 0))
assert(!slow.presented(newest, 1012))
b.closeWindow(a, 1012)
empty()
const desktop = Buffer.alloc(3840 * 2160 * 4, 45)
const four = Array.from({ length: 4 }, () => open())
for (const [i, s] of four.entries())
  assert.equal(s.offer(s.gen, 0, 3840, 2160, true, desktop, 1), i < 3)
assert.equal(b.count(a), 3)
assert(four[0].transition(four[0].gen, 'hide', 3))
const replacement = open()
assert(replacement.offer(replacement.gen, 0, 3840, 2160, true, desktop, 3))
b.closeWindow(a, 4)
empty()
const tabs = Array.from({ length: 12 }, (_, i) =>
  first(open(i < 8 ? a : other)),
)
assert.equal(b.groups.size, 3)
b.crash(tabs[0].group, 4)
assert.equal(b.count(a), 4)
assert.equal(b.count(other), 4)
for (const [i, s] of tabs.entries())
  assert.equal(s.input(s.group.owner, s.gen, 'buttonDown', 1, 5), i >= 4)
b.closeWindow(a, 6)
assert.equal(b.count(other), 4)
b.closeWindow(other, 6)
empty()
let seed = 2539942,
  transitions = 0
function rand(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed % n
}
for (let i = 0; i < 2000; i++) {
  const s = open()
  let ticket = null,
    seq = 0
  for (let t = 1; t <= 50; t++) {
    transitions++
    const gen = s.gen
    switch (rand(11)) {
      case 0:
      case 1:
      case 2:
        frame(s, t, seq++)
        break
      case 3:
        ticket = s.take(t) || ticket
        break
      case 4:
        if (ticket && ticket.gen !== s.gen) assert(!s.presented(ticket, t))
        else s.presented(ticket, t)
        break
      case 5:
        s.transition(gen, 'hide', t)
        break
      case 6:
        s.transition(gen, 'show', t)
        break
      case 7:
        s.transition(gen, 'resume', t)
        break
      case 8:
        if (t > 25) s.transition(gen, 'lost', t)
        break
      case 9:
        if (t > 40) s.transition(gen, 'cancel', t)
        break
      case 10:
        s.transition(gen - 1, 'cancel', t)
        break
    }
    assert(!s.input(other, s.gen, 'keyDown', 1, t))
    assert(!s.input(a, s.gen - 1, 'keyDown', 1, t))
    assert.equal(
      s.input(a, s.gen, 'keyDown', 1, t),
      s.state === 'live' && s.shown,
    )
    assert.equal(b.count(a), Number(s.state !== 'closed'))
    assert.equal(b.bytes, s.pixels?.length || 0)
  }
  b.closeWindow(a, 60)
  empty()
}
assert.equal(b.log.entries.length, 128)
assert(
  !/PRIVATE|address|account|identity|TEST-|invalid|password|authId/.test(
    JSON.stringify(b.log.entries),
  ),
)
console.log(
  JSON.stringify(
    {
      refused,
      cycles: 2000,
      transitions,
      queuedFrames: 1000,
      coalesced: slow.dropped,
      lastSequence: newest.seq,
      capBytes: b.limit,
      peakStagingBytes: b.high,
      simulatedWorkerLoss: { before: 12, unaffected: 8 },
      logMax: b.log.entries.length,
      remaining: {
        bytes: b.bytes,
        tabs: b.sessions.size,
        groups: b.groups.size,
      },
    },
    null,
    2,
  ),
)
