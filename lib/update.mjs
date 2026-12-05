// Update check, one-click update and Harness restart for dsh-xerj.
//
// The Settings page asks this module for the version of the plugin that is actually loaded and the
// newest published GitHub release. Installing runs the Harness' own package manager on the profile
// that depends on this plugin (`pluginManager.installBundle('github:Fanqi89/dsh-xerj#vX')`), so an
// update is exactly the package a fresh `dsh plugin add` would install. Installing does not reload
// the running module graph, so a detached helper stops this process and launches it again.
//
// Network failures are reported, never thrown into the route handler. A failed install leaves the
// installed plugin untouched: pnpm either replaces the dependency or restores the profile files.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

export const REPO = 'Fanqi89/dsh-xerj'
export const UPDATE_ROUTE = '/dsh-xerj/api/update'
export const RESTART_ROUTE = '/dsh-xerj/api/restart'
export const UPDATE_FILE = 'update.state.json'
export const RESTART_SCRIPT = 'restart-dsh.mjs'
const RELEASE_CACHE_MS = 10 * 60_000

/** Parse `1.2.3`, `v1.2.3`, `1.2.3-rc.1`; null for anything else. */
export function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(value || '').trim())
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split('.') : [],
  }
}

/** -1 | 0 | 1, or null when either side is not a version. */
export function compareVersions(a, b) {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) return null
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0
  if (left.pre.length === 0) return 1
  if (right.pre.length === 0) return -1
  for (let index = 0; index < Math.max(left.pre.length, right.pre.length); index += 1) {
    const l = left.pre[index]
    const r = right.pre[index]
    if (l === undefined) return -1
    if (r === undefined) return 1
    const ln = Number(l)
    const rn = Number(r)
    if (Number.isFinite(ln) && Number.isFinite(rn)) {
      if (ln !== rn) return ln > rn ? 1 : -1
    } else if (l !== r) {
      return l > r ? 1 : -1
    }
  }
  return 0
}

/** Small synchronous PATH lookup (no shell): returns the first executable or null. */
export function whichSync(name, env = process.env) {
  if (!name) return null
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)
  const extensions = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : ['']
  for (const dir of dirs) {
    for (const extension of extensions) {
      const candidate = path.join(dir, `${name}${extension}`)
      try {
        if (fs.statSync(candidate).isFile()) return candidate
      } catch {
        /* keep looking */
      }
    }
  }
  return null
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * @param {{
 *   packageDir: string,
 *   root: string,
 *   run: Function,
 *   proxyUrl?: () => string | undefined,
 * }} deps
 */
