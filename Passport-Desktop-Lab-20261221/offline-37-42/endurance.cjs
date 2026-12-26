'use strict'
// Use the same three workloads as the previous 15-minute run and record sample times as they occur.
const { fork } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const duration = Number(process.argv[2] || 7200)
assert(Number.isInteger(duration) && duration >= 1 && duration <= 7200)
const scratch = path.resolve(process.argv[3])
const progress = path.join(scratch, 'progress.jsonl')
const children = []
const started = new Date().toISOString()
const tick = performance.now()
function sample(data) {
  fs.appendFileSync(
    progress,
    JSON.stringify({ ms: Math.round(performance.now() - tick), ...data }) +
      '\n',
  )
}
function run(index) {
  const c = fork(
    require.resolve('../offline-27-36/soak.cjs'),
    [String(duration), String(index)],
    {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    },
  )
  children.push(c)
  sample({ index, pid: c.pid })
  let result
  return new Promise((resolve, reject) => {
    c.on('message', (m) => {
      if (m.progress !== undefined) sample({ index, sec: m.progress })
      if (m.result) result = m.result
    })
    c.once('error', reject)
    c.once('exit', (code) => {
      if (code === 0 && result) resolve(result)
      else reject(Error('worker ' + index + ' exit ' + code))
    })
  })
}
async function main() {
  fs.writeFileSync(
    progress,
    JSON.stringify({ started, duration, parent: process.pid }) + '\n',
    { flag: 'wx' },
  )
  try {
    const runs = await Promise.all([0, 1, 2].map(run))
    const elapsedMs = Math.round(performance.now() - tick)
    const exited = children.filter((c) => c.exitCode === 0).length
    const ended = new Date().toISOString()
    assert(
      exited === 3 &&
        runs.every((r) => r.activeMs >= duration * 1000 && r.remaining === 0),
    )
    const result = { started, ended, duration, elapsedMs, exited, runs }
    fs.writeFileSync(
      path.join(scratch, 'endurance.json'),
      JSON.stringify(result) + '\n',
      { flag: 'wx' },
    )
    console.log({ started, ended, elapsedMs, exited })
  } finally {
    for (const c of children) if (c.exitCode === null && !c.killed) c.kill()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
