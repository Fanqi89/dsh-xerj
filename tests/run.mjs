// Unit checks for dsh-xerj. Run with: node tests/run.mjs
// These do not need XERJ, DSH, or network access: they cover the pure decisions (config
// normalization, binary discovery, target asset naming, the launcher's --print surface, the
// patch file's shape) and the syntax of every shipped JavaScript file.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { EXE, binaryCandidates, normalizeConfig, resolveBinary, runtimeConfig } from '../lib/xerj.mjs'
import { targetInfo, defaultVersion, downloadMirrorBases } from '../lib/install.mjs'
import { humanBytes, parseSize } from '../lib/probe.mjs'
import { createUiApi, defaultPrefix, intendedBinaryPath, isInside, makeGuard, readToolsEnabled, sanitizePrefix, validateFolder } from '../lib/ui.mjs'
import { confirmDshSession, sessionProbe } from '../lib/session.mjs'
import { compareVersions, parseVersion } from '../lib/update.mjs'
import { installTool } from '../index.js'
import { APPROVAL_OUTCOMES, INSTALL_TOOL_NAME, consentLogFile } from '../lib/approval.mjs'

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
  const files = ['index.js', 'client.js', 'scripts/mcp-launcher.cjs', 'scripts/restart-dsh.mjs', 'lib/xerj.mjs', 'lib/run.mjs', 'lib/probe.mjs', 'lib/install.mjs', 'lib/node.mjs', 'lib/ui.mjs', 'lib/update.mjs']
  for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', path.join(ROOT, file)], { encoding: 'utf8' })
    assert.equal(result.status, 0, `${file}: ${result.stderr}`)
  }
})

test('the client half is declared and registers the settings section', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./client'], './client.js')
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-settings'])
  assert.ok(pkg.files.includes('client.js'))
  const client = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  assert.match(client, /__ModuleLoader__\.load\(/)
  assert.match(client, /id: 'dsh-xerj'/)
  assert.ok(client.includes("ctx.slots.inject('settings.section'"))
  assert.ok(client.includes('/dsh-xerj/api'))
})

