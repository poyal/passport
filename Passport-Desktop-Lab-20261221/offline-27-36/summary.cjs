'use strict'
const assert = require('node:assert/strict')
const soak = require('./soak.json')
const matrix = require('./network.json')
const controls = require('./controls.json'),
  privacy = require('./privacy.json')
const { results, bundled } = require('./installed.json')
const parallel = require('./parallel.json')
const inventory = require('./bundle.json')
assert(
  bundled &&
    results.length === 2 &&
    results.every((x) => x.frames === 18 && x.received > 256 && x.sent === 19),
)
assert.equal(
  parallel.trials.reduce((s, x) => s + x.total, 0),
  288,
)
assert(
  inventory.roundTrip &&
    inventory.artifacts.length === 11 &&
    inventory.disabledChannels === 8,
)
assert(
  controls.points === 4356 &&
    controls.clipboardSent === 0 &&
    privacy.priorHostBlocked &&
    privacy.aliasBlocked &&
    privacy.canaryFound === false,
)
assert(
  privacy.beforeActivationBlocked &&
    privacy.writeFailureDenied &&
    privacy.restartedProcesses === 4,
)
assert(
  matrix.rows.length === 108 &&
    matrix.rows.every((row) =>
      ['original', 'bounded', 'adapted'].every((k) => row[k].exact),
    ),
)
assert(
  matrix.rows.every(
    ({ original, bounded, adapted }) =>
      bounded.restoreMs < original.restoreMs &&
      adapted.restoreMs < original.restoreMs,
  ),
)
assert(soak.exited === 3 && soak.duration >= 900)
const sum = (k) => soak.runs.reduce((s, x) => s + x[k], 0)
const mib = (x) => Math.round((x / 1048576) * 10) / 10
const samples = soak.runs.map((r) => {
  assert.equal(r.remaining, 0)
  assert(r.activeMs >= 900000 && r.stats.length >= 60)
  assert(r.stats.every((s) => s.active === 4 && s.held === r.stats[0].held))
  const median = (arr) => arr.sort((a, b) => a - b)[Math.floor(arr.length / 2)]
  const minutes = r.stats.map((s) => s.rss)
  const first = median(minutes.slice(4, 12)),
    last = median(minutes.slice(-8))
  return {
    width: r.w,
    fps: +((r.frames * 1000) / r.activeMs).toFixed(2),
    earlyMiB: mib(first),
    lateMiB: mib(last),
    deltaMiB: mib(last - first),
    peakMiB: mib(r.peak),
    resources: [...new Set(r.stats.map((s) => s.resources))],
    heldMiB: mib(r.stats[0].held),
  }
})
console.log(
  JSON.stringify({
    seconds: soak.duration,
    frames: sum('frames'),
    side: sum('side'),
    total: sum('frames') + sum('side'),
    switches: sum('switches'),
    merged: sum('merged'),
    late: sum('late'),
    bytes: sum('bytes'),
    exited: soak.exited,
    remaining: sum('remaining'),
    samples,
  }),
)
