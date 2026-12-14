// Settings-page API for dsh-xerj.
//
// The Web page needs three things the Host tools already do: report readiness, drive the local
// node (including the embedding backend), and run `xerj autoindex` on a folder. This module keeps
// that logic in one place so the client half is a thin fetch layer and the tools stay the agent's
// entry point. It never touches the workspace: autoindex reads a folder, and the XERJ data
// directory is forced outside it (a data directory inside the indexed folder is exactly the
// "autoindex sees its own growing server.log" failure mode).
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

import { probeNode } from './probe.mjs'
import { nodeStatus, startNode, stopNode, readNodeLog } from './node.mjs'
import { installXerj } from './install.mjs'
import { EXE, childEnv, resolveBinary } from './xerj.mjs'
import { run } from './run.mjs'
import { RESTART_ROUTE, UPDATE_ROUTE, createUpdateService } from './update.mjs'
import { confirmDshSession, privilegedContext, sessionProbe } from './session.mjs'

export const UI_BASE = '/dsh-xerj/api'
export const EMBED_MODES = ['auto', 'lexical', 'neural', 'proxy']
export const ROUTES = {
  status: `${UI_BASE}/status`,
  node: `${UI_BASE}/node`,
  index: `${UI_BASE}/index`,
  job: `${UI_BASE}/job`,
  tools: `${UI_BASE}/tools`,
  binary: `${UI_BASE}/binary`,
  update: UPDATE_ROUTE,
  restart: RESTART_ROUTE,
}

const VERSION_TTL_MS = 5 * 60 * 1000
const versionCache = new Map()
const MAX_BODY = 64 * 1024
const MAX_JOBS = 8
const MAX_LOG = 48 * 1024
const INDEX_TIMEOUT_MS = 2 * 60 * 60 * 1000

function json(res, status, value) {
  const body = JSON.stringify(value)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.end(body)
}

export function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('request body is too large'), { statusCode: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (!text) return resolve({})
      try {
        const value = JSON.parse(text)
        resolve(value && typeof value === 'object' ? value : {})
      } catch {
        reject(Object.assign(new Error('request body is not valid JSON'), { statusCode: 400 }))
      }
    })
    req.on('error', reject)
  })
}

/** Is `child` the same path as `parent`, or below it? */
export function isInside(parent, child) {
  try {
    const rel = path.relative(path.resolve(parent), path.resolve(child))
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
  } catch {
    return false
  }
}

/** A prefix xerj accepts: lowercase letters/digits/hyphens, never empty. */
export function sanitizePrefix(value) {
  const cleaned = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return cleaned || 'workspace'
}

export function defaultPrefix(folder) {
  return sanitizePrefix(path.basename(path.resolve(String(folder || ''))) || 'workspace')
}

export function validateFolder(folder, settings) {
  if (typeof folder !== 'string' || !folder.trim()) throw Object.assign(new Error('folder is required'), { statusCode: 400 })
  const resolved = path.resolve(folder.trim())
  let stat
  try {
    stat = fs.statSync(resolved)
  } catch {
    throw Object.assign(new Error(`folder does not exist: ${resolved}`), { statusCode: 400 })
  }
  if (!stat.isDirectory()) throw Object.assign(new Error(`not a folder: ${resolved}`), { statusCode: 400 })
  const dataDir = path.resolve(settings.dataDir)
  if (isInside(resolved, dataDir)) {
    throw Object.assign(
      new Error(
        `the XERJ data directory (${dataDir}) is inside this folder. autoindex would scan the node's own live log; ` +
          'pick the project folder itself, or move dataDir away from it (the plugin keeps its data outside the workspace by default).',
      ),
      { statusCode: 400 },
    )
  }
  if (isInside(dataDir, resolved)) {
    throw Object.assign(new Error('refusing to index the XERJ data directory itself'), { statusCode: 400 })
  }
  return resolved
}

function statePath(settings) {
  return path.join(settings.root, 'ui-state.json')
}

function toolsStatePath(settings) {
  return path.join(settings.root, 'tools.json')
}

