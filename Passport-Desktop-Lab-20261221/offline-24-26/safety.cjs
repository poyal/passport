'use strict'
const assert = require('node:assert/strict')
const { Broker } = require('../offline-19-23/broker.cjs')
const p = {
  profile: 'gdi-fixed',
  authenticated: true,
  duplex: true,
  identity: 'trial',
  mode: 'NLA-TLS',
  rights: 'control',
}
const primary = {
  address: 'first.invalid',
  account: 'fixture',
  protocol: 'rdp',
}
const alias = { ...primary, address: 'alias.invalid' }
const unrelated = { ...primary, address: 'separate.invalid' }
const changed = { ...primary, port: 3391, account: 'other' }
const owner = {},
  wrong = {}
let rejected = 0
function deny(fn) {
  assert.throws(fn, /denied/)
  rejected++
}
const frame = Buffer.alloc(1136 * 700 * 4, 88)
const scenarios = [
  'cancel',
  'pin-change',
  'auth-failed',
  'owner-gone',
  'close',
  'altered-profile',
  'host-before',
  'host-after',
  'first-missing',
  'size',
  'lost',
  'decoder',
  'pending-paint',
  'worker-crash',
]
for (const name of scenarios) {
  const b = new Broker()
  b.review(primary, p.identity)
  b.review(alias, p.identity)
  b.review(unrelated, 'separate')
  b.review(changed, 'rotated')
  const keep = b.open(
    wrong,
    'desktop',
    unrelated,
    { ...p, identity: 'separate' },
    0,
  )
  const ticket = b.arm(owner, primary, p.identity)
  deny(() => b.arm(owner, alias, p.identity))
  deny(() => b.arm(owner, changed, 'rotated'))
  deny(() => b.activate(wrong, ticket, p, 0))
  deny(() => b.open(owner, 'desktop', primary, p, 0))
  deny(() => b.activate(owner, {}, p, 0))
  if (name === 'owner-gone') b.closeWindow(owner, 1)
  else if (name === 'pin-change') b.review(primary, 'new')
  else if (name === 'host-before') b.hostFault(owner, ticket, 1)
  else if (name === 'auth-failed')
    deny(() => b.activate(owner, ticket, { ...p, authenticated: false }, 0))
  else if (name === 'altered-profile')
    deny(() => b.activate(owner, ticket, { ...p, profile: 'h264' }, 0))
  else {
    const s = b.activate(owner, ticket, p, 0)
    deny(() => b.hostFault(wrong, s, 0))
    assert(!s.input(owner, s.gen, 'keyDown', 1, 1))
    if (name === 'cancel') s.transition(s.gen, 'cancel', 2)
    else if (name === 'first-missing')
      assert(!s.offer(s.gen, 0, 1136, 700, true, frame, 8000))
    else if (name === 'size')
      assert(!s.offer(s.gen, 0, 700, 1136, true, frame, 2))
    else {
      assert(s.offer(s.gen, 0, 1136, 700, true, frame, 2))
      const first = s.take(2)
      if (name === 'pending-paint') assert(!s.presented(first, 8100))
      else {
        assert(s.presented(first, 3))
        assert(!s.beginResize(s.gen, 1280, 720, 4))
        assert(s.input(owner, s.gen, 'keyDown', 7, 5))
        if (name === 'host-after') b.hostFault(owner, s, 6)
        if (name === 'lost') s.transition(s.gen, 'lost', 6)
        if (name === 'decoder') s.transition(s.gen, 'fallback', 6)
        if (name === 'worker-crash') b.crash(s.group, 6)
        if (name === 'close') b.closeWindow(owner, 6)
      }
      assert(
        !s.presented(first, 8110) && !s.input(owner, s.gen, 'keyDown', 7, 8110),
      )
    }
    assert.equal(s.state, 'closed')
    assert(!s.held.size)
  }
  if (
    [
      'host-before',
      'host-after',
      'lost',
      'first-missing',
      'decoder',
      'size',
      'pending-paint',
    ].includes(name)
  ) {
    assert(b.held.has(p.identity) && b.quarantined.has(primary.address))
    b.review(primary, 'replacement')
    deny(() => b.arm(owner, primary, 'replacement'))
  }
  assert.equal(b.probes.size, 0)
  deny(() => b.activate(owner, ticket, p, 10000))
  deny(() => b.arm(owner, primary, p.identity))
  assert.equal(b.count(owner), 0)
  assert.equal(b.count(wrong), 1)
  assert.equal(keep.state, 'awaitFrame')
  b.closeWindow(wrong, 9000)
  assert.equal(b.bytes + b.reserved + b.groups.size, 0)
}
console.log(
  JSON.stringify({
    scenarios: scenarios.length,
    rejected,
    unrelatedPreserved: scenarios.length,
    realConnections: 0,
  }),
)
