'use strict'
const { trial } = require('./pair.cjs')
const assert = require('node:assert/strict')
async function main() {
  const results = []
  for (const rtt of [40, 150, 250]) {
    for (const loss of [0, 0.01, 0.02, 0.05]) {
      const t = await trial({ link: { rtt, loss, seed: 175 }, rounds: 36 })
      const samples = t.timings.slice(1).sort((a, b) => a - b)
      const q = (p) => samples[Math.ceil(samples.length * p) - 1]
      const { lost, segments, retries } = t.traffic
      assert(
        t.traffic.connections === 1 &&
          t.result === 0 &&
          t.complete &&
          t.verified &&
          !t.early,
      )
      for (const name of [
        'down',
        'up',
        'unicodeDown',
        'unicodeUp',
        'press',
        'release',
        'moves',
        'echoes',
      ])
        assert.equal(t[name], 36)
      assert(retries === lost && (!loss || lost > 0))
      console.error(rtt, loss, lost, segments, q(0.5), q(0.95))
      results.push({
        rtt,
        loss,
        seed: 175,
        median: q(0.5),
        p95: q(0.95),
        max: q(1),
        samples,
        ...t.traffic,
        verified: t.echoes,
      })
    }
  }
  console.log(JSON.stringify({ rounds: 36, excludeWarmup: 1, results }))
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
