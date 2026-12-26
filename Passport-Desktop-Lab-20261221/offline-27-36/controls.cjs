'use strict'
const assert = require('node:assert/strict')
const { Broker } = require('../offline-19-23/broker.cjs')
const { Input, project } = require('./input.cjs')
const layout = [
  { x: -1920, y: 0, w: 1920, h: 1080 },
  { x: 0, y: 0, w: 3840, h: 2160 },
  { x: 0, y: -1200, w: 1920, h: 1200 },
]
let points = 0,
  blocked = 0
for (const dpi of [1, 1.25, 1.5, 1.75, 2, 2.5]) {
  const view = { x: 11, y: 17, w: 1440 / dpi, h: 900 / dpi }
  for (const index of [-1, 0, 1, 2]) {
    const m =
      index === -1 ? { x: -1920, y: -1200, w: 5760, h: 3360 } : layout[index]
    const k = Math.min(view.w / m.w, view.h / m.h)
    for (let i = 0; i < layout.length; i++) {
      if (index !== -1 && index !== i) continue
      const s = layout[i]
      for (let u = 0; u <= 10; u++)
        for (let v = 0; v <= 10; v++) {
          const x = s.x + Math.round(((s.w - 1) * u) / 10),
            y = s.y + Math.round(((s.h - 1) * v) / 10)
          const q = project(
            layout,
            view,
            view.x + (view.w - m.w * k) / 2 + (x - m.x + 0.5) * k,
            view.y + (view.h - m.h * k) / 2 + (y - m.y + 0.5) * k,
            index,
          )
          assert.deepEqual(q, { monitor: i, x, y })
          points++
        }
    }
    assert(!project(layout, view, 0, 0, index))
    blocked++
  }
}
const view = { x: 0, y: 0, w: 5760, h: 3360 }
assert(!project(layout, view, 10, 10))
assert(!project(layout, view, 1920 + 3000, 700))
assert(!project([layout[0], layout[0]], view, 2880, 1680))
let events = 0,
  attempts = 0
for (const protocol of ['rdp', 'vnc']) {
  const owner = {},
    b = new Broker(),
    h = { address: 'input.invalid', protocol, account: 'sample' }
  b.review(h, 'peer')
  const s = b.open(
    owner,
    'desktop',
    h,
    {
      identity: 'peer',
      mode: protocol === 'rdp' ? 'NLA-TLS' : 'X509-TLS',
      duplex: true,
      authenticated: true,
      rights: 'control',
    },
    0,
  )
  const send = [],
    i = new Input(s, owner, layout, view, (e) => send.push(e))
  let t = 1
  const event = (kind, args = {}) => {
    attempts++
    return i.event({ kind, ...args }, t++)
  }
  assert(!event('compose', { id: 0 }))
  assert(
    s.offer(s.gen, 0, 320, 240, true, Buffer.alloc(320 * 240 * 4), t) &&
      s.presented(s.take(t), t),
  )
  assert(event('compose', { id: 1 }) && !event('keyDown', { code: 65 }))
  assert(event('commit', { id: 1, text: '한글 가각😀' }))
  assert(
    !event('commit', { id: 1, text: '한글 가각😀' }) &&
      !event('compose', { id: 1 }),
  )
  assert(
    event('compose', { id: 2 }) &&
      event('cancel', { id: 2 }) &&
      !event('commit', { id: 2, text: '취소' }),
  )
  assert.equal(send.filter((e) => e.kind === 'unicode').length, 1)
  assert.equal(send[0].text, '한글 가각😀')
  for (const codes of [
    [17, 67],
    [91, 86],
    [18, 9],
    [16, 112],
    [17, 16, 27],
    [13],
    [8],
    [46],
    [35],
    [36],
    [37],
    [40],
    [123],
  ]) {
    const start = send.length
    for (const code of codes) assert(event('keyDown', { code }))
    for (const code of [...codes].reverse()) assert(event('keyUp', { code }))
    assert.deepEqual(
      send.slice(start).map((e) => e.code),
      [...codes, ...codes.slice().reverse()],
    )
  }
  const pt = { x: 100, y: 1300 }
  assert(event('buttonDown', { ...pt, code: 1 }))
  assert(event('move', { x: 2000, y: 1500 }))
  assert(event('buttonUp', { x: -100, y: -100, code: 1 }))
  assert.equal(send.at(-1).point.monitor, 1)
  for (let n = 0; n < 4; n++) assert(event('wheel', { ...pt, delta: 30 }))
  assert.equal(send.at(-1).steps, 1)
  assert(event('wheel', { ...pt, delta: -240 }) && send.at(-1).steps === -2)
  assert(
    event('buttonDown', { ...pt, code: 2 }) && event('keyDown', { code: 17 }),
  )
  assert(event('switch', { index: 2 }))
  assert.equal(s.held.size, 0)
  assert.equal(send.at(-1).kind, 'keyUp')
  assert(event('move', { x: 2880, y: 1680 }))
  assert.equal(send.at(-1).point.monitor, 2)
  for (const k of [
    'paste',
    'copy',
    'clipboard',
    'file',
    'shell',
    'sendPassword',
    'raw',
  ])
    assert(!event(k))
  assert(
    event('compose', { id: 3 }) &&
      event('blur') &&
      !event('commit', { id: 3, text: '취소' }),
  )
  assert(s.transition(s.gen, 'hide', t++))
  assert(s.transition(s.gen, 'show', t++))
  assert(
    s.offer(s.gen, 1, 320, 240, true, Buffer.alloc(320 * 240 * 4), t) &&
      s.presented(s.take(t), t),
  )
  assert(!event('keyDown', { code: 65 }))
  events += send.length
  b.closeWindow(owner, t)
  assert(!b.count(owner) && !b.bytes)
}
console.log(
  JSON.stringify({
    points,
    blocked,
    attempts,
    events,
    layouts: 4,
    scales: 6,
    protocols: 2,
    clipboardSent: 0,
  }),
)
