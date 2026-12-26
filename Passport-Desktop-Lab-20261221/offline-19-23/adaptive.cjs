'use strict'
// Advisory targets for one server-approved display. Never change the OS or open a connection.
const assert = require('node:assert/strict')
const levels = [720, 1080, 2160]
class Governor {
  constructor(allowed, mbps, initialHeight = 2160) {
    if (!levels.includes(initialHeight) || !Number.isFinite(mbps) || mbps <= 0)
      throw new RangeError('display settings')
    this.ok = allowed
    this.rate = mbps
    this.current = levels.indexOf(initialHeight)
    this.busy = 0
    this.quiet = 0
    this.until = 0
    this.last = -Infinity
    this.pending = null
  }
  sample(t, { p95, mbps, depth }, visible = true) {
    if (
      !this.ok ||
      ![t, p95, mbps, depth].every(Number.isFinite) ||
      Math.min(t, p95, mbps, depth) < 0 ||
      t <= this.last
    )
      return null
    if (t - this.last > 1500 || !visible) this.busy = this.quiet = 0
    if (this.pending && t >= this.pending.expiry) {
      this.ok = false
      this.pending = null
      return null
    }
    if (t - this.last < 900) return null
    this.last = t
    if (!visible || this.pending || this.until > t) return null
    const slow = p95 > 1000 / 30 || mbps > this.rate || depth >= 2
    const stable = p95 < 20 && mbps < this.rate * 0.65 && depth === 0
    this.busy = slow ? this.busy + 1 : 0
    this.quiet = stable ? this.quiet + 1 : 0
    const delta = this.busy >= 3 ? -1 : this.quiet >= 10 ? 1 : 0
    const level = this.current + delta
    if (!delta || level < 0 || level >= levels.length) return null
    this.busy = this.quiet = 0
    this.pending = { level, expiry: t + 2000, issued: false }
    return levels[level]
  }
  // A proposal can sit in the layout debounce queue. The server budget starts on send.
  submitted(t, width, height) {
    const p = this.pending
    if (
      !p ||
      p.issued ||
      !Number.isFinite(t) ||
      t < this.last ||
      t >= p.expiry ||
      height !== levels[p.level] ||
      width !== (height * 16) / 9
    )
      return false
    p.expiry = t + 2000
    p.issued = true
    this.last = t
    return true
  }
  cancel(t) {
    if (!this.pending || !Number.isFinite(t) || t < this.last) return false
    this.pending = null
    this.until = t + 5000
    this.last = t
    return true
  }
  presented(t, height, width = (height * 16) / 9) {
    const p = this.pending
    if (!this.ok || !p || !Number.isFinite(t) || t < this.last) return false
    if (t >= p.expiry) {
      this.ok = false
      this.pending = null
      return false
    }
    if (!p.issued || levels[p.level] !== height || width !== (height * 16) / 9)
      return false
    this.current = p.level
    this.pending = null
    this.until = t + 5000
    this.last = t
    return true
  }
}
if (require.main === module) {
  const media = JSON.parse(
    require('node:fs')
      .readFileSync(process.argv[2], 'utf8')
      .replace(/^\uFEFF/, ''),
  )
  const trace = (h) => {
    const run = media.runs.find((r) => r.h === h)
    return {
      p95: run.scheduledReadbackMs.p95,
      mbps: (run.scheduledPayloadPeakBytes[1000] * 8) / 1e6,
      depth: 0,
    }
  }
  const overloaded = { p95: 45, mbps: 17, depth: 2 },
    quiet = { p95: 12, mbps: 5, depth: 0 }
  const g = new Governor(true, 15)
  const result = []
  for (let second = 0; second < 40; second++) {
    const time = second * 1000
    const sample = second < 12 ? overloaded : quiet
    const target = g.sample(time, sample)
    if (target) {
      result.push([second, target])
      assert(!g.presented(time, target))
      assert(g.submitted(time, (target * 16) / 9, target))
      assert(!g.presented(time + 10, 900))
      assert(g.presented(time + 50, target))
    }
  }
  assert.deepEqual(result, [
    [2, 1080],
    [10, 720],
    [25, 1080],
  ])
  const last = g.sample(40000, quiet)
  assert.equal(last, 2160)
  assert(g.submitted(40000, 3840, 2160))
  assert(g.presented(40050, last))
  result.push([40, last])
  const guard = new Governor(true, 15)
  const fixed = new Governor(false, 15)
  for (let i = 0; i < 500; i++) {
    assert.equal(guard.sample(1000 * i, i % 2 ? quiet : overloaded), null)
    assert.equal(fixed.sample(1000 * i, overloaded), null)
  }
  const stop = new Governor(true, 15)
  for (let i = 0; i < 3; i++) stop.sample(i * 1000, overloaded)
  assert(stop.submitted(2000, 1920, 1080))
  assert(!stop.presented(4000, 1080) && !stop.ok && stop.current === 2)
  const replay = new Governor(true, 15)
  const sample = trace(2160)
  for (let i = 0; i < 3; i++) replay.sample(i * 1000, sample)
  const replayTarget = replay.pending ? levels[replay.pending.level] : null
  assert.equal(
    replayTarget,
    sample.p95 > 1000 / 30 || sample.mbps > 15 ? 1080 : null,
  )
  console.log(
    JSON.stringify({
      source: 'synthetic and repeated aggregate',
      ceilingMbps: 15,
      replaySample: sample,
      replayTarget,
      scriptedTransitions: result,
      alternatingSamples: 500,
      oscillations: 0,
      unconfirmedSwitches: 0,
    }),
  )
}
module.exports = Governor
