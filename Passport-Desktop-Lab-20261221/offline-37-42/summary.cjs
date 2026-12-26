'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path')
const file = (name) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, name + '.json'), 'utf8'))
const short = process.argv.includes('--short')
const round = (v) => Number(v.toFixed(2))
const mib = (b) => round(b / 1048576)
function q(a, p = 0.5) {
  assert(a.length)
  return [...a].sort((a, b) => a - b)[Math.ceil(a.length * p) - 1]
}
function series(items, key, n, scale = round) {
  const all = items.map((r) => r[key])
  const start = q(all.slice(4, n + 4)),
    end = q(all.slice(-n))
  return {
    start: scale(start),
    end: scale(end),
    delta: scale(end - start),
    peak: scale(Math.max(...all)),
  }
}
const report = {}
const video = file('video')
const sustained = file('sustained')
const rotating = file('switches')
assert(
  video.width === 3840 && video.height === 2160 && video.workloads.length === 2,
)
report.video = video.workloads.map(({ info, profile, tabs }, i) => {
  assert(profile.length === 6 && profile.every((r) => r.seen === 60))
  const modes = (mode) =>
    profile.filter((p) => p.mode === mode).map((p) => p.fps)
  const fps = (policy) =>
    tabs.filter((t) => !t.turns && t.policy === policy).map((t) => t.visibleFPS)
  const runs = rotating.workloads[i].tabs
  const long = sustained.workloads[i].tabs[0]
  assert(
    info.kind === sustained.workloads[i].info.kind &&
      long.strict &&
      long.frames === 1800,
  )
  for (const r of [...runs, long]) {
    assert(
      r.tabs === 12 &&
        r.held === 0 &&
        r.outdated === 0 &&
        r.peak <= 24 * 1048576 &&
        r.warm === r.replay,
    )
    assert.equal(r.shown + r.waiting + r.cancelled, r.frames)
  }
  assert(
    runs.length === 4 && runs.filter((t) => t.mode === 'history').length === 2,
  )
  const byMode = (mode) => runs.filter((r) => r.mode === mode)
  const maxSwitch = (mode) =>
    Math.max(...byMode(mode).map((t) => t.switching.max))
  return {
    kind: info.kind,
    decode: modes('decode'),
    direct: modes('direct'),
    copy: modes('copy'),
    both: fps('both'),
    visible: fps('visible'),
    park: fps('park'),
    waitMax: maxSwitch('park'),
    replayMax: maxSwitch('history'),
    strict: long,
  }
})
assert.equal(file('before').early, 1)
report.rdp = {}
for (const name of ['wire', 'gdi']) {
  const tests = file(name).cases
  assert.equal(tests.length, 16)
  for (const t of tests) {
    assert.equal(t.early, 0)
    for (const k of [
      'down',
      'up',
      'unicodeDown',
      'unicodeUp',
      'moves',
      'press',
      'release',
    ])
      assert.equal(t[k], t.echoes)
    if (t.name === 'wrongPin')
      assert(t.result === 22 && !t.verified && !t.echoes)
    else if (['silent', 'partial', 'interiorGap'].includes(t.name))
      assert(t.result === 20 && !t.echoes && !t.ready)
    else if (t.name === 'reset')
      assert(t.result === 25 && t.traffic.cut === 1 && t.submitted > t.echoes)
    else
      assert(
        t.result === 0 &&
          t.complete &&
          t.verified &&
          t.echoes === (t.options.rounds || 6),
      )
    if (t.traffic) assert.equal(t.traffic.connections, 1)
  }
  report.rdp[name] = {
    cases: tests.length,
    echoes: tests.reduce((n, t) => n + t.echoes, 0),
    stall: tests.filter((t) => t.options.link?.stall).map((t) => t.latency.max),
    reset: tests.find((t) => t.name === 'reset').echoes,
  }
}
const loss = file('loss').results
assert(
  loss.length === 12 &&
    loss.every(
      (r) => r.verified === 36 && r.connections === 1 && r.retries === r.lost,
    ),
)
report.loss = {
  cases: loss.length,
  verified: loss.reduce((s, r) => s + r.verified, 0),
  retries: loss.reduce((s, r) => s + r.lost, 0),
  max: Math.max(...loss.map((r) => r.max)),
}
const g = file('gate')
for (const k of ['VM', 'LOOPBACK_TEST'])
  assert(g[k].cases === 65536 && g[k].accepted === 1 && g[k].deadline)
