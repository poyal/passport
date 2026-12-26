'use strict'
const { chromium } = require('../../passport/node_modules/playwright')
const path = require('node:path'),
  fs = require('node:fs')
module.exports = async (fn) => {
  const dir = fs.mkdtempSync(path.join(process.env.TEMP, 'lab-view-'))
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: 'msedge',
    offline: true,
    headless: true,
    serviceWorkers: 'block',
    args: [
      '--disable-extensions',
      '--disable-sync',
      '--disable-component-update',
      '--disable-background-networking',
      '--disable-breakpad',
      '--no-first-run',
      '--disable-gpu',
      '--disable-accelerated-video-decode',
      '--disable-accelerated-video-encode',
    ],
  })
  try {
    const page = ctx.pages()[0],
      origin = 'https://render.invalid/',
      payloads = new Map()
    const blocked = []
    await page.route('**/*', (route) => {
      const url = route.request().url(),
        f = url.slice(origin.length)
      if (url === origin)
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><canvas></canvas>',
        })
      if (url === origin + 'viewer.mjs')
        return route.fulfill({
          contentType: 'application/javascript',
          path: path.join(process.env.TEMP, 'installed', 'viewer.mjs'),
        })
      if (url.startsWith(origin) && /^core\/[\w/-]+\.js$/.test(f))
        return route.fulfill({
          contentType: 'application/javascript',
          path: path.join(process.env.TEMP, 'package', f),
        })
      if (url.startsWith(origin) && payloads.has(f))
        return route.fulfill({
          contentType: 'application/octet-stream',
          headers: { 'Cache-Control': 'no-store' },
          body: payloads.get(f),
        })
      blocked.push(f)
      return route.abort()
    })
    await page.goto(origin)
    const result = await fn(page, payloads)
    if (blocked.length) throw Error('external resource')
    console.log(JSON.stringify({ engine: ctx.browser().version(), ...result }))
  } finally {
    await ctx.close()
  }
}
