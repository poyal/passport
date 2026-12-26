'use strict'
const fs = require('node:fs')
const assert = require('node:assert/strict')
const path = require('node:path')
const { trial } = require('./pair.cjs')
const dir = process.env.TEMP
const duration = Number(process.argv[2] || 7200)
assert(Number.isInteger(duration) && duration >= 64 && duration <= 7200)
async function run() {
  const started = new Date().toISOString()
  const tick = performance.now()
  const progress = path.join(dir, 'connected.jsonl')
  fs.writeFileSync(
    progress,
    JSON.stringify({ started, duration, parent: process.pid }) + '\n',
    { flag: 'wx' },
  )
  const data = await trial({
    mode: 5,
    rounds: duration + 1,
    onEcho: (n) => {
      if ((n - 1) % 60 === 0 || n <= 3)
        fs.appendFileSync(
          progress,
          JSON.stringify({
            round: n,
            ms: Math.round(performance.now() - tick),
          }) + '\n',
        )
    },
  })
  const elapsedMs = Math.round(performance.now() - tick)
  const ended = new Date().toISOString()
  const result = { started, ended, duration, elapsedMs, ...data }
  fs.writeFileSync(
    path.join(dir, 'connected.json'),
    JSON.stringify(result) + '\n',
    { flag: 'wx' },
  )
  assert(
    elapsedMs >= duration * 1000 &&
      data.complete &&
      data.verified &&
      !data.early &&
      data.result === 0,
  )
  for (const k of [
    'submitted',
    'echoes',
    'down',
    'up',
    'unicodeDown',
    'unicodeUp',
    'moves',
    'press',
    'release',
  ])
    assert.equal(data[k], duration + 1, k)
  for (const name of ['client', 'server'])
    assert(data[name].length === Math.floor(duration / 60) + 1)
  console.log({ started, ended, elapsedMs, echoes: data.echoes })
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