const { stock, review } = file('distribution')
assert(
  review.entryMatches &&
    review.roundTrip &&
    review.rejectsInjectedFiles &&
    review.rejectsHashMismatch &&
    review.requiresSourceNotice,
)
assert.equal(review.files.length, 5)
assert(
  !stock.gdi.mediaFoundationCompiled && stock.video.mediaFoundationCompiled,
)
assert(
  !Object.keys(review.manifest).some((s) => /\.(exe|pem|pdb|key)$/i.test(s)),
)
const iso = file('isolation').runs
assert(
  iso.length === 3 &&
    iso.every(
      (r) =>
        r.stopped.stopped &&
        r.stopped.peerExited &&
        r.other === 32 &&
        r.replacement === 6 &&
        r.otherConnections === 1,
    ),
)
report.distribution = {
  bytes: review.bytes,
  compressed: review.compressed,
  count: review.count,
  isolated: iso.length,
}
if (!short) {
  const lab = file('endurance'),
    link = file('connected')
  assert(lab.exited === 3 && lab.runs.length === 3)
  for (const test of [lab, link]) {
    assert(test.elapsedMs >= 7200000 && test.duration === 7200)
    assert(
      Math.abs(
        Date.parse(test.ended) - Date.parse(test.started) - test.elapsedMs,
      ) < 60000,
    )
  }
  const sum = (k) => lab.runs.reduce((n, r) => n + r[k], 0)
  const runs = lab.runs.map((r) => {
    assert(
      r.activeMs >= 7200000 &&
        r.remaining === 0 &&
        r.stats.length >= 480 &&
        r.merged >= 0,
    )
    assert(r.stats.every((s) => s.held === r.stats[0].held && s.active === 4))
    const previous = [{ sec: 0 }, ...r.stats.slice(0, -1)]
    return {
      width: r.w,
      rate: round((r.frames * 1000) / r.activeMs),
      frames: r.frames,
      late: r.late,
      samples: r.stats.length,
      maxGap: Math.max(...r.stats.map((s, i) => s.sec - previous[i].sec)),
      rss: series(r.stats, 'rss', 40, mib),
      heap: series(r.stats, 'heap', 40, mib),
      held: mib(r.stats[0].held),
      peak: mib(r.peak),
      resources: [...new Set(r.stats.map((s) => s.resources))],
    }
  })
  report.endurance = {
    started: lab.started,
    ended: lab.ended,
    seconds: round(lab.elapsedMs / 1000),
    exited: lab.exited,
    total: sum('frames') + sum('side'),
    foreground: sum('frames'),
    background: sum('side'),
    merged: sum('merged'),
    switches: sum('switches'),
    late: sum('late'),
    runs,
  }
  assert(
    link.complete &&
      link.result === 0 &&
      !link.early &&
      link.verified &&
      link.timings.length === 7201,
  )
  for (const k of [
    'submitted',
    'echoes',
    'down',
    'up',
    'unicodeDown',
    'unicodeUp',
    'press',
    'release',
    'moves',
  ])
    assert.equal(link[k], 7201, k)
  const health = (items) => {
    assert(
      items.length === 121 && items.every((s, i) => s.round === i * 60 + 1),
    )
    return {
      samples: items.length,
      rss: series(items, 'rss', 10, mib),
      private: series(items, 'privateBytes', 10, mib),
      handles: series(items, 'handles', 10),
    }
  }
  report.connected = {
    started: link.started,
    ended: link.ended,
    seconds: round(link.elapsedMs / 1000),
    echoes: link.echoes,
    client: health(link.client),
    peer: health(link.server),
    latency: {
      median: q(link.timings),
      p95: q(link.timings, 0.95),
      max: Math.max(...link.timings),
    },
    warnings: link.warnings,
  }
}
console.log(JSON.stringify(report, null, 2))
