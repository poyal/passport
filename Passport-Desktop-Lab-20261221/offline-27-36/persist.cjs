'use strict'
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { Broker, host } = require('../offline-19-23/broker.cjs')
const tag = (type, value) =>
  createHash('sha256')
    .update(type + '\0' + value)
    .digest('hex')
const describe = (h, id) => ({
  address: tag('address', h.address),
  identity: tag('identity', id),
})
// A single main process writes an append-only local journal. On unreadable state, deny attempts.
class Holds {
  constructor(file) {
    this.file = file
    this.addresses = new Set()
    this.identities = new Set()
    this.unavailable = false
    this.load()
  }
  static initialize(file) {
    fs.writeFileSync(file, 'v1\n', { flag: 'wx', mode: 0o600, flush: true })
  }
  load() {
    try {
      const st = fs.lstatSync(this.file)
      if (
        !st.isFile() ||
        st.isSymbolicLink() ||
        st.size > 1048576 ||
        st.nlink !== 1
      )
        throw Error()
      const lines = fs.readFileSync(this.file, 'utf8').split('\n')
      if (lines.shift() !== 'v1' || lines.pop() !== '') throw Error()
      for (const line of lines) {
        if (!/^[a-f0-9]{64} [a-f0-9]{64}$/.test(line)) throw Error()
        const [a, id] = line.split(' ')
        this.addresses.add(a)
        this.identities.add(id)
      }
    } catch {
      this.unavailable = true
    }
  }
  allowed(h, id) {
    this.load()
    if (this.unavailable || !id || typeof id !== 'string') return false
    const k = describe(h, id)
    return !this.addresses.has(k.address) && !this.identities.has(k.identity)
  }
  record(h, id) {
    if (typeof id !== 'string' || !id) throw Error('denied')
    const k = describe(h, id)
    this.load()
    if (this.unavailable) return false
    if (this.addresses.has(k.address) && this.identities.has(k.identity))
      return true
    try {
      const line = k.address + ' ' + k.identity + '\n'
      if (fs.statSync(this.file).size + line.length > 1048576)
        throw Error('journal full')
      fs.appendFileSync(this.file, line, { flush: true, flag: 'a' })
      this.load()
      if (
        this.unavailable ||
        !this.addresses.has(k.address) ||
        !this.identities.has(k.identity)
      )
        throw Error('journal write')
      return true
    } catch {
      this.unavailable = true
      return false
    }
  }
}
class GuardedBroker extends Broker {
  constructor(file) {
    super()
    this.holds = new Holds(file)
    this.armed = new Map()
  }
  trusted(h, id) {
    if (!super.trusted(h, id)) return false
    if (this.holds.allowed(h, id)) return true
    // Only a live, already reserved diagnostic in this broker can use its own hold.
    return (
      !this.holds.unavailable &&
      h.protocol === 'rdp' &&
      this.armed.get(id) === h.address
    )
  }
  arm(owner, raw, id) {
    const ticket = super.arm(owner, raw, id)
    const { h } = this.probes.get(ticket)
    // Persist before returning a one-use ticket, even if the worker never reports a fault.
    if (!this.holds.record(h, id)) {
      this.probes.delete(ticket)
      throw Error('diagnostic hold unavailable')
    }
    this.armed.set(id, h.address)
    return ticket
  }
  review(raw, id, held = false) {
    const saved = !held || this.holds.record(host(raw), id)
    super.review(raw, id, held)
    if (!saved) throw Error('diagnostic hold unavailable')
  }
  hostFault(owner, source, t) {
    const p = this.probes.get(source)
    const live = this.sessions.has(source)
    if (
      (p?.owner ?? (live ? source.group.owner : null)) !== owner ||
      !owner ||
      !Number.isFinite(t) ||
      t < 0
    )
      throw Error('denied')
    const h = p?.h ?? source.h,
      id = p?.identity ?? source.id
    const saved = this.holds.record(h, id)
    super.hostFault(owner, source, t)
    if (!saved) throw Error('diagnostic hold unavailable')
  }
}
module.exports = { GuardedBroker, Holds }