export function createUpdateService(deps) {
  const { packageDir, root, run } = deps
  const isWindows = process.platform === 'win32'
  const proxyUrl = typeof deps.proxyUrl === 'function' ? deps.proxyUrl : () => undefined
  const packageCache = { at: 0, version: null }
  const releaseCache = { at: 0, release: null, error: null }
  const job = {
    id: 'plugin-update',
    status: 'idle',
    startedAt: null,
    updatedAt: null,
    detail: '',
    error: null,
    version: null,
    result: null,
    log: [],
  }

  function pluginVersion() {
    try {
      const file = path.join(packageDir, 'package.json')
      const stat = fs.statSync(file)
      if (!packageCache.version || packageCache.at !== stat.mtimeMs) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
        packageCache.version = typeof parsed.version === 'string' ? parsed.version : null
        packageCache.at = stat.mtimeMs
      }
      return packageCache.version
    } catch {
      return packageCache.version
    }
  }

  function logLine(line) {
    const text = String(line == null ? '' : line).slice(0, 4_000)
    for (const part of text.split(/\r?\n/)) {
      if (!part.trim()) continue
      job.log.push(part.slice(0, 600))
    }
    if (job.log.length > 120) job.log.splice(0, job.log.length - 120)
    job.updatedAt = new Date().toISOString()
  }

  function jobSnapshot() {
    return {
      status: job.status,
      startedAt: job.startedAt,
      updatedAt: job.updatedAt,
      detail: job.detail,
      error: job.error,
      version: job.version,
      result: job.result,
      log: job.log.slice(-40).join('\n'),
    }
  }

  function stateFile() {
    return path.join(root, UPDATE_FILE)
  }

  function readState() {
    return readJson(stateFile()) || null
  }

  function writeState(patch) {
    try {
      fs.mkdirSync(root, { recursive: true })
      fs.writeFileSync(stateFile(), `${JSON.stringify({ ...(readState() || {}), ...patch }, null, 2)}\n`)
    } catch {
      /* best effort */
    }
  }

  async function httpJson(url, options = {}) {
    const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 15_000
    const headers = { 'user-agent': 'dsh-xerj', accept: 'application/vnd.github+json' }
    let fetchError = ''
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
      if (response.ok) return { ok: true, data: await response.json() }
      fetchError = `HTTP ${response.status}`
    } catch (error) {
      fetchError = String((error && error.message) || error)
    }
    const curl = whichSync('curl') || (isWindows ? whichSync('curl.exe') : null)
    if (!curl) return { ok: false, error: fetchError || 'no network client available' }
    const argv = ['-sS', '-L', '--max-time', String(Math.max(5, Math.ceil(timeoutMs / 1000)))]
    if (isWindows) argv.push('--ssl-no-revoke')
    const proxy = proxyUrl()
    if (proxy) argv.push('--proxy', proxy)
    argv.push('-H', 'user-agent: dsh-xerj', '-H', 'accept: application/vnd.github+json', url)
    const result = await run(curl, argv, { timeoutMs: timeoutMs + 8_000 })
    if (result.code === 0 && result.stdout) {
      try {
        return { ok: true, data: JSON.parse(result.stdout) }
      } catch {
        return { ok: false, error: 'GitHub answered something that is not JSON' }
      }
    }
    return { ok: false, error: `${fetchError}; curl exited ${result.code}: ${(result.stderr || '').trim().slice(0, 300)}` }
  }

  async function releaseInfo(options = {}) {
    const force = options.force === true
    if (!force && releaseCache.release && Date.now() - releaseCache.at < RELEASE_CACHE_MS) {
      return { release: releaseCache.release, error: null }
    }
    const result = await httpJson(`https://api.github.com/repos/${REPO}/releases/latest`)
    if (!result.ok) {
      releaseCache.at = Date.now()
      releaseCache.error = result.error || 'the release lookup failed'
      return { release: null, error: releaseCache.error }
    }
    const data = result.data || {}
    const tag = typeof data.tag_name === 'string' ? data.tag_name.trim() : ''
    const version = tag.replace(/^v/i, '')
    if (!tag || !parseVersion(version)) {
      const error = `the latest release tag "${tag || '(none)'}" is not a version this plugin understands`
      releaseCache.at = Date.now()
      releaseCache.error = error
      return { release: null, error }
    }
    const release = {
      tag,
      version,
      name: typeof data.name === 'string' && data.name ? data.name : tag,
      htmlUrl: typeof data.html_url === 'string' ? data.html_url : `https://github.com/${REPO}/releases/tag/${tag}`,
      publishedAt: typeof data.published_at === 'string' ? data.published_at : null,
      notes: typeof data.body === 'string' ? data.body.slice(0, 6_000) : '',
      prerelease: data.prerelease === true,
    }
    releaseCache.at = Date.now()
    releaseCache.release = release
    releaseCache.error = null
    return { release, error: null }
  }

  function findProfile() {
    const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
    const profilesRoot = path.join(dshHome, 'profiles')
    const matches = []
    let names = []
    try {
      names = fs.readdirSync(profilesRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    } catch {
      return { profile: null, spec: null, profiles: [] }
    }
    for (const name of names) {
      const pkg = readJson(path.join(profilesRoot, name, 'package.json'))
      const spec = pkg && pkg.dependencies ? pkg.dependencies['dsh-xerj'] : null
      if (typeof spec === 'string' && spec) matches.push({ profile: name, spec })
    }
    const preferred = process.env.DSH_PROFILE || process.env.DSH_PROFILE_NAME || ''
    const picked = matches.find((entry) => entry.profile === preferred) || matches[0] || null
    return { ...(picked || { profile: null, spec: null }), profiles: matches.map((entry) => entry.profile) }
  }

  async function report(options = {}) {
    const force = options.force === true
    const current = pluginVersion()
    const { release, error } = await releaseInfo({ force })
    const found = findProfile()
    const order = release ? compareVersions(release.version, current) : null
    return {
      ok: true,
      current: { version: current, packageDir },
      latest: release,
      hasUpdate: order === 1,
      error: error || null,
      devCopy: typeof found.spec === 'string' && found.spec.startsWith('link:'),
      install: {
        available: Boolean(release && order === 1 && found.profile),
        profile: found.profile,
        spec: found.spec,
        profiles: found.profiles,
        tag: release ? release.tag : null,
        command: release && found.profile ? `dsh plugin --profile ${found.profile} add github:${REPO}#${release.tag} --config.minimumReleaseAge=0` : null,
        hint: !release ? 'the release lookup failed; retry when the network is back' : order === 1 ? '' : 'nothing to do',
      },
      job: jobSnapshot(),
      state: readState(),
      checkedAt: new Date().toISOString(),
    }
  }

  function startInstall(pluginManager) {
    if (job.status === 'running') return jobSnapshot()
    job.status = 'running'
    job.startedAt = new Date().toISOString()
    job.updatedAt = job.startedAt
    job.detail = 'checking the latest release'
    job.error = null
    job.version = null
    job.result = null
    job.log = []
    ;(async () => {
      if (!pluginManager || typeof pluginManager.installBundle !== 'function') {
        throw new Error('this Harness does not expose pluginManager.installBundle')
      }
      const { release, error } = await releaseInfo({ force: true })
      if (!release) throw new Error(error || 'could not read the latest release')
      job.version = release.version
      const order = compareVersions(release.version, pluginVersion())
      if (order !== 1) {
        job.status = 'done'
        job.detail = `already on the latest version (${pluginVersion()})`
        job.result = { alreadyLatest: true, version: pluginVersion() }
        return
      }
      const found = findProfile()
      if (!found.profile) throw new Error('this plugin is not installed from a Harness profile, so there is nothing to update here')
      const spec = `github:${REPO}#${release.tag}`
      job.detail = `installing ${release.tag} into profile "${found.profile}"`
      logLine(`pluginManager.installBundle(${JSON.stringify(spec)})`)
      const result = await pluginManager.installBundle(spec, { enabled: true })
      logLine(JSON.stringify(result))
      if (result && result.error) throw new Error(result.error.diagnostic || result.error.code || 'the install failed')
      if (result && result.application === 'failed') throw new Error('the Harness reported a failed install')
      job.status = 'done'
      job.detail = `installed ${release.tag}; restarting the Harness to load it`
      job.result = { installed: true, version: release.version, tag: release.tag, profile: found.profile, spec, application: result && result.application }
      writeState({ version: release.version, tag: release.tag, profile: found.profile, spec, at: new Date().toISOString(), previous: pluginVersion() })
    })().catch((cause) => {
      job.status = 'error'
      job.error = String((cause && cause.message) || cause).slice(0, 900)
      job.detail = 'update failed'
      logLine(`error: ${job.error}`)
    })
    return jobSnapshot()
  }

  function pendingRestartFile() {
    return path.join(root, 'restart.pending.json')
  }

  function relaunchCommand() {
    const exe = process.execPath
    const argv = process.argv || []
    const entry = argv[1]
    if (entry && /[\\/]cli\.js$/i.test(entry) && fs.existsSync(entry)) {
      const rest = argv.slice(2)
      const hasProfile = rest.some((value) => value === '--profile' || String(value).startsWith('--profile='))
      const profile = hasProfile ? null : findProfile().profile
      return { cmd: [exe, entry, ...(profile ? ['--profile', profile] : []), ...rest], how: 'the Harness CLI' }
    }
    if (process.platform === 'darwin') {
      const index = exe.indexOf('.app/')
      if (index > 0) return { cmd: ['open', '-n', exe.slice(0, index + 4)], how: 'open -n' }
    }
    if (isWindows && /DeepSeek Harness(\.exe)?$/i.test(exe)) return { cmd: [exe], how: 'the Harness executable' }
    const base = path.basename(exe).toLowerCase()
    if (/^node(\.exe)?$/.test(base) && argv[1]) return { cmd: [exe, ...argv.slice(1)], how: 'node + the Harness arguments' }
    return { cmd: [exe], how: 'the current executable' }
  }

  function restart() {
    try {
      const pending = readJson(pendingRestartFile())
      if (pending && Number.isFinite(pending.at) && Date.now() - pending.at < 120_000) {
        return { ok: false, error: 'a restart was already scheduled; wait for the Harness to come back', pending }
      }
    } catch {
      /* no marker */
    }
    const helper = path.join(root, RESTART_SCRIPT)
    if (!fs.existsSync(helper)) return { ok: false, error: `the restart helper is missing: ${helper} (reload the plugin and retry)` }
    const launch = relaunchCommand()
    const marker = pendingRestartFile()
    const logFile = path.join(root, 'restart.log')
    try {
      fs.writeFileSync(marker, `${JSON.stringify({ at: Date.now(), pid: process.pid, cmd: launch.cmd })}\n`)
    } catch {
      /* best effort */
    }
    const args = ['--pid', String(process.pid), '--delay', '900', '--cmd', JSON.stringify(launch.cmd), '--cwd', process.cwd(), '--log', logFile, '--marker', marker]
    try {
      const child = spawn(process.execPath, [helper, ...args], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      })
      child.unref()
      return { ok: true, pid: process.pid, helper, relaunch: launch.cmd, how: launch.how, logFile, note: 'the Harness stops in under a second and is launched again' }
    } catch (error) {
      try {
        fs.rmSync(marker, { force: true })
      } catch {
        /* ignore */
      }
      return { ok: false, error: String((error && error.message) || error) }
    }
  }

  return {
    pluginVersion,
    releaseInfo,
    findProfile,
    report,
    check: report,
    install: startInstall,
    restart,
    job: jobSnapshot,
    compareVersions,
  }
}