/** Whether the XERJ tools are meant to be loaded (the settings page itself always stays). */
export function readToolsEnabled(settings) {
  try {
    const value = JSON.parse(fs.readFileSync(toolsStatePath(settings), 'utf8'))
    return value && value.enabled !== false
  } catch {
    return true
  }
}

function writeToolsEnabled(settings, enabled) {
  try {
    fs.mkdirSync(settings.root, { recursive: true })
    fs.writeFileSync(toolsStatePath(settings), `${JSON.stringify({ enabled: Boolean(enabled), at: new Date().toISOString() }, null, 2)}\n`)
  } catch {
    /* best effort */
  }
}

function readState(settings) {
  try {
    const value = JSON.parse(fs.readFileSync(statePath(settings), 'utf8'))
    return value && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

function writeState(settings, patch) {
  const next = { ...readState(settings), ...patch }
  try {
    fs.mkdirSync(settings.root, { recursive: true })
    fs.writeFileSync(statePath(settings), `${JSON.stringify(next, null, 2)}\n`)
  } catch {
    /* the UI still works without persistence */
  }
  return next
}

async function binaryVersion(binary) {
  if (!binary) return null
  let mtime = 0
  try {
    mtime = fs.statSync(binary).mtimeMs
  } catch {
    /* probe anyway */
  }
  const key = `${binary}:${mtime}`
  const cached = versionCache.get(key)
  if (cached && Date.now() - cached.at < VERSION_TTL_MS) return cached.version
  try {
    const result = await run(binary, ['--version'], { timeoutMs: 15_000 })
    const match = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/.exec(`${result.stdout || ''}\n${result.stderr || ''}`)
    const version = match ? match[1] : null
    versionCache.set(key, { at: Date.now(), version })
    return version
  } catch {
    return null
  }
}

/** Where `xerj_install` (and the page's Install button) puts the managed binary. */
export function intendedBinaryPath(settings) {
  return path.join(settings.root, 'bin', EXE)
}

function workspaceInfo(ctx) {
  let defaultDirectory = null
  const workspaces = []
  try {
    const wd = ctx.get('workingDirectory')
    if (wd && typeof wd.defaultDirectory === 'string') defaultDirectory = wd.defaultDirectory
  } catch {
    /* optional */
  }
  try {
    const registry = ctx.get('workspaceRegistry')
    const list = registry && typeof registry.list === 'function' ? registry.list() : []
    for (const workspace of list) {
      const value = workspace && typeof workspace === 'object' ? workspace : {}
      const folder = typeof value.path === 'string' ? value.path : null
      if (!folder) continue
      workspaces.push({ id: String(value.id ?? folder), title: value.title || null, path: folder })
    }
  } catch {
    /* optional */
  }
  return { defaultDirectory, workspaces }
}

class IndexJobs {
  constructor(settings) {
    this.settings = settings
    this.jobs = new Map()
    this.order = []
    this.children = new Map()
    this.disposed = false
  }

  list() {
    return this.order
      .map((id) => this.jobs.get(id))
      .filter(Boolean)
      .map((job) => ({ ...job, log: undefined, logTail: job.log.split('\n').slice(-40).join('\n') }))
  }

  get(id) {
    const job = this.jobs.get(id)
    if (!job) return null
    return { ...job, logTail: job.log.split('\n').slice(-80).join('\n') }
  }

  start(folder, prefix) {
    const settings = this.settings
    const resolved = resolveBinary(settings)
    if (!resolved.path) throw Object.assign(new Error('the xerj binary is not installed; install it first'), { statusCode: 400 })
    const id = `idx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const job = {
      id,
      status: 'running',
      folder,
      prefix,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      exitCode: null,
      error: null,
      command: '',
      log: '',
    }
    const args = ['autoindex', folder, '--url', settings.url, '--prefix', prefix]
    job.command = [resolved.path, ...args].map((part) => (/[\s"]/.test(part) ? JSON.stringify(part) : part)).join(' ')
    this.jobs.set(id, job)
    this.order.push(id)
    while (this.order.length > MAX_JOBS) {
      const dropped = this.order.shift()
      this.jobs.delete(dropped)
    }
    let child
    try {
      child = spawn(resolved.path, args, {
        env: childEnv(settings),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      job.status = 'failed'
      job.error = String((error && error.message) || error)
      job.finishedAt = new Date().toISOString()
      return job
    }
    this.children.set(id, child)
    const append = (chunk) => {
      job.log += String(chunk)
      if (job.log.length > MAX_LOG) job.log = job.log.slice(-MAX_LOG)
    }
    child.stdout?.on('data', append)
    child.stderr?.on('data', append)
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
      job.status = 'failed'
      job.error = 'autoindex took longer than 2 hours and was stopped'
    }, INDEX_TIMEOUT_MS)
    child.on('error', (error) => {
      clearTimeout(timer)
      job.status = 'failed'
      job.error = String((error && error.message) || error)
      job.finishedAt = new Date().toISOString()
      this.children.delete(id)
    })
    child.on('exit', (code, signal) => {
      clearTimeout(timer)
      this.children.delete(id)
      if (this.disposed) return
      job.exitCode = code
      job.finishedAt = new Date().toISOString()
      if (job.status === 'running') {
        job.status = code === 0 ? 'done' : 'failed'
        if (code !== 0) job.error = job.error || `autoindex exited ${code}${signal ? ` (${signal})` : ''}`
      }
      if (code === 0) writeState(settings, { lastFolder: folder, lastPrefix: prefix })
    })
    return job
  }

  cancel(id) {
    const child = this.children.get(id)
    const job = this.jobs.get(id)
    if (!job) throw Object.assign(new Error('no such index job'), { statusCode: 404 })
    if (job.status !== 'running') return job
    if (child) {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
    }
    job.status = 'cancelled'
    job.finishedAt = new Date().toISOString()
    return job
  }

  dispose() {
    this.disposed = true
    for (const child of this.children.values()) {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
    }
    this.children.clear()
  }
}

function summarizeNode(node, settings) {
  return {
    url: settings.url,
    dataDir: settings.dataDir,
    reachable: Boolean(node && node.reachable),
    healthy: node ? node.healthy : false,
    authRequired: Boolean(node && node.authRequired),
    health: node ? node.health : null,
    indices: node ? node.indices : null,
    pid: node ? node.pid : null,
    lockPid: node ? node.lockPid : null,
    logFile: node ? node.logFile : null,
    error: node ? node.error : null,
  }
}

function reportError(error) {
  return {
    ok: false,
    error: String((error && error.message) || error || 'unknown error'),
    statusCode: Number(error && error.statusCode) || 500,
  }
}

/**
 * Build the settings-page API. `ctx` is the Host plugin context (used to read optional services
 * such as workingDirectory/workspaceRegistry); it is never used to bypass the page's auth.
 */
export function createUiApi({ ctx, settings, packageVersion, packageDir, setHostTools }) {
  const jobs = new IndexJobs(settings)
  const updater = createUpdateService({
    packageDir: packageDir || settings.root,
    root: settings.root,
    run,
    proxyUrl: () => settings.proxy || process.env.HTTPS_PROXY || process.env.HTTP_PROXY || undefined,
  })

  // "Check" and "Install latest" on the binary row. Install is a background download (the official
  // archive is ~36 MB), so the request returns a job immediately and the page polls it.
  let binaryJob = null
  let binaryJobSerial = 0

  function publicBinaryJob() {
    if (!binaryJob) return null
    const { log, ...visible } = binaryJob
    const lines = String(log || '').trim().split(/\r?\n/).filter(Boolean)
    return {
      ...visible,
      result: binaryJob.result
        ? {
            ok: Boolean(binaryJob.result.ok),
            version: binaryJob.result.version || null,
            binary: binaryJob.result.binary || null,
            alreadyInstalled: Boolean(binaryJob.result.alreadyInstalled),
            ms: binaryJob.result.ms ?? null,
          }
        : null,
      logTail: lines.slice(-8).join('\n'),
    }
  }

  async function binaryStatus() {
    const resolved = resolveBinary(settings)
    const target = intendedBinaryPath(settings)
    const version = await binaryVersion(resolved.path)
    return {
      ok: true,
      installed: Boolean(resolved.path),
      path: resolved.path,
      source: resolved.source,
      version,
      target,
      targetExists: fs.existsSync(target),
      checkedAt: new Date().toISOString(),
    }
  }

  function binaryAction(body) {
    const action = typeof body.action === 'string' ? body.action : 'check'
    if (action === 'check') return binaryStatus()
    if (action !== 'install') throw Object.assign(new Error('action must be "check" or "install"'), { statusCode: 400 })
    if (binaryJob && binaryJob.status === 'running') {
      return Promise.resolve({ ok: true, alreadyRunning: true, job: publicBinaryJob() })
    }
    const id = `binary-${Date.now()}-${(binaryJobSerial += 1)}`
    const job = {
      id,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      detail: 'starting the download…',
      version: null,
      log: '',
      error: null,
      result: null,
    }
    binaryJob = job
    const remember = (line) => {
      job.log += `${line}\n`
      if (job.log.length > MAX_LOG) job.log = job.log.slice(-MAX_LOG)
      job.detail = line
      const match = /version:\s*v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/i.exec(line)
      if (match) job.version = match[1]
    }
    // The download is one curl call with no byte callbacks, so report the growing archive size
    // instead: it is enough for the page to show that something is happening (and how far).
    const progress = setInterval(() => {
      if (job.status !== 'running') return
      try {
        const dir = path.join(settings.root, 'downloads')
        const files = fs.readdirSync(dir).filter((name) => /^xerj-.+\.(zip|tar\.gz)$/.test(name))
        if (!files.length) return
        let newest = null
        for (const name of files) {
          const stat = fs.statSync(path.join(dir, name))
          if (!newest || stat.mtimeMs > newest.stat.mtimeMs) newest = { name, stat }
        }
        if (!newest || newest.stat.size <= 0) return
        job.detail = `downloading ${newest.name} · ${(newest.stat.size / (1024 * 1024)).toFixed(1)} MB`
      } catch {
        /* the download directory may not exist yet */
      }
    }, 2000)
    progress.unref?.()
    const stopProgress = () => clearInterval(progress)
    installXerj(settings, { version: 'latest', onLog: remember })
      .then((result) => {
        stopProgress()
        job.finishedAt = new Date().toISOString()
        job.status = result && result.ok ? 'done' : 'error'
        job.error = result && result.ok ? null : String((result && result.error) || 'install failed')
        job.result = result || null
        if (result && result.version) job.version = result.version
        job.detail = result && result.ok
          ? `installed xerj ${result.version || ''}`.trim()
          : `FAILED: ${job.error}`
      })
      .catch((error) => {
        stopProgress()
        job.finishedAt = new Date().toISOString()
        job.status = 'error'
        job.error = String((error && error.message) || error)
        job.detail = `FAILED: ${job.error}`
      })
    return Promise.resolve({ ok: true, job: publicBinaryJob() })
  }

  async function toolsStatus() {
    let mcpEnabled = null
    try {
      const pm = ctx.get('pluginManager')
      if (pm && typeof pm.listPlugins === 'function') {
        const list = await pm.listPlugins()
        const row = Array.isArray(list) ? list.find((entry) => entry && entry.entryId === 'include:xerj-mcp') : null
        if (row) mcpEnabled = Boolean(row.enabled)
      }
    } catch {
      mcpEnabled = null
    }
    return { enabled: readToolsEnabled(settings), mcpEnabled }
  }

  async function toolsAction(body) {
    const enabled = body.enabled === true
    let pm
    try {
      pm = ctx.get('pluginManager')
    } catch {
      pm = undefined
    }
    if (!pm || typeof pm.setPluginEnabled !== 'function') {
      throw Object.assign(new Error('this Harness does not expose pluginManager.setPluginEnabled'), { statusCode: 400 })
    }
    let result = null
    if (!enabled) {
      if (typeof setHostTools === 'function') setHostTools(false)
      result = await pm.setPluginEnabled('include:xerj-mcp', false)
    } else {
      result = await pm.setPluginEnabled('include:xerj-mcp', true)
      if (typeof setHostTools === 'function') setHostTools(true)
    }
    writeToolsEnabled(settings, enabled)
    return { ok: true, enabled, result, tools: await toolsStatus() }
  }

  async function status() {
    const resolved = resolveBinary(settings)
    const [version, node, tools] = await Promise.all([
      binaryVersion(resolved.path),
      nodeStatus(settings).catch(() => null),
      toolsStatus(),
    ])
    const state = readState(settings)
    const workspaces = workspaceInfo(ctx)
    return {
      ok: true,
      packageVersion: packageVersion || null,
      auth: authReport(ctx),
      binary: {
        installed: Boolean(resolved.path),
        path: resolved.path,
        source: resolved.source,
        version,
        target: intendedBinaryPath(settings),
        targetExists: fs.existsSync(intendedBinaryPath(settings)),
      },
      node: summarizeNode(node, settings),
      workspaces,
      embedMode: EMBED_MODES.includes(state.embedMode) ? state.embedMode : 'auto',
      lastFolder: typeof state.lastFolder === 'string' ? state.lastFolder : null,
      lastPrefix: typeof state.lastPrefix === 'string' ? state.lastPrefix : null,
      jobs: jobs.list(),
      tools,
    }
  }

  async function nodeAction(body) {
    const action = typeof body.action === 'string' ? body.action : 'status'
    const mode = EMBED_MODES.includes(body.embedMode) ? body.embedMode : undefined
    if (action === 'status') return { ok: true, node: summarizeNode(await nodeStatus(settings), settings) }
    const resolved = resolveBinary(settings)
    if (!resolved.path && action !== 'stop') throw Object.assign(new Error('the xerj binary is not installed; install it first'), { statusCode: 400 })
    if (action === 'stop') {
      const result = await stopNode(settings)
      return { ok: result.ok, action, result, node: summarizeNode(await nodeStatus(settings), settings) }
    }
    if (action !== 'start' && action !== 'restart') {
      throw Object.assign(new Error('action must be start, stop, restart or status'), { statusCode: 400 })
    }
    if (mode) writeState(settings, { embedMode: mode })
    if (action === 'restart') {
      const stopped = await stopNode(settings)
      if (!stopped.ok) return { ok: false, action, error: stopped.message, result: stopped }
    }
    const started = await startNode(settings, { binary: resolved.path, embedMode: mode })
    return {
      ok: started.ok,
      action,
      result: started,
      node: summarizeNode(await nodeStatus(settings), settings),
      embedMode: readState(settings).embedMode || 'auto',
    }
  }

  async function indexAction(body) {
    const folder = validateFolder(body.folder, settings)
    const prefix = sanitizePrefix(body.prefix)
    const state = readState(settings)
    const job = jobs.start(folder, prefix)
    writeState(settings, { lastFolder: folder, lastPrefix: prefix, lastIndexAt: new Date().toISOString(), ...(state.embedMode ? {} : {}) })
    return { ok: true, job: { ...job, log: undefined, logTail: job.log.split('\n').slice(-40).join('\n') } }
  }

  function jobAction(body) {
    const id = String(body.id || '')
    if (!id) throw Object.assign(new Error('job id is required'), { statusCode: 400 })
    if (body.action === 'cancel') return { ok: true, job: jobs.cancel(id) }
    const job = jobs.get(id)
    if (!job) throw Object.assign(new Error('no such index job'), { statusCode: 404 })
    return { ok: true, job }
  }

  async function dispatch(pathname, req, res) {
    try {
      if (pathname === ROUTES.status && req.method === 'GET') {
        json(res, 200, await status())
        return
      }
      if (pathname === ROUTES.node && req.method === 'POST') {
        const body = await readBody(req)
        const value = await nodeAction(body)
        json(res, value.ok ? 200 : 502, value)
        return
      }
      if (pathname === ROUTES.index && req.method === 'POST') {
        const body = await readBody(req)
        json(res, 200, await indexAction(body))
        return
      }
      if (pathname === ROUTES.job) {
        if (req.method === 'GET') {
          const id = String(new URL(req.url || '/', 'http://localhost').searchParams.get('id') || '')
          json(res, 200, jobAction({ id }))
          return
        }
        if (req.method === 'POST') {
          json(res, 200, jobAction(await readBody(req)))
          return
        }
      }
      if (pathname === ROUTES.binary) {
        if (req.method === 'GET') {
          json(res, 200, { ok: true, binary: await binaryStatus(), job: publicBinaryJob() })
          return
        }
        if (req.method === 'POST') {
          json(res, 200, await binaryAction(await readBody(req)))
          return
        }
      }
      if (pathname === ROUTES.tools && req.method === 'POST') {
        json(res, 200, await toolsAction(await readBody(req)))
        return
      }
      if (pathname === ROUTES.update) {
        if (req.method === 'GET') {
          const force = String(new URL(req.url || '/', 'http://localhost').searchParams.get('force') || '') === '1'
          json(res, 200, await updater.report({ force }))
          return
        }
        if (req.method === 'POST') {
          const body = await readBody(req)
          if (body.action !== 'install') throw Object.assign(new Error('action must be "install"'), { statusCode: 400 })
          let pm
          try {
            pm = ctx.get('pluginManager')
          } catch {
            pm = undefined
          }
          json(res, 200, { ok: true, job: updater.install(pm) })
          return
        }
      }
      if (pathname === ROUTES.restart && req.method === 'POST') {
        json(res, 200, updater.restart())
        return
      }
      json(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      const { ok, error: message, statusCode } = reportError(error)
      json(res, statusCode, { ok, error: message })
    }
  }

  return {
    dispatch,
    status,
    nodeAction,
    indexAction,
    jobAction,
    toolsAction,
    binaryStatus,
    binaryAction,
    updater,
    jobs,
    dispose: () => jobs.dispose(),
    readNodeLog: (lines) => readNodeLog(settings, lines),
  }
}

/**
 * Guard for every settings-page route: loopback Host fence, same-origin fence, then a POSITIVE DSH
 * session confirmation. The session check is what the maintainer asked for: when DSH cannot verify
 * the caller's session (no admission hook, a rejected credential, an aborted peer, or a thrown
 * verifier) the request is refused before the handler runs — so the install interface never starts a
 * download for an unauthenticated caller. It fails closed, including on carriers that ignore route
 * `auth` or expose no connection hook at all.
 */
export function makeGuard(ctx) {
  return function guard(req, res) {
    const host = String(req.headers.host || '')
    if (!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host)) {
      json(res, 403, { ok: false, error: 'forbidden host' })
      return false
    }
    const origin = req.headers.origin
    if (origin) {
      try {
        const parsed = new URL(origin)
        if (parsed.host !== host) {
          json(res, 403, { ok: false, error: 'cross-origin request refused' })
          return false
        }
      } catch {
        json(res, 403, { ok: false, error: 'invalid origin' })
        return false
      }
    }
    let connection
    try {
      connection = privilegedContext(ctx).get('connection')
    } catch {
      connection = undefined
    }
    const session = confirmDshSession(connection, req)
    if (session.confirmed !== true) {
      const status = session.status === 403 ? 403 : 401
      json(res, status, {
        ok: false,
        error: status === 401
          ? 'this request could not be confirmed as a DeepSeek Harness session'
          : 'the DeepSeek Harness session was refused',
        detail: session.reason || undefined,
      })
      return false
    }
    return true
  }
}

/** Which session-confirmation hooks this DSH build offers (reported by /status for diagnostics). */
export function authReport(ctx) {
  let connection
  try {
    connection = privilegedContext(ctx).get('connection')
  } catch {
    connection = undefined
  }
  return { session: sessionProbe(connection) }
}