test('index API helpers derive a safe prefix and refuse a data directory inside the folder', () => {
  assert.equal(sanitizePrefix('My Project!'), 'my-project')
  assert.equal(sanitizePrefix('  '), 'workspace')
  assert.equal(defaultPrefix('C:\\work\\My Repo'), 'my-repo')
  assert.equal(isInside('C:\\work', 'C:\\work\\repo'), true)
  assert.equal(isInside('C:\\work\\repo', 'C:\\work'), false)

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xerj-ui-'))
  const workspace = path.join(root, 'project')
  const dataDir = path.join(workspace, '.xerj-data')
  fs.mkdirSync(dataDir, { recursive: true })
  const settings = normalizeConfig({ root: path.join(root, 'plugin'), dataDir })
  assert.throws(() => validateFolder(workspace, settings), /data directory/i)
  const safe = path.join(root, 'clean-project')
  fs.mkdirSync(safe, { recursive: true })
  assert.equal(validateFolder(safe, settings), safe)
  assert.throws(() => validateFolder(path.join(root, 'missing'), settings), /does not exist/i)
  fs.rmSync(root, { recursive: true, force: true })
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

test('settings API guard refuses non-loopback hosts and anonymous sessions', () => {
  const makeRes = () => ({ statusCode: 0, body: '', setHeader() {}, end(value) { this.body = value } })
  const peer = { id: 'peer-1', signal: { aborted: false } }
  const guard = makeGuard({ get: () => ({ admit: () => ({ rejection: 401 }) }) })
  let res = makeRes()
  assert.equal(guard({ headers: { host: 'evil.example' } }, res), false)
  assert.equal(res.statusCode, 403)
  res = makeRes()
  assert.equal(guard({ headers: { host: '127.0.0.1:52024' } }, res), false)
  assert.equal(res.statusCode, 401)

  const open = makeGuard({ get: () => ({ admit: () => ({ peer }) }) })
  res = makeRes()
  assert.equal(open({ headers: { host: '127.0.0.1:52024', origin: 'http://127.0.0.1:52024' } }, res), true)
  res = makeRes()
  assert.equal(open({ headers: { host: 'localhost:1', origin: 'https://evil.example' } }, res), false)
  assert.equal(res.statusCode, 403)
})

test('a request with no confirmable DSH session is refused, never let through', () => {
  // The maintainer's requirement: the settings-page install interface must answer "no" when DSH
  // cannot verify the session, instead of assuming the caller is trusted.
  const makeRes = () => ({ statusCode: 0, body: '', setHeader() {}, end(value) { this.body = value } })
  const cases = [
    ['no connection service', undefined],
    ['hook throws', { admit: () => { throw new Error('boom') } }],
    ['credential rejected', { admit: () => ({ rejection: 401 }) }],
    ['no peer', { admit: () => ({}) }],
    ['peer already aborted', { admit: () => ({ peer: { signal: { aborted: true } } }) }],
    ['unknown rejection', { requestRejection: () => 418 }],
  ]
  for (const [label, connection] of cases) {
    const guard = makeGuard({ get: () => connection })
    const res = makeRes()
    assert.equal(guard({ headers: { host: '127.0.0.1:52024' } }, res), false, label)
    assert.equal(res.statusCode, 401, label)
    assert.match(String(res.body), /could not be confirmed/, label)
  }
})

test('session confirmation accepts exactly the DSH admission mechanisms, in order', () => {
  const req = { headers: { host: '127.0.0.1:1', cookie: 'x=1' } }
  const peer = { signal: { aborted: false } }
  assert.equal(confirmDshSession({ admit: () => ({ peer }) }, req).confirmed, true)
  assert.equal(confirmDshSession({ admit: () => ({ peer }) }, req).via, 'connection.admit')
  // Current DSH: a source-policy 403 from admit() still lets the credential registry answer.
  const both = {
    admit: () => ({ rejection: 403 }),
    authentication: { authenticate: () => ({ peer }) },
  }
  assert.equal(confirmDshSession(both, req).via, 'connection.authentication')
  // Old line: requestRejection() returning undefined is "admitted".
  assert.equal(confirmDshSession({ requestRejection: () => undefined }, req).confirmed, true)
  assert.equal(confirmDshSession({ requestRejection: () => 401 }, req).confirmed, false)
  // Nothing usable, or a peer without a live signal, refuses.
  assert.equal(confirmDshSession(undefined, req).confirmed, false)
  assert.equal(confirmDshSession({ admit: () => ({ peer: {} }) }, req).confirmed, false)
  assert.deepEqual(sessionProbe({ admit() {} }), { available: true, mechanisms: ['connection.admit'] })
  assert.deepEqual(sessionProbe(undefined), { available: false, mechanisms: [] })
})

test('client half registers the settings section with the expected identity', async () => {
  const captured = []
  globalThis.window = { __ModuleLoader__: { load(definition) { captured.push(definition) } } }
  try {
    await import(`${pathToFileURL(path.join(ROOT, 'client.js')).href}?test=${Date.now()}`)
    assert.equal(captured.length, 1)
    assert.equal(captured[0].id, 'dsh-xerj')
    const React = {
      createElement: () => null,
      useState: () => [null, () => {}],
      useEffect: () => {},
      useRef: () => ({ current: null }),
      useCallback: (fn) => fn,
    }
    const plugin = captured[0].factory((id) => {
      assert.equal(id, 'react')
      return React
    })
    assert.deepEqual(plugin.inject, ['slots'])
    const registrations = []
    plugin.apply({
      slots: {
        inject(key, callback) {
          assert.equal(key, 'settings.section')
          callback()
        },
        register(spec, component) {
          registrations.push({ spec, component })
        },
      },
    })
    assert.equal(registrations.length, 1)
    assert.equal(registrations[0].spec.name, 'settings.section')
    assert.equal(registrations[0].spec.id, 'dsh-xerj')
    assert.equal(registrations[0].spec.order, 130)
    assert.equal(typeof registrations[0].component, 'function')
  } finally {
    delete globalThis.window
  }
})

test('version comparison and the shipped update assets agree', () => {
  assert.equal(parseVersion('v1.2.3-rc.1').pre[0], 'rc')
  assert.equal(compareVersions('0.2.0', '0.3.0'), -1)
  assert.equal(compareVersions('0.3.0', '0.3.0'), 0)
  assert.equal(compareVersions('0.3.1', '0.3.0'), 1)
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1)
  assert.equal(compareVersions('nope', '1.0.0'), null)

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.deepEqual(pkg.contributors, ['Fanqi89'])
  assert.ok(pkg.files.includes('scripts/restart-dsh.mjs'))
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'restart-dsh.mjs')))
  assert.ok(fs.existsSync(path.join(ROOT, 'lib', 'update.mjs')))
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')
  assert.ok(readme.startsWith('<p align="center"><img src="./icon.svg"'), 'README must start with the icon')
  assert.match(readme, /## 贡献者[\s\S]*Fanqi89/)
  const client = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  assert.ok(client.includes("id: 'dsh-xerj'"))
  assert.ok(client.includes('/update?force=1'))
  assert.ok(client.includes("api('/tools'"))
  assert.ok(client.includes("api('/binary'"))
  assert.ok(client.includes('checkBinary'))
  assert.ok(client.includes('installBinary'))
  assert.ok(client.includes('安装最新版'))
  assert.ok(client.includes('中文'))
  assert.ok(client.includes('English'))
})

