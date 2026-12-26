'use strict'
const { trial } = require('./pair.cjs')
const assert = require('node:assert/strict')
const inputs = [
  'down',
  'up',
  'unicodeDown',
  'unicodeUp',
  'moves',
  'press',
  'release',
]
const quantile = (list, p) =>
  [...list].sort((a, b) => a - b)[Math.ceil(list.length * p) - 1]
async function run() {
  const cases = []
  const plan = [
    ['direct', { rounds: 24 }],
    ['gapThenFilled', { mode: 4 }],
    ['silent', { mode: 1 }],
    ['partial', { mode: 2 }],
    ['interiorGap', { mode: 3 }],
    ['wrongPin', { cert: 'other' }],
    ['noDelay', { rounds: 16, link: {} }],
    ['rtt40', { rounds: 16, link: { rtt: 40 } }],
    ['rtt150', { rounds: 12, link: { rtt: 150 } }],
    ['rtt250', { rounds: 12, link: { rtt: 250 } }],
    ['orderedRetry', { rounds: 16, link: { rtt: 95, retryEvery: 7 } }],
    ...[250, 1500, 4000].map((stall) => [
      'stall' + stall,
      { rounds: 8, link: { rtt: 40, stall } },
    ]),
    ['reset', { rounds: 10, link: { rtt: 50, cut: true } }],
    ['fresh', { rounds: 8, link: { rtt: 50 } }],
  ]
  for (const [name, options] of plan) {
    const t = await trial(options)
    const ms = t.timings
    const latency = ms.length
      ? {
          median: quantile(ms, 0.5),
          p95: quantile(ms, 0.95),
          max: Math.max(...ms),
        }
      : null
    console.error(
      name,
      t.result,
      t.echoes,
      t.traffic?.stalls,
      t.traffic?.cut,
      latency?.max,
    )
    assert.equal(t.early, 0)
    if (options.link) assert.equal(t.traffic.connections, 1)
    if ([1, 2, 3].includes(options.mode) || name === 'wrongPin') {
      assert.equal(t.result, name === 'wrongPin' ? 22 : 20)
      assert(!t.ready && !t.submitted && !t.complete && !t.echoes)
      assert.equal(t.verified, Number(name !== 'wrongPin'))
    } else {
      assert(t.complete && t.verified && t.activated && t.ready)
      assert.equal(t.stripes, options.mode === 4 ? 60 : 59)
      if (name === 'reset') {
        assert.equal(t.result, 25)
        assert(t.traffic.cut === 1 && t.echoes >= 2 && t.echoes < t.submitted)
      } else {
        assert.equal(t.result, 0)
        assert.equal(t.echoes, options.rounds || 6)
        if (options.link?.stall)
          assert(
            t.traffic.stalls === 1 && latency.max >= options.link.stall - 5,
          )
        if (options.link?.retryEvery) assert(t.traffic.retries > 0)
      }
    }
    for (const k of inputs) assert.equal(t[k], t.echoes, k)
    cases.push({ name, options, latency, ...t })
  }
  console.log(JSON.stringify({ cases }))
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
