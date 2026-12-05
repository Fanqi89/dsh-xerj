// Unit checks for dsh-xerj. Run with: node tests/run.mjs
// These do not need XERJ, DSH, or network access: they cover the pure decisions (config
// normalization, binary discovery, target asset naming, the launcher's --print surface, the
// patch file's shape) and the syntax of every shipped JavaScript file.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { EXE, binaryCandidates, normalizeConfig, resolveBinary, runtimeConfig } from '../lib/xerj.mjs'
import { targetInfo, defaultVersion } from '../lib/install.mjs'
import { humanBytes, parseSize } from '../lib/probe.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tests = []
function test(name, fn) {
  tests.push({ name, fn })
}

test('package.json and dsh.plugin.json agree on version and engines', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'dsh.plugin.json'), 'utf8'))
  assert.equal(pkg.version, meta.version)
  assert.equal(pkg.engines.dsh, meta.engines.dsh)
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(meta.id, pkg.name)
  assert.ok(fs.existsSync(path.join(ROOT, pkg.dsh.bundle.patch)))
  for (const tool of meta.contributes.tools) {
    const source = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8')
    assert.ok(source.includes(`name: '${tool}'`), `${tool} is declared in dsh.plugin.json but not in index.js`)
  }
})

test('normalizeConfig applies defaults and accepts overrides', () => {
  const defaults = normalizeConfig(null)
  assert.equal(defaults.url, 'http://127.0.0.1:9200')
  assert.equal(defaults.port, 9200)
  assert.equal(defaults.disableFeedback, true)
  assert.equal(defaults.noAutostart, true)
  assert.equal(defaults.verifyChecksum, true)
  assert.equal(defaults.insecure, true)
  assert.ok(defaults.root.includes('dsh-xerj'))
  assert.ok(defaults.dataDir.startsWith(defaults.root))

  const custom = normalizeConfig({
    url: 'http://127.0.0.1:9300/',
    auth: ' ApiKey abc ',
    binPath: ' D:\\tools\\xerj.exe ',
    port: 9301,
    disableFeedback: false,
    noAutostart: true,
    verifyChecksum: false,
    extraMcpArgs: ['--no-autostart', 1],
  })
  assert.equal(custom.url, 'http://127.0.0.1:9300')
  assert.equal(custom.auth, 'ApiKey abc')
  assert.equal(custom.binPath, 'D:\\tools\\xerj.exe')
  assert.equal(custom.port, 9301)
  assert.equal(custom.disableFeedback, false)
  assert.equal(custom.noAutostart, true)
  assert.equal(custom.verifyChecksum, false)
  assert.deepEqual(custom.extraMcpArgs, ['--no-autostart', '1'])
  assert.equal(custom.port, 9301)
})

test('runtimeConfig is exactly what the launcher reads', () => {
  const settings = normalizeConfig({ url: 'http://127.0.0.1:9333', auth: 'ApiKey x' })
  assert.deepEqual(runtimeConfig(settings), {
    url: 'http://127.0.0.1:9333',
    auth: 'ApiKey x',
    binPath: '',
    extraArgs: [],
    disableFeedback: true,
    noAutostart: true,
  })
})

test('targetInfo names a real release asset flavour', () => {
  const target = targetInfo({})
  assert.ok(target.triple.includes(process.arch === 'arm64' ? 'aarch64' : 'x86_64'))
  assert.ok(['zip', 'tar.gz'].includes(target.ext))
  const version = defaultVersion({})
  assert.match(version, /^\d+\.\d+\.\d+-rc\.\d+$/)
})

test('binary discovery prefers the configured path, then the managed copy, then PATH', () => {
  const settings = normalizeConfig({ root: path.join(os.tmpdir(), 'dsh-xerj-test-root'), binPath: path.join(os.tmpdir(), 'explicit', EXE) })
  const env = { PATH: path.join(os.tmpdir(), 'fake-path'), USERPROFILE: os.homedir(), HOME: os.homedir() }
  const candidates = binaryCandidates(settings, env)
  assert.equal(candidates[0], path.resolve(settings.binPath))
  const managed = path.join(settings.root, 'bin', EXE)
  const onPath = path.join(env.PATH, EXE)
  assert.ok(candidates.includes(managed))
  assert.ok(candidates.includes(onPath))
  assert.ok(candidates.indexOf(managed) < candidates.indexOf(onPath), 'the managed copy must be tried before PATH')
})