test('the tools switch state is read from the plugin data directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xerj-tools-'))
  const settings = normalizeConfig({ root })
  assert.equal(readToolsEnabled(settings), true)
  fs.writeFileSync(path.join(root, 'tools.json'), JSON.stringify({ enabled: false }))
  assert.equal(readToolsEnabled(settings), false)
  fs.rmSync(root, { recursive: true, force: true })
})

test('the tools switch drives the Host tools and the MCP row together', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xerj-switch-'))
  const settings = normalizeConfig({ root })
  const calls = []
  const pluginManager = {
    listPlugins: async () => [{ entryId: 'include:xerj-mcp', enabled: false }],
    setPluginEnabled: async (id, enabled) => {
      calls.push(['plugin', id, enabled])
      return { changed: true, application: 'applied' }
    },
  }
  const api = createUiApi({
    ctx: { get: (name) => (name === 'pluginManager' ? pluginManager : undefined) },
    settings,
    packageVersion: '0.3.0',
    packageDir: ROOT,
    setHostTools: (enabled) => calls.push(['host', enabled]),
  })
  const off = await api.toolsAction({ enabled: false })
  assert.equal(off.enabled, false)
  assert.deepEqual(calls[0], ['host', false])
  assert.deepEqual(calls[1], ['plugin', 'include:xerj-mcp', false])
  assert.equal(readToolsEnabled(settings), false)
  calls.length = 0
  const on = await api.toolsAction({ enabled: true })
  assert.equal(on.enabled, true)
  assert.deepEqual(calls[0], ['plugin', 'include:xerj-mcp', true])
  assert.deepEqual(calls[1], ['host', true])
  assert.equal(readToolsEnabled(settings), true)
  fs.rmSync(root, { recursive: true, force: true })
})

test('the binary check reports the discovered binary and the managed install target', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xerj-binary-'))
  const fake = path.join(root, 'somewhere', EXE)
  fs.mkdirSync(path.dirname(fake), { recursive: true })
  fs.writeFileSync(fake, '')
  const settings = normalizeConfig({ root, binPath: fake })
  const api = createUiApi({
    ctx: { get: () => undefined },
    settings,
    packageVersion: '0.4.0',
    packageDir: ROOT,
  })
  const status = await api.binaryStatus()
  assert.equal(status.ok, true)
  assert.equal(status.installed, true)
  assert.equal(status.path, fake)
  assert.equal(status.target, path.join(root, 'bin', EXE))
  assert.equal(status.target, intendedBinaryPath(settings))
  assert.equal(status.targetExists, false)
  fs.rmSync(root, { recursive: true, force: true })
})

