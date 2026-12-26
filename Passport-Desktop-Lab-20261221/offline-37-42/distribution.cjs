'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const esbuild = require('../../passport/node_modules/esbuild')
const root = path.resolve(process.argv[2])
const sha = (b) => createHash('sha256').update(b).digest('hex').toUpperCase()
const read = (f) => fs.readFileSync(f)
const plain = (f) => {
  const s = fs.lstatSync(f)
  assert(!s.isSymbolicLink() && s.isFile() && s.nlink === 1, 'regular file')
  return read(f)
}
const original = [
  'freerdp3.dll',
  'freerdp-client3.dll',
  'winpr3.dll',
  'libcrypto-3-x64.dll',
  'libssl-3-x64.dll',
  'viewer.mjs',
  'notices/AUTHORS',
  'notices/FreeRDP.txt',
  'notices/OpenSSL.txt',
  'notices/LICENSE.txt',
  'notices/LICENSE.MPL-2.0',
]
function list(dir) {
  const files = []
  const walk = (p, prefix) => {
    const dirInfo = fs.lstatSync(p)
    assert(dirInfo.isDirectory() && !dirInfo.isSymbolicLink())
    for (const item of fs.readdirSync(p, { withFileTypes: true })) {
      const rel = prefix + item.name
      assert(!item.isSymbolicLink())
      if (item.isDirectory()) {
        assert(
          [
            'notices',
            'source',
            'source/core',
            'source/core/util',
            'source/core/decoders',
          ].includes(rel),
        )
        walk(path.join(p, item.name), rel + '/')
      } else {
        assert(item.isFile())
        files.push(rel)
      }
    }
  }
  walk(dir, '')
  return files.sort()
}
function check(dir, manifest) {
  assert.deepEqual(list(dir), Object.keys(manifest).sort(), 'unexpected file')
  for (const [f, m] of Object.entries(manifest)) {
    const bytes = plain(path.join(dir, f))
    assert(bytes.length === m.bytes && sha(bytes) === m.sha256, 'hash mismatch')
  }
}
const stock = {},
  safe = {}
for (const [variant, base] of [
  ['video', root],
  ['gdi', path.join(root, 'gdi')],
]) {
  const cfg = JSON.parse(plain(path.join(base, 'bundle.json')))
  const dir = path.join(base, 'bundle')
  const manifest = Object.fromEntries(
    cfg.artifacts.map((e) => [
      e.file.replaceAll('\\', '/'),
      { sha256: e.sha256, bytes: e.bytes },
    ]),
  )
  assert.equal(cfg.artifacts.length, original.length)
  assert.deepEqual(Object.keys(manifest).sort(), [...original].sort())
  const settings = read(path.join(base, 'native', 'CMakeCache.txt')).toString()
  for (const v of ['WITH_SERVER', 'WITH_SAMPLE', 'WITH_CLIENT'])
    assert(settings.includes(v + ':BOOL=OFF'))
  assert(
    settings.includes(
      'WITH_MEDIA_FOUNDATION:BOOL=' + (variant === 'gdi' ? 'OFF' : 'ON'),
    ),
  )
  check(dir, manifest)
  assert.throws(
    () => check(path.join(base, 'installed'), manifest),
    /unexpected file/,
  )
  stock[variant] = {
    bytes: cfg.bytes,
    compressed: cfg.compressed,
    mediaFoundationCompiled: cfg.mediaFoundationCompiled,
    external: cfg.external,
    disabledChannels: cfg.disabledChannels,
    manifest,
  }
  if (variant === 'gdi') Object.assign(safe, manifest)
}
const pkg = path.join(root, 'gdi', 'package')
const source =
  "export {default as Display} from './core/display.js';export {default as RawDecoder} from './core/decoders/raw.js';"
const result = esbuild.buildSync({
  stdin: { contents: source, resolveDir: pkg },
  format: 'esm',
  platform: 'browser',
  minify: true,
  bundle: true,
  legalComments: 'inline',
  write: false,
  metafile: true,
})
assert.equal(sha(result.outputFiles[0].contents), safe['viewer.mjs'].sha256)
const files = Object.keys(result.metafile.inputs)
  .filter((f) => f !== '<stdin>')
  .map((f) => path.relative(pkg, path.resolve(f)).replaceAll('\\', '/'))
  .sort()
const out = path.join(root, 'review-package')
function add(name, data) {
  const p = path.join(out, name)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, data, { flag: 'wx' })
  safe[name] = { bytes: Buffer.byteLength(data), sha256: sha(data) }
}
for (const name of original)
  add(name, plain(path.join(root, 'gdi', 'bundle', name)))
for (const file of files) {
  assert(/^core\/[A-Za-z0-9_/-]+\.js$/.test(file))
  add('source/' + file, plain(path.join(pkg, file)))
}
add('source/entry.mjs', source)
add(
  'notices/SOURCE.txt',
  [
    'The noVNC 1.7.0 source files used for viewer.mjs are in the source directory of this archive.',
    'They are distributed under the Mozilla Public License 2.0. See notices/LICENSE.MPL-2.0 and notices/LICENSE.txt.',
    'Upstream archive at https://registry.npmjs.org/@novnc/novnc/-/novnc-1.7.0.tgz',
    'FreeRDP 3.35.0 and WinPR are provided under the Apache License 2.0. See notices/FreeRDP.txt.',
    'OpenSSL 3.5.10 is provided under the Apache License 2.0. See notices/OpenSSL.txt.',
    'This experimental file set does not contain a desktop server or a client executable.',
    '',
  ].join('\r\n'),
)
check(out, safe)
const bad = { ...safe, 'viewer.mjs': { bytes: 0, sha256: '0'.repeat(64) } }
assert.throws(() => check(out, bad), /hash mismatch/)
const missing = { ...safe }
delete missing['notices/SOURCE.txt']
assert.throws(() => check(out, missing), /unexpected file/)
const info = {
  stock,
  review: {
    manifest: safe,
    count: Object.keys(safe).length,
    bytes: Object.values(safe).reduce((sum, x) => sum + x.bytes, 0),
    files,
    entryMatches: true,
    rejectsInjectedFiles: true,
    rejectsHashMismatch: true,
    requiresSourceNotice: true,
  },
}
console.log(JSON.stringify(info))