test('resolveBinary reports the managed copy and its source', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xerj-resolve-'))
  const settings = normalizeConfig({ root })
  fs.mkdirSync(path.join(root, 'bin'), { recursive: true })
  const binary = path.join(root, 'bin', EXE)
  fs.writeFileSync(binary, '')
  const resolved = resolveBinary(settings, { PATH: '' })
  assert.equal(resolved.path, binary)
  assert.equal(resolved.source, 'managed')
  fs.rmSync(root, { recursive: true, force: true })
})

test('resolveBinary returns null with no candidates on disk', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xerj-empty-'))
  const resolved = resolveBinary(normalizeConfig({ root }), { PATH: '' })
  assert.equal(resolved.path, null)
  assert.ok(Array.isArray(resolved.candidates))
  fs.rmSync(root, { recursive: true, force: true })
})

test('the launcher --print resolves the same root and lists candidates as JSON', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xerj-launcher-'))
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'mcp-launcher.cjs'), '--print'], {
    encoding: 'utf8',
    env: { ...process.env, DSH_XERJ_ROOT: root, PATH: '' },
    timeout: 30_000,
  })
  assert.equal(result.status, 0, result.stderr)
  const info = JSON.parse(result.stdout)
  assert.equal(path.resolve(info.root), path.resolve(root))
  assert.equal(info.binary, null)
  assert.equal(info.url, 'http://127.0.0.1:9200')
  assert.ok(info.candidates.some((candidate) => candidate.endsWith(EXE)))
  fs.rmSync(root, { recursive: true, force: true })
})

test('cordis.patch.yml inserts both rows with the launcher bootstrap', () => {
  const patch = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8')
  for (const needle of [
    '- id: xerj-host',
    'name: dsh-xerj',
    '- id: xerj-mcp',
    "name: '@deepseek-ai/dsh-mcp-client'",
    'serverName: xerj',
    'command: !!js process.execPath',
    'ELECTRON_RUN_AS_NODE',
    'failOnStartupError: false',
    'mcp-launcher.cjs',
  ]) {
    assert.ok(patch.includes(needle), `cordis.patch.yml is missing ${needle}`)
  }
})

test('every shipped JavaScript file parses', () => {
  const files = ['index.js', 'scripts/mcp-launcher.cjs', 'lib/xerj.mjs', 'lib/run.mjs', 'lib/probe.mjs', 'lib/install.mjs', 'lib/node.mjs']
  for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', path.join(ROOT, file)], { encoding: 'utf8' })
    assert.equal(result.status, 0, `${file}: ${result.stderr}`)
  }
})

test('locale metadata and icon are present and plausible', () => {
  for (const locale of ['en', 'zh']) {
    const body = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale', `${locale}.json`), 'utf8'))
    assert.ok(body.meta.title.length > 0)
    assert.ok(body.meta.description.length > 20)
  }
  const icon = fs.readFileSync(path.join(ROOT, 'icon.svg'), 'utf8')
  assert.match(icon, /^<svg[^>]*viewBox="0 0 64 64"/)
  assert.ok(fs.statSync(path.join(ROOT, 'icon.svg')).size < 256 * 1024)
})

test('Elasticsearch size strings convert without NaN', () => {
  assert.equal(parseSize('512b'), 512)
  assert.equal(parseSize('1.5kb'), 1536)
  assert.equal(parseSize('2mb'), 2 * 1024 ** 2)
  assert.equal(parseSize('n/a'), 0)
  assert.equal(parseSize(undefined), 0)
  assert.equal(humanBytes(0), '0 B')
  assert.equal(humanBytes(1536), '1.5 KB')
  assert.equal(humanBytes(2 * 1024 ** 2), '2 MB')
})

let failures = 0
for (const { name, fn } of tests) {
  try {
    await fn()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures += 1
    console.error(`FAIL ${name}`)
    console.error(`     ${(error && error.message) || error}`)
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`)
process.exit(failures === 0 ? 0 : 1)
