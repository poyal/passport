'use strict'
const assert = require('node:assert/strict')
const { trial } = require('./pair.cjs')
async function main() {
  const runs = []
  for (let i = 0; i < 3; i++) {
    let confirm,
      settled = false
    const ready = new Promise((r) => (confirm = r))
    const watch = trial({
      rounds: 32,
      link: { rtt: 50 },
      onEcho: (n) => {
        if (n === 2) confirm(true)
      },
    }).finally(() => {
      settled = true
      confirm(false)
    })
    try {
      assert(await ready)
      const stopped = await trial({ rounds: 18, link: { rtt: 40 }, stopAt: 4 })
      assert(
        !settled &&
          stopped.stopped &&
          stopped.peerExited &&
          stopped.echoes === 4,
      )
      const fresh = await trial({ rounds: 6 })
      const intact = await watch
      for (const check of [intact, fresh])
        assert(
          check.complete &&
            check.verified &&
            !check.early &&
            check.result === 0 &&
            check.echoes === check.press &&
            check.echoes === check.unicodeDown,
        )
      assert(intact.echoes === 32 && fresh.echoes === 6)
      runs.push({
        stopped,
        other: intact.echoes,
        replacement: fresh.echoes,
        otherConnections: intact.traffic.connections,
      })
    } finally {
      await watch
    }
  }
  console.log(JSON.stringify({ runs }))
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
