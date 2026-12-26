'use strict'
// An offline main-process model. It has no socket, password, clipboard or disk API.
const { isIP } = require('node:net')
const { domainToASCII } = require('node:url')
const defaults = Object.freeze({ rdp: 3389, vnc: 5900 })
const has = (o, k) => Object.hasOwn(o, k)
const probeOpen = Symbol('approved test')
const reject = () => {
  throw new Error('denied')
}
function fields(o, names) {
  if (
    !o ||
    Object.getPrototypeOf(o) !== Object.prototype ||
    Object.keys(o).some((k) => !names.includes(k))
  )
    reject()
}
function host(o) {
  fields(o, ['protocol', 'address', 'port', 'account'])
  const { protocol, address, port = defaults[protocol], account = '' } = o
  if (
    typeof protocol !== 'string' ||
    !has(defaults, protocol) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    reject()
  if (
    typeof address !== 'string' ||
    !address ||
    address.length > 253 ||
    /[\s\x00-\x1f\x7f/@\\?#%[\]]/.test(address)
  )
    reject()
  let name = address.toLowerCase()
  if (isIP(name) === 6)
    name = new URL('https://[' + name + ']/').hostname.slice(1, -1)
  else if (!isIP(name)) {
    if (
      name.includes(':') ||
      !name
        .split('.')
        .every((label) =>
          /^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/.test(label),
        ) ||
      domainToASCII(name) !== name
    )
      reject()
  }
  if (
    typeof account !== 'string' ||
    /[\x00-\x1f\x7f]/.test(account) ||
    account.length > 256 ||
    account.trim() !== account ||
    !account.isWellFormed() ||
    (!account && protocol === 'rdp')
  )
    reject()
  return Object.freeze({ protocol, address: name, port, account })
}
const key = (h) => JSON.stringify([h.protocol, h.address, h.port, h.account])
const validSize = (w, h) =>
  [w, h].every((x) => Number.isInteger(x) && x > 0 && x <= 8192) &&
  w * h <= 3840 * 2160
// Backup intentionally omits all local identities, trust, grants and secret references.
function backup(list) {
  return JSON.stringify({
    version: 1,
    hosts: list.map((h) => {
      const { address, port, protocol } = host(h)
      return { address, port, protocol }
    }),
  })
}
function restore(raw) {
  if (typeof raw !== 'string' || raw.length > 262144) reject()
  const o = JSON.parse(raw)
  fields(o, ['version', 'hosts'])
  if (o.version !== 1 || !Array.isArray(o.hosts) || o.hosts.length > 256)
    reject()
  return o.hosts.map((item) => {
    fields(item, ['address', 'port', 'protocol'])
    const { address, port, protocol } = host({ ...item, account: 'fixture' })
    return Object.freeze({ address, port, protocol, needsReview: true })
  })
}
const reasons = new Set([
  'open',
  'shown',
  'hidden',
  'disconnected',
  'limit',
  'recovered',
  'software',
  'timeout',
  'closed',
  'crashed',
  'revoked',
  'mismatch',
  'decoder',
  'blocked',
  'resizing',
  'resized',
  'resizeTimeout',
  'refused',
  'unannounced',
  'hostFault',
])
class Log {
  entries = []
  add(session, reason, now) {
    if (!reasons.has(reason)) reject()
    if (this.entries.length === 128) this.entries.shift()
    this.entries.push({
      protocol: session.h.protocol,
      phase: session.state,
      reason,
      elapsedMs: Math.max(0, Math.floor(now - session.start)),
      generation: session.gen,
      frames: session.frames,
      dropped: session.dropped,
    })
  }
}
class Broker {
  constructor(max = 192 * 1024 * 1024) {
    if (!Number.isSafeInteger(max) || max <= 0) reject()
    this.limit = max
    this.reserved = 0
    this.bytes = 0
    this.high = 0
    this.sessions = new Set()
    this.groups = new Set()
    this.log = new Log()
    this.trust = new Map()
    this.held = new Set()
    this.quarantined = new Set()
    this.probes = new Map()
    this.usedAttempts = new Set()
    this.usedAddresses = new Set()
  }
  // This method is only called by the local trusted picker. Values are synthetic aliases.
  review(raw, identity, held = false) {
    const h = host(raw)
    if (!identity || typeof identity !== 'string') reject()
    if (held) {
      this.held.add(identity)
      this.quarantined.add(h.address)
    }
    this.trust.set(key(h), identity)
    for (const [id, p] of this.probes) {
      if (!this.trusted(p.h, p.identity)) this.probes.delete(id)
    }
    for (const s of [...this.sessions])
      if (
        (key(s.h) === key(h) && s.id !== identity) ||
        this.held.has(s.id) ||
        this.quarantined.has(s.h.address)
      )
        s.finish('revoked', s.now)
  }
  trusted(h, identity) {
    return (
      !!identity &&
      this.trust.get(key(h)) === identity &&
      !this.held.has(identity) &&
      !this.quarantined.has(h.address)
    )
  }
  // A manually armed diagnostic can be attempted once in this broker lifetime.
  // Calling code must obtain this ticket BEFORE opening any network connection.
  arm(owner, raw, identity) {
    const h = host(raw)
    if (
      !owner ||
      typeof owner !== 'object' ||
      h.protocol !== 'rdp' ||
      !this.trusted(h, identity) ||
      this.usedAttempts.has(identity) ||
      this.usedAddresses.has(h.address)
    )
      reject()
    const ticket = Object.freeze({})
    this.probes.set(ticket, { h, identity, owner })
    this.usedAttempts.add(identity)
    this.usedAddresses.add(h.address)
    return ticket
  }
  activate(owner, ticket, proof, t) {
    const p = this.probes.get(ticket)
    if (!p || owner !== p.owner) reject()
    this.probes.delete(ticket)
    if (p.identity !== proof?.identity || proof.profile !== 'gdi-fixed')
      reject()
    const s = this.open(owner, 'desktop', p.h, proof, t, probeOpen)
    s.diagnostic = true
    s.fixed = true
    return s
  }
  hostFault(owner, source, t) {
    const p = this.probes.get(source)
    const s = this.sessions.has(source) ? source : null
    if (
      (p?.owner ?? s?.group.owner) !== owner ||
      (!p && !s) ||
      !Number.isFinite(t) ||
      t < 0
    )
      reject()
    const h = p?.h ?? s.h
    const identity = p?.identity ?? s.id
    this.held.add(identity)
    this.quarantined.add(h.address)
    for (const [id, q] of this.probes)
      if (!this.trusted(q.h, q.identity)) this.probes.delete(id)
    for (const other of [...this.sessions])
      if (!this.trusted(other.h, other.id))
        other.finish('hostFault', Math.max(other.now, t))
  }
  // owner and source must come from the main process. Never take them from a renderer payload.
  open(owner, source, raw, proof, t, channel) {
    if (
      !owner ||
      typeof owner !== 'object' ||
      source !== 'desktop' ||
      !Number.isFinite(t) ||
      t < 0
    )
      reject()
    const h = host(raw)
    if (
      !proof ||
      (h.protocol === 'rdp' &&
        channel !== probeOpen &&
        (this.usedAttempts.has(proof.identity) ||
          this.usedAddresses.has(h.address))) ||
      !this.trusted(h, proof.identity) ||
      (proof.mode === 'Apple33-1103' &&
        (!h.account || Buffer.byteLength(h.account) > 63)) ||
      proof.duplex !== true ||
      proof.authenticated !== true ||
      !['view', 'control'].includes(proof.rights) ||
      !(h.protocol === 'rdp'
        ? proof.mode === 'NLA-TLS'
        : ['X509-TLS', 'Apple33-1103'].includes(proof.mode))
    )
      reject()
    let group = [...this.groups].find(
      (g) =>
        g.owner === owner &&
        g.target === key(h) &&
        g.mode === proof.mode &&
        g.rights === proof.rights &&
        g.items.size < 4,
    )
    if (!group) {
      group = {
        owner,
        target: key(h),
        mode: proof.mode,
        rights: proof.rights,
        items: new Set(),
      }
      this.groups.add(group)
    }
    const s = new Session(this, h, proof.identity, group, t)
    this.sessions.add(s)
    group.items.add(s)
    return s
  }
  count(owner) {
    return [...this.sessions].filter((s) => s.group.owner === owner).length
  }
  crash(group, t) {
    if (this.groups.has(group))
      for (const s of [...group.items]) s.finish('crashed', t)
  }
  closeWindow(owner, t) {
    for (const [ticket, p] of this.probes)
      if (p.owner === owner) this.probes.delete(ticket)
    for (const s of [...this.sessions])
      if (s.group.owner === owner) s.finish('closed', t)
  }
}
class Session {
  state = 'awaitFrame'
  gen = 1
  frames = 0
  dropped = 0
  held = new Set()
  releases = 0
  pixels = null
  front = -1
  queued = -1
  flight = null
  sequence = -1
  shown = false
  software = false
  resize = null
  reservation = 0
  target = null
  fixed = false
  constructor(b, h, id, group, t) {
    Object.assign(this, { b, h, id, group, start: t, now: t, expiry: t + 8000 })
    b.log.add(this, 'open', t)
  }
  release(online) {
    if (online) this.releases += this.held.size
    this.held.clear()
  }
  clear() {
    this.b.reserved -= this.reservation
    this.reservation = 0
    this.resize = this.target = null
    this.gen++
    this.shown = false
    this.sequence = -1
    this.front = this.queued = -1
    this.flight = null
    if (this.pixels) {
      this.pixels.fill(0)
      this.b.bytes -= this.pixels.length
      this.pixels = null
    }
  }
  finish(reason, t) {
    if (this.state === 'closed') return false
    this.release(
      this.state === 'live' &&
        !['crashed', 'hostFault', 'disconnected', 'revoked'].includes(reason),
    )
    this.clear()
    this.state = 'closed'
    this.group.items.delete(this)
    this.b.sessions.delete(this)
    if (!this.group.items.size) this.b.groups.delete(this.group)
    this.b.log.add(this, reason, t)
    return false
  }
  tick(t) {
    if (!Number.isFinite(t) || t < this.now || this.state === 'closed')
      return false
    this.now = t
    if (this.resize && t >= this.resize.end) {
      if (t >= this.resize.end + 8000) return this.finish('timeout', t)
      this.rollback(this.resize.end)
    }
    if (t >= this.expiry) {
      if (this.diagnostic) {
        this.b.hostFault(this.group.owner, this, t)
        return false
      }
      return this.finish('timeout', t)
    }
    return true
  }
  // Called by the verified channel after caps checks. Not a window-size event.
  beginResize(gen, w, h, t) {
    if (
      !this.tick(t) ||
      gen !== this.gen ||
      this.fixed ||
      this.resize ||
      !['live', 'awaitSize'].includes(this.state) ||
      !validSize(w, h) ||
      (this.h.protocol === 'rdp' && (w < 200 || h < 200 || w % 2)) ||
      (this.width === w && this.height === h)
    )
      return false
    const bytes = w * h * 8
    const oldSize = this.pixels.length
    const need = Math.max(bytes, oldSize)
    if (this.b.bytes + this.b.reserved - oldSize + need > this.b.limit) {
      this.b.log.add(this, 'refused', t)
      return false
    }
    const from = { w: this.width, h: this.height }
    this.release(true)
    this.clear()
    this.reservation = need
    this.b.reserved += need
    this.resize = { from, end: t + 2000 }
    this.target = { w, h }
    this.state = 'awaitFrame'
    this.expiry = t + 2000
    this.b.log.add(this, 'resizing', t)
    return this.gen
  }
  rollback(t, reason = 'resizeTimeout') {
    const old = this.resize.from
    this.clear()
    this.target = old
    this.b.reserved += this.reservation = old.w * old.h * 8
    this.fixed = true
    this.state = 'awaitFrame'
    this.expiry = t + 8000
    this.b.log.add(this, reason, this.now)
  }
  refuseResize(ticket, t) {
    if (!this.tick(t) || ticket !== this.gen || !this.resize) return false
    this.rollback(t, 'refused')
    return true
  }
  transition(ticket, action, t) {
    if (ticket !== this.gen || !this.tick(t)) return false
    if (action === 'cancel') return this.finish('closed', t)
    if (action === 'revoke') return this.finish('revoked', t)
    if (this.diagnostic && ['lost', 'fallback'].includes(action)) {
      this.b.hostFault(this.group.owner, this, t)
      return false
    }
    if (ticket !== this.gen && action !== 'lost' && action !== 'hide')
      return false
    if (
      action === 'lost' &&
      ['live', 'awaitFrame', 'hidden', 'awaitSize'].includes(this.state)
    ) {
      // Inability to deliver key-up cannot be repaired by replaying held input.
      if (this.held.size || !this.frames) return this.finish('disconnected', t)
      this.wasHidden = this.state === 'hidden'
      this.clear()
      this.state = 'waiting'
      this.expiry = t + 12000
      this.b.log.add(this, 'disconnected', t)
      return true
    }
    if (this.state === 'waiting' && ['hide', 'show'].includes(action)) {
      this.wasHidden = action === 'hide'
      return true
    }
    if (
      action === 'hide' &&
      ['live', 'awaitFrame', 'awaitSize'].includes(this.state)
    ) {
      this.release(true)
      this.clear()
      this.state = 'hidden'
      this.expiry = Infinity
      this.b.log.add(this, 'hidden', t)
      return true
    }
    if (action === 'fallback' && ['live', 'awaitFrame'].includes(this.state)) {
      if (this.software) return this.finish('decoder', t)
      this.software = true
      this.release(true)
      this.clear()
      this.b.log.add(this, 'software', t)
    } else if (action === 'resume' && this.state === 'waiting') {
      // Existing verified channel only, never open a socket or replay credentials here.
      this.clear()
      this.b.log.add(this, 'recovered', t)
      if (this.wasHidden) {
        this.wasHidden = false
        this.state = 'hidden'
        this.expiry = Infinity
        return true
      }
    } else if (action === 'show' && this.state === 'hidden') this.clear()
    else return false
    this.state = 'awaitFrame'
    this.expiry = t + 8000
    return true
  }
  // Only accept complete decoded surfaces, not transport deltas or undecoded access units.
  offer(gen, seq, w, h, full, data, t) {
    if (
      !this.tick(t) ||
      gen !== this.gen ||
      !['live', 'awaitFrame', 'awaitSize'].includes(this.state) ||
      full !== true ||
      !Number.isSafeInteger(seq) ||
      seq <= this.sequence
    )
      return false
    if (!validSize(w, h) || !Buffer.isBuffer(data) || data.length !== w * h * 4)
      return this.finish('limit', t)
    if (this.diagnostic && (w !== 1136 || h !== 700)) {
      this.b.hostFault(this.group.owner, this, t)
      return false
    }
    if (this.target && (this.target.w !== w || this.target.h !== h))
      return false
    if (this.pixels && (w !== this.width || h !== this.height)) {
      if (this.state === 'live') {
        this.release(true)
        this.gen++
        this.flight = null
        this.queued = -1
        this.shown = false
        this.state = 'awaitSize'
        this.expiry = t + 8000
        this.sequence = -1
        this.b.log.add(this, 'unannounced', t)
      }
      return false
    }
    if (this.state === 'awaitSize') this.state = 'awaitFrame'
    const n = data.length
    if (!this.pixels) {
      if (
        this.b.bytes + this.b.reserved - this.reservation + 2 * n >
        this.b.limit
      )
        return this.finish('limit', t)
      this.pixels = Buffer.alloc(2 * n)
      const used = Math.min(this.reservation, 2 * n)
      this.reservation -= used
      this.b.reserved -= used
      this.b.bytes += 2 * n
      this.b.high = Math.max(this.b.high, this.b.bytes)
      this.width = w
      this.height = h
    }
    if (this.queued >= 0) this.dropped++
    // Staging only. A completed display owns its copy, never this borrowed slot.
    this.queued = this.flight?.index === 0 ? 1 : 0
    this.sequence = seq
    data.copy(this.pixels, this.queued * n)
    return true
  }
  take(t) {
    if (!this.tick(t) || this.queued < 0 || this.flight) return null
    this.flight = Object.freeze({
      gen: this.gen,
      seq: this.sequence,
      index: this.queued,
    })
    this.expiry = Math.min(this.expiry, t + 8000)
    this.queued = -1
    return this.flight
  }
  presented(ticket, t) {
    if (!ticket || !this.tick(t) || this.flight !== ticket) return false
    this.front = ticket.index
    this.flight = null
    this.frames++
    this.state = 'live'
    this.expiry = Infinity
    if (this.resize) this.b.log.add(this, 'resized', t)
    this.b.reserved -= this.reservation
    this.reservation = 0
    this.resize = this.target = null
    if (!this.shown) this.b.log.add(this, 'shown', t)
    this.shown = true
    return true
  }
  input(owner, gen, kind, code, t) {
    if (
      owner !== this.group.owner ||
      gen !== this.gen ||
      !this.tick(t) ||
      this.group.rights !== 'control' ||
      !this.shown ||
      this.state !== 'live'
    )
      return false
    if (kind === 'blur') {
      this.release(true)
      return true
    }
    if (
      !['keyDown', 'keyUp', 'buttonDown', 'buttonUp'].includes(kind) ||
      !Number.isInteger(code) ||
      code < 0 ||
      code > (kind.startsWith('key') ? 255 : 4)
    )
      return false
    const value = (kind.startsWith('key') ? 'k' : 'b') + code
    if (kind.endsWith('Down')) this.held.add(value)
    else if (!this.held.delete(value)) return false
    return true
  }
}
module.exports = { host, backup, restore, Broker }
