'use strict'
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path')
const { execFileSync } = require('node:child_process')
const { Holds, GuardedBroker } = require('./persist.cjs')
const { backup } = require('../offline-19-23/broker.cjs')
const host = {
  protocol: 'rdp',
  address: 'redacted.invalid',
  account: 'canary-account',
}
const proof = {
  identity: 'canary-peer',
  mode: 'NLA-TLS',
  profile: 'gdi-fixed',
  authenticated: true,
  duplex: true,
  rights: 'control',
}
const owner = {}
if (process.argv[2] === 'child') {
  const b = new GuardedBroker(process.argv[3])
  const can = (h, id) => {
    b.review(h, id)
    try {
      b.open(owner, 'desktop', h, { ...proof, identity: id }, 0)
      return true
    } catch {
      return false
    }
  }
  console.log(
    JSON.stringify([
      can(host, proof.identity),
      can({ ...host, address: 'alias.invalid' }, proof.identity),
      can({ ...host, account: 'another', port: 3395 }, 'rotated'),
      can({ ...host, address: 'independent.invalid' }, 'other'),
    ]),
  )
} else {
  const file = path.join(
    fs.mkdtempSync(path.join(process.env.TEMP, 'state-lab-')),
    'holds',
  )
  const restart = () =>
    JSON.parse(
      execFileSync(process.execPath, [__filename, 'child', file], {
        windowsHide: true,
        encoding: 'utf8',
      }),
    )
  const denied = [false, false, false, false]
  assert.deepEqual(restart(), denied)
  Holds.initialize(file)
  const b = new GuardedBroker(file)
  b.review(host, proof.identity)
  const failed = new GuardedBroker(file)
  failed.review(host, proof.identity)
  const append = fs.appendFileSync
  try {
    fs.appendFileSync = () => {
      throw Error('test write error')
    }
    assert.throws(
      () => failed.arm(owner, host, proof.identity),
      /hold unavailable/,
    )
    assert.equal(failed.probes.size, 0)
  } finally {
    fs.appendFileSync = append
  }
  const t = b.arm(owner, host, proof.identity)
  // A second process must refuse even before the launcher reports success or failure.
  assert.deepEqual(restart(), [false, false, false, true])
  assert.throws(() => b.arm(owner, host, proof.identity))
  assert.throws(() => b.open(owner, 'desktop', host, proof, 0))
  const s = b.activate(owner, t, proof, 0)
  const screen = Buffer.alloc(1136 * 700 * 4)
  screen.write('canary-image')
  assert(
    s.offer(s.gen, 0, 1136, 700, true, screen, 1) && s.presented(s.take(2), 3),
  )
  screen.fill(0)
  const ref = s.pixels
  for (const kind of [
    'clipboard',
    'paste',
    'file',
    'audio',
    'sessionSecret',
    'shell',
    'inputText',
  ])
    assert(!s.input(owner, s.gen, kind, 42, 4))
  assert.throws(() => b.hostFault({}, s, 5))
  b.hostFault(owner, s, 6)
  assert.equal(b.bytes + b.reserved + b.sessions.size, 0)
  assert(ref.every((x) => x === 0))
  assert.deepEqual(restart(), [false, false, false, true])
  const bytes = fs.readFileSync(file, 'utf8')
  const log = JSON.stringify(b.log.entries)
  assert(
    !/redacted|canary|account|identity|password|clipboard|token/i.test(
      log + bytes,
    ),
  )
  assert(!backup([host]).includes('canary'))
  fs.appendFileSync(file, 'broken')
  assert.deepEqual(restart(), denied)
  assert.throws(() => Holds.initialize(file))
  console.log(
    JSON.stringify({
      restartedProcesses: 4,
      priorHostBlocked: true,
      beforeActivationBlocked: true,
      writeFailureDenied: true,
      aliasBlocked: true,
      rotatedBlocked: true,
      independentAllowed: true,
      missingOrDamagedFailClosed: true,
      pixelsCleared: ref.length,
      canaryFound: false,
      deniedChannels: 7,
    }),
  )
}
