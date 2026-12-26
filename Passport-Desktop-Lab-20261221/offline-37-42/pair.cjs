'use strict'
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { bridge } = require('./delay.cjs')
const dir = path.resolve(process.env.TEMP)
const profile = path.join(dir, 'pair-profile')
fs.mkdirSync(profile, { recursive: true })
const env = {
  ...process.env,
  USERPROFILE: profile,
  HOME: profile,
  APPDATA: profile,
  LOCALAPPDATA: profile,
  XDG_CONFIG_HOME: profile,
  XDG_CACHE_HOME: profile,
  WLOG_LEVEL: 'WARN',
}
function launch(name, args, observe = () => {}, timeout = 30000) {
  const p = spawn(
    path.join(dir, 'installed', name + '.exe'),
    args.map(String),
    { env, cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let out = '',
    err = '',
    pending = ''
  p.stdout.setEncoding('utf8')
  p.stdout.on('data', (chunk) => {
    out += chunk
    const lines = (pending + chunk).split(/\r?\n/)
    pending = lines.pop()
    for (const l of lines) observe(l)
  })
  p.stderr.on('data', (b) => (err += b.toString()))
  const exited = once(p, 'close').then(([code]) => ({ code, out, err }))
  const timer = setTimeout(() => p.kill(), timeout)
  p.once('close', () => clearTimeout(timer))
  return { p, exited }
}
async function trial({
  mode = 0,
  cert = 'lab',
  rounds = 6,
  link = null,
  debug = false,
  onEcho = null,
  stopAt = 0,
} = {}) {
  let resolvePort
  const announced = new Promise((resolve) => (resolvePort = resolve))
  const timeout = mode === 5 ? (rounds + 45) * 1000 : 30000
  const server = launch(
    'peer',
    [mode],
    (l) => {
      const m = l.match(/^LAB_PORT (\d+)$/)
      if (m) resolvePort(+m[1])
    },
    timeout,
  )
  let relay, client
  try {
    let port = await Promise.race([announced, server.exited.then(() => 0)])
    if (!port) throw Error('peer start ' + JSON.stringify(await server.exited))
    if (link) {
      relay = await bridge(port, link)
      port = relay.port
    }
    client = launch(
      'client',
      [port, rounds, cert + '.pem'],
      (line) => {
        if (line.startsWith('LAB_FIRST ')) relay?.enable()
        if (line.startsWith('LAB_ECHO ')) {
          const n = +line.split(' ')[1]
          relay?.echo(n)
          onEcho?.(n)
          if (n === stopAt) client.p.kill()
        }
      },
      timeout,
    )
    const [a, b] = await Promise.all([client.exited, server.exited])
    if (debug) console.error(a, b)
    if (stopAt) {
      assert(client.p.killed && b.code === 0)
      assert(!a.out.includes('LAB_CLIENT '))
      return {
        stopped: true,
        peerExited: true,
        echoes: (a.out.match(/LAB_ECHO /g) || []).length,
      }
    }
    assert.equal(a.code, 0, 'client')
    assert.equal(b.code, 0, 'server')
    const read = (s, label) =>
      s
        .split(/\r?\n/)
        .find((x) => x.startsWith(label + ' '))
        ?.split(' ')
        .slice(1)
        .map(Number)
    const [
      result,
      complete,
      submitted,
      echoes,
      invalid,
      ready,
      early,
      verified,
    ] = read(a.out, 'LAB_CLIENT')
    const [
      stripes,
      down,
      up,
      unicodeDown,
      unicodeUp,
      moves,
      press,
      release,
      bad,
      activated,
    ] = read(b.out, 'LAB_RESULT')
    const timings = [...a.out.matchAll(/LAB_ECHO (\d+) ([\d.]+)/g)].map(
      (m) => +m[2],
    )
    assert.equal(timings.length, echoes)
    assert(!invalid && !bad)
    const warnings = {
      experimentalMF: /WITH_MEDIA_FOUNDATION=ON/.test(a.err),
      ntlmUnavailable: /NTLM support not available/.test(a.err),
      peerNtlmUnavailable: /NTLM support not available/.test(b.err),
      configMissing: /ConfigPath missing/.test(a.err),
      configWarning: /KNOWN_PATH_XDG_CONFIG_HOME is nullptr/.test(a.err),
    }
    const health = (s) =>
      [...s.matchAll(/LAB_HEALTH (\d+) (\d+) (\d+) (\d+)/g)].map((m) => ({
        round: +m[1],
        rss: +m[2],
        privateBytes: +m[3],
        handles: +m[4],
      }))
    return {
      result,
      complete,
      submitted,
      echoes,
      ready,
      early,
      verified,
      stripes,
      down,
      up,
      unicodeDown,
      unicodeUp,
      moves,
      press,
      release,
      activated,
      timings,
      warnings,
      ...(mode === 5 ? { client: health(a.out), server: health(b.out) } : {}),
      ...(relay ? { traffic: relay.stats } : {}),
    }
  } finally {
    relay?.close()
    for (const s of [server, client])
      if (s && s.p.exitCode === null && !s.p.killed) s.p.kill()
    await Promise.allSettled([server.exited, client?.exited])
  }
}
module.exports = { trial }