test('GitHub download mirrors are configurable and tried before a blocked direct URL', () => {
  const bases = downloadMirrorBases({ downloadMirrors: ['https://mirror.example/', 'mirror2.example'] })
  assert.equal(bases[0], 'https://mirror.example/')
  assert.ok(bases.includes('https://mirror2.example/'))
  assert.ok(bases.some((base) => base.includes('gh-proxy.com')), 'the built-in mirrors must stay available')
  const settings = normalizeConfig({ downloadMirrors: ['https://mirror.example', ''] })
  assert.deepEqual(settings.downloadMirrors, ['https://mirror.example'])
})

test('xerj_install asks for one-shot approval and only allowed-once reaches the download', async () => {
  assert.deepEqual(APPROVAL_OUTCOMES, ['allowed-once', 'rejected', 'cancelled', 'unavailable'])
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-xerj-approval-'))
  let calls = 0
  let seen = null
  const ctx = {
    get: (name) => name === 'approval'
      ? { request: async (req) => { seen = req; return 'allowed-once' } }
      : undefined,
  }
  const tool = installTool(ctx, normalizeConfig({ root }), {
    installBinary: async () => {
      calls += 1
      return { ok: true, version: '1.0.0-rc.105', binary: path.join(root, 'bin', EXE), log: ['installed'] }
    },
  })
  const result = await tool.execute({ version: '1.0.0-rc.105' }, { agent: { session: {} }, callId: 'call-42' })
  assert.equal(calls, 1)
  assert.equal(result.approval, 'allowed-once')
  assert.equal(seen.toolName, INSTALL_TOOL_NAME)
  assert.equal(seen.callId, 'call-42')
  assert.match(seen.reason, /1\.0\.0-rc\.105/)
  assert.ok(seen.reason.includes(path.join(root, 'bin')))
  const log = fs.readFileSync(consentLogFile(root), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(log.length, 1)
  assert.equal(log[0].tool, INSTALL_TOOL_NAME)
  assert.equal(log[0].outcome, 'allowed-once')
  fs.rmSync(root, { recursive: true, force: true })
})

test('every non-grant or broken approval channel fails closed before any download', async () => {
  const cases = [
    ['rejected', { request: async () => 'rejected' }, { agent: {} }, 'rejected'],
    ['cancelled', { request: async () => 'cancelled' }, { agent: {} }, 'cancelled'],
    ['unavailable', { request: async () => 'unavailable' }, { agent: {} }, 'unavailable'],
    ['rogue', { request: async () => 'allow-always' }, { agent: {} }, 'unavailable'],
    ['throwing', { request: async () => { throw new Error('no open turn') } }, { agent: {} }, 'unavailable'],
    ['no-agent', { request: async () => 'allowed-once' }, {}, 'unavailable'],
    ['no-service', undefined, { agent: {} }, 'unavailable'],
  ]
  for (const [label, approval, exec, expected] of cases) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `dsh-xerj-approval-${label}-`))
    let calls = 0
    const ctx = { get: (name) => (name === 'approval' ? approval : undefined) }
    const tool = installTool(ctx, normalizeConfig({ root }), {
      installBinary: async () => { calls += 1; return { ok: true, log: [] } },
    })
    const result = await tool.execute({}, exec)
    assert.equal(calls, 0, label)
    assert.equal(result.ok, false, label)
    assert.equal(result.denied, true, label)
    assert.equal(result.approval, expected, label)
    assert.match(result.output, /not started|blocked/i, label)
    if (expected === 'rejected' || expected === 'unavailable') {
      assert.match(result.output, /Settings → dsh-xerj/, label)
    }
    const log = fs.readFileSync(consentLogFile(root), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    assert.equal(log[0].outcome, expected, label)
    fs.rmSync(root, { recursive: true, force: true })
  }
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
