'use strict'
// Keep authentication in the private worker. Only pass a complete synthetic tile to noVNC.
const { execFileSync } = require('node:child_process')
const { chromium } = require('../../passport/node_modules/playwright')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { Broker } = require('../offline-19-23/broker.cjs')

async function main() {
  const temp = path.resolve(process.env.TEMP)
  const checks = JSON.parse(
    execFileSync(
      process.argv[2],
      ['-NoProfile', '-File', path.join(__dirname, 'apple.ps1')],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 },
    ),
  )
  const context = await chromium.launchPersistentContext(
    fs.mkdtempSync(path.join(temp, 'apple-lab-')),
    {
      channel: 'msedge',
      headless: true,
      offline: true,
      serviceWorkers: 'block',
      args: [
        '--disable-background-networking',
        '--disable-sync',
        '--disable-extensions',
        '--disable-component-update',
        '--disable-gpu',
        '--disable-breakpad',
        '--no-first-run',
      ],
    },
  )
  try {
    const p = context.pages()[0]
    const url = 'https://lab.invalid/'
    const unexpected = []
    await p.route('**/*', (route) => {
      const request = route.request().url(),
        file = request.slice(url.length)
      if (request === url)
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><canvas width="8" height="8"></canvas>',
        })
      if (request.startsWith(url) && /^core\/[\w/-]+\.js$/.test(file))
        return route.fulfill({
          contentType: 'application/javascript',
          path: path.join(temp, 'package', file),
        })
      unexpected.push(file)
      return route.abort()
    })
    await p.goto(url)
    const b = new Broker()
    const target = {
      protocol: 'vnc',
      address: 'fixture.invalid',
      account: 'lab-user',
    }
    const window = {}
    b.review(target, 'synthetic-peer')
    let rendered = 0,
      blocked = 0
    for (const r of checks) {
      if (!r.tile) {
        assert.notEqual(r.result, 'ok')
        blocked++
        continue
      }
      assert.equal(r.selected, 33)
      assert.equal(r.logins, 1)
      assert.equal(r.controls, 1)
      assert.equal(r.pixels, 1)
      const s = b.open(
        window,
        'desktop',
        target,
        {
          identity: 'synthetic-peer',
          mode: 'Apple33-1103',
          duplex: true,
          authenticated: true,
          rights: 'view',
        },
        0,
      )
      const bytes = Buffer.from(r.tile, 'base64')
      delete r.tile
      assert(s.offer(s.gen, 0, 8, 8, true, bytes, 1))
      bytes.fill(0)
      const ticket = s.take(2)
      const view = s.pixels.subarray(
        ticket.index * 256,
        (ticket.index + 1) * 256,
      )
      const exact = await p.evaluate(async (source) => {
        const { default: Display } = await import('/core/display.js')
        const { default: RawDecoder } = await import('/core/decoders/raw.js')
        const canvas = document.querySelector('canvas')
        canvas.width = 8
        canvas.height = 8
        const display = new Display(canvas)
        display.resize(8, 8)
        const decoder = new RawDecoder()
        // Typed receive queue only. No socket or insecure second RFB negotiation.
        const incoming = Uint8Array.from(source)
        let at = 0,
          available = 0
        const reader = {
          rQwait(_, size) {
            return at + size > available
          },
          rQshiftBytes(size) {
            const i = at
            at += size
            return incoming.subarray(i, at)
          },
        }
        for (let n = 0; n < 256; n += 7) {
          available = Math.min(n + 7, 256)
          const complete = decoder.decodeRect(0, 0, 8, 8, reader, display, 24)
          if (complete !== (available === 256)) throw Error('partial display')
        }
        display.flip()
        const ctx = canvas.getContext('2d'),
          img = ctx.getImageData(0, 0, 8, 8).data
        let matched = 0
        for (let i = 0; i < 64; i++)
          if (
            img[4 * i] === i &&
            img[4 * i + 1] === 50 + i &&
            img[4 * i + 2] === 210 - i &&
            img[4 * i + 3] === 255
          )
            matched++
        incoming.fill(0)
        ctx.clearRect(0, 0, 8, 8)
        return matched
      }, Array.from(view))
      assert.equal(exact, 64)
      assert(s.presented(ticket, 3))
      assert(!s.input(window, s.gen, 'keyDown', 7, 4))
      b.closeWindow(window, 5)
      assert(view.every((x) => x === 0))
      rendered++
    }
    assert.equal(b.bytes + b.reserved + b.count(window), 0)
    assert.deepEqual(unexpected, [])
    assert.equal(rendered, 7)
    assert.equal(blocked, 19)
    const baseline = await require('../offline-19-23/vnc.cjs')(context)
    console.log(
      JSON.stringify({
        engine: context.browser().version(),
        baseline,
        rendered,
        blocked,
        matchedPixels: 64 * rendered,
        externalPageRequests: unexpected.length,
        remaining: b.sessions.size,
        cases: checks.map(({ tile, ...rest }) => rest),
      }),
    )
  } finally {
    await context.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
