// Load the verified upstream modules through intercepted requests only. No network server.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
module.exports = async function check(context) {
  const page = await context.newPage()
  const origin = 'https://lab.invalid/'
  const blocked = []
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (url === origin)
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><body></body>',
      })
    const file = url.slice(origin.length)
    if (url.startsWith(origin) && /^(core|vendor)\/[\w/-]+\.js$/.test(file)) {
      const src = path.resolve(process.env.TEMP, 'package', file)
      if (fs.existsSync(src))
        return route.fulfill({
          contentType: 'application/javascript',
          path: src,
        })
    }
    blocked.push(file)
    return route.abort()
  })
  await page.goto(origin)
  const result = await page.evaluate(async () => {
    const { default: RFB } = await import('/core/rfb.js')
    const tick = () => new Promise((r) => setTimeout(r, 15))
    function session() {
      const target = document.createElement('div')
      document.body.appendChild(target)
      const sent = [],
        events = []
      const ch = {
        binaryType: 'arraybuffer',
        readyState: 'open',
        protocol: 'binary',
        onerror: null,
        onmessage: null,
        onopen: null,
        onclose: null,
        send(data) {
          sent.push(Array.from(data))
        },
        close() {
          this.readyState = 'closed'
          queueMicrotask(() => this.onclose?.({ code: 1000, wasClean: true }))
        },
      }
      const client = new RFB(target, ch, { shared: true })
      for (const name of [
        'connect',
        'disconnect',
        'credentialsrequired',
        'securityfailure',
      ])
        client.addEventListener(name, () => events.push(name))
      const feed = (data) =>
        ch.onmessage({ data: Uint8Array.from(data).buffer })
      feed(new TextEncoder().encode('RFB 003.008\n'))
      return { target, feed, client, sent, events, ch }
    }
    // Type 33 alone is a separate compatibility check. Never submit credentials.
    const apple = session()
    apple.feed([1, 33])
    await tick()
    const type33 = {
      events: apple.events,
      afterVersion: apple.sent.slice(1).length,
      closed: apple.ch.readyState === 'closed',
    }
    apple.client.disconnect()
    const legacy = session()
    legacy.feed([1, 30])
    await tick()
    const type30 = legacy.sent[1]?.[0]
    legacy.client.disconnect()
    const mixed = session()
    mixed.feed([2, 33, 30])
    await tick()
    const offered33Then30 = mixed.sent[1]?.[0]
    mixed.client.disconnect()
    // None is confined to a virtual stream with static synthetic pixels.
    const s = session()
    s.feed([1, 1])
    s.feed([0, 0, 0, 0])
    const W = 64,
      H = 32
    s.feed([
      0,
      W,
      0,
      H,
      32,
      24,
      0,
      1,
      0,
      255,
      0,
      255,
      0,
      255,
      0,
      8,
      16,
      0,
      0,
      0,
      0,
      0,
      0,
      1,
      88,
    ])
    await tick()
    const canvas = s.target.querySelector('canvas')
    const ctx = canvas.getContext('2d')
    let complete = 0
    for (let n = 0; n < 30; n++) {
      const data = [0, 0, 0, 1, 0, 0, 0, 0, 0, W, 0, H, 0, 0, 0, 0]
      for (let i = 0; i < W * H; i++) data.push(12 + n, 90, 200, 0)
      for (let i = 0; i < data.length; i += 173) s.feed(data.slice(i, i + 173))
      await new Promise((r) => requestAnimationFrame(r))
      const img = ctx.getImageData(0, 0, W, H).data
      if (img.every((v, i) => v === [12 + n, 90, 200, 255][i % 4])) complete++
    }
    const offset = s.sent.length
    s.client.viewOnly = true
    s.client.sendKey(97, 'KeyA')
    const blocked = s.sent.slice(offset).filter((b) => b[0] === 4).length === 0
    s.client.viewOnly = false
    s.client.sendKey(97, 'KeyA')
    const keys = s.sent
      .slice(offset)
      .filter((b) => b[0] === 4)
      .map((b) => b[1])
    s.client.disconnect()
    await tick()
    return {
      type33,
      type30,
      offered33Then30,
      complete,
      blocked,
      keys,
      events: s.events,
      closed: s.ch.readyState === 'closed',
    }
  })
  await page.close()
  assert.deepEqual(blocked, [])
  assert.deepEqual(
    result,
    {
      type33: { events: ['disconnect'], afterVersion: 0, closed: true },
      type30: 30,
      offered33Then30: 30,
      complete: 30,
      blocked: true,
      keys: [1, 0],
      events: ['connect', 'disconnect'],
      closed: true,
    },
    JSON.stringify(result),
  )
  return result
}
