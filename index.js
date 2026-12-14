// dsh-xerj — Host half.
//
// Two pieces make XERJ usable from DeepSeek Harness:
//   1. This Host plugin: four tools that answer "is it ready?", download the official binary,
//      drive the local node, and run any xerj CLI command — so a fresh machine can be set up
//      without leaving the harness or hand-editing configs.
//   2. The `xerj-mcp` row in cordis.patch.yml: the shipped @deepseek-ai/dsh-mcp-client, which
//      starts `xerj mcp` through scripts/mcp-launcher.cjs and registers the node's tools as
//      mcp__xerj__<tool>.
//
// Everything is read from the row config (see cordis.patch.yml) and mirrored into
// <root>/config.json for the launcher. Removing the plugin removes neither the installed binary
// nor the XERJ data directory.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { probeNode, humanBytes } from './lib/probe.mjs'
import { approvalDeniedOutput, requestInstallApproval } from './lib/approval.mjs'
import { installXerj, installedVersion, targetInfo, defaultVersion, pruneOldBinaries } from './lib/install.mjs'
import { startNode, stopNode, nodeStatus, readNodeLog, findPortOwner } from './lib/node.mjs'
import { run } from './lib/run.mjs'
import { createUiApi, makeGuard, readToolsEnabled, ROUTES, EMBED_MODES } from './lib/ui.mjs'
import { safeRouteAuth } from './lib/session.mjs'
import {
  EXE,
  SERVER_NAME,
  UPSTREAM,
  childEnv,
  ensureRoot,
  launcherPath,
  nodeLogPath,
  normalizeConfig,
  resolveBinary,
  writeRuntimeConfig,
} from './lib/xerj.mjs'

const PACKAGE_DIR = path.dirname(fileURLToPath(import.meta.url))
const PACKAGE_JSON = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8'))

export const inject = ['tools']

const VERSION_TTL_MS = 5 * 60 * 1000
const versionCache = new Map()

async function binaryVersion(binary, { refresh = false, signal } = {}) {
  if (!binary) return null
  let mtime = 0
  try {
    mtime = fs.statSync(binary).mtimeMs
  } catch {
    /* the file can disappear between resolution and probing */
  }
  const key = `${binary}:${mtime}`
  const cached = versionCache.get(key)
  if (!refresh && cached && Date.now() - cached.at < VERSION_TTL_MS) return cached.version
  const result = await run(binary, ['--version'], { timeoutMs: 15_000, signal })
  const match = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/.exec(`${result.stdout || ''}\n${result.stderr || ''}`)
  const version = match ? match[1] : null
  versionCache.set(key, { at: Date.now(), version })
  return version
}

function render(lines) {
  return [{ type: 'text', text: lines.filter((line) => line !== undefined && line !== null).join('\n') }]
}

function yesNo(value) {
  return value ? 'yes' : 'no'
}

function formatOutput(name, value, limit = 8_000) {
  const text = String(value ?? '').trimEnd()
  if (!text) return `${name}: (empty)`
  if (text.length <= limit) return `${name}:\n${text}`
  return `${name}:\n${text.slice(0, limit)}\n... [${text.length - limit} more characters trimmed]`
}

function probeSummary(node) {
  if (!node) return ['node: not probed']
  if (!node.reachable) {
    return [
      `node: DOWN at ${node.url}`,
      node.error ? `reason: ${node.error}` : 'reason: nothing answered on the loopback interface',
    ]
  }
  const lines = [`node: UP at ${node.url}`]
  if (node.authRequired) lines.push('auth: the node requires an API key (config.auth = "ApiKey <key>")')
  if (node.info) {
    const bits = []
    // version.number is the Elasticsearch-compatible number the node reports, not XERJ's own
    // version (the binary version is in the xerj line above).
    if (node.info.version) bits.push(`ES-compat API ${node.info.version}`)
    if (node.info.cluster) bits.push(`cluster ${node.info.cluster}`)
    if (bits.length) lines.push(`node info: ${bits.join(', ')}`)
  }
  if (node.health) {
    const bits = []
    if (node.health.status) bits.push(node.health.status)
    if (node.health.nodes !== null) bits.push(`${node.health.nodes} node(s)`)
    if (node.health.indices !== null) bits.push(`${node.health.indices} index(es)`)
    if (bits.length) lines.push(`health: ${bits.join(', ')}`)
  }
  if (node.indices) {
    const notes = [`indices: ${node.indices.count} (${node.indices.docs} document(s), ${humanBytes(node.indices.sizeBytes)})`]
    if (node.indices.systemCount) notes.push(`system indices: ${node.indices.systemCount} (.xerj-*, hidden from _cat by default)`)
    lines.push(...notes)
    if (node.indices.names.length) lines.push(`names: ${node.indices.names.slice(0, 12).join(', ')}${node.indices.names.length > 12 ? ', ...' : ''}`)
  }
  if (node.error) lines.push(`note: ${node.error}`)
  return lines
}

function statusReport(settings, resolved, version, node) {
  const hints = []
  if (!resolved.path) {
    hints.push(
      `The xerj binary was not found. Call xerj_install to download the official build ` +
        `(pinned ${defaultVersion(settings)}) into ${path.join(settings.root, 'bin', EXE)}, ` +
        'or install it yourself from https://xerj.org/get and set binPath.',
    )
  }
  if (resolved.path && !node.reachable) {
    hints.push(
      `No XERJ node answers at ${settings.url}. Call xerj_node with action "start" to run ` +
        `"xerj --insecure --detach --data-dir ${settings.dataDir} --port ${settings.port}" ` +
        '(the plugin sets XERJ_NO_AUTOSTART=1 by default so no node is spawned behind your back; ' +
        'set noAutostart: false in the row config to let `xerj mcp` start one instead).',
    )
  }
  if (node.reachable && node.authRequired) {
    hints.push('The node is auth-on: set config.auth to "ApiKey <key>" (the key is <data-dir>/admin.key) and reload the plugin.')
  }
  if (node.reachable && node.indices && node.indices.count === 0) {
    hints.push('The node has no user data yet. Call xerj_cli with ["autoindex", "<folder>"] to index a project, then search with the mcp__xerj__* tools.')
  }
  if (resolved.path && node.reachable && node.indices && node.indices.count > 0) {
    hints.push('Ready. Search with the mcp__xerj__* MCP tools, or any Elasticsearch client pointed at ' + settings.url + '.')
  }
  if (resolved.path && node.reachable) {
    hints.push(
      'If the mcp__xerj__* tools are missing, reload the dsh-xerj plugin: the MCP row may have ' +
        'started before the binary was installed. It serves 25 tools on xerj ' + defaultVersion(settings) + '.',
    )
  }
  return {
    ok: Boolean(resolved.path && node.reachable),
    binary: {
      path: resolved.path,
      source: resolved.source,
      version,
      installTarget: targetInfo(settings),
      candidates: resolved.candidates.slice(0, 10),
    },
    node: {
      url: node.url,
      reachable: node.reachable,
      authRequired: node.authRequired,
      healthy: node.healthy,
      info: node.info,
      health: node.health,
      indices: node.indices,
      error: node.error,
    },
    config: {
      root: settings.root,
      dataDir: settings.dataDir,
      logFile: nodeLogPath(settings),
      url: settings.url,
      port: settings.port,
      auth: settings.auth ? '(set)' : null,
      xerjVersion: defaultVersion(settings),
      disableFeedback: settings.disableFeedback,
      noAutostart: settings.noAutostart,
    },
    mcp: {
      serverName: SERVER_NAME,
      toolPrefix: `mcp__${SERVER_NAME}__`,
      rowId: 'xerj-mcp',
      package: '@deepseek-ai/dsh-mcp-client',
    },
    upstream: UPSTREAM,
    hints,
  }
}

function statusTool(settings) {
  return {
    name: 'xerj_status',
    description:
      'Report whether XERJ is usable from this Harness right now: the xerj binary (path, version, install target), whether a node answers at the configured URL (health, index count, document count) and the exact next step when something is missing. Read-only. MCP tools appear as mcp__xerj__* once the xerj-mcp row connects.',
    parameters: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: 'Re-probe `xerj --version` instead of using a 5-minute cache.' },
      },
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => render([
        value.binary.path ? `xerj: ${value.binary.path} (${value.binary.version || 'version unknown'}, from ${value.binary.source})` : 'xerj: NOT INSTALLED',
        ...probeSummary(value.node),
        '',
        'MCP: tools register as mcp__xerj__<tool> from the xerj-mcp row.',
        '',
        'Next:',
        ...(value.hints.length ? value.hints.map((hint) => `- ${hint}`) : ['- nothing to do']),
      ]),
    },
    async execute(args, exec) {
      const refresh = args?.refresh === true
      const resolved = resolveBinary(settings)
      const version = await binaryVersion(resolved.path, { refresh, signal: exec?.signal })
      const node = await probeNode(settings, { timeoutMs: 2_000 })
      return statusReport(settings, resolved, version, node)
    },
  }
}

export function installTool(ctx, settings, deps = {}) {
  const install = typeof deps.installBinary === 'function' ? deps.installBinary : installXerj
  return {
    name: 'xerj_install',
    description:
      'Download and install the official XERJ binary for this machine from github.com/xerj-org/xerj releases into the plugin data directory, verifying the release SHA-256 before unpacking. A model-initiated install FIRST asks the Host user for a one-shot approval through the Harness approval seam; without an available approval channel it fails closed and downloads nothing. (The Settings page Install button is a direct user action and needs no prompt.) The default version is pinned by the plugin (package.json xerjVersion); pass "latest" to resolve the newest GitHub release. Nothing outside the plugin data directory is modified. Downloads use curl, honour config.proxy, then HTTPS_PROXY/HTTP_PROXY, then the OS proxy setting, and fall back to GitHub mirrors when direct access is slow or blocked; the 36 MB archive can take several minutes on a slow link. After installing, reload the dsh-xerj plugin if the mcp__xerj__* tools were missing.',
    parameters: {
      type: 'object',
      properties: {
        version: { type: 'string', description: 'Release version such as "1.0.0-rc.105" or "latest" (default: the plugin-pinned version).' },
        force: { type: 'boolean', description: 'Re-download even when that version is already installed.' },
      },
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => {
        if (value && value.denied) return render([value.output || 'install not started'])
        return render([
          value.ok
            ? `xerj ${value.version} installed at ${value.binary}${value.alreadyInstalled ? ' (already present)' : ''}`
            : `install failed: ${value.error || 'unknown error'}`,
          value.sha256 ? `sha256: ${value.sha256}` : '',
          value.url ? `release: ${value.url}` : '',
          '',
          formatOutput('installer log', (value.log || []).join('\n'), 4_000),
          '',
          value.ok
            ? 'Next: call xerj_status, then xerj_node (action "start") if no node answers. Reload the dsh-xerj plugin when the mcp__xerj__* tools are missing.'
            : 'Check the network/proxy (config.proxy), or install XERJ by hand from https://xerj.org/get and point binPath at it.',
        ])
      },
    },
    async execute(args, exec) {
      const requested = typeof args?.version === 'string' && args.version.trim() ? args.version.trim() : undefined
      const version = requested || defaultVersion(settings) || 'latest'

      // Consent gate: the model does not get to download and install a binary on its own. Every
      // call asks once; only `allowed-once` proceeds, everything else fails closed before any
      // network or filesystem work. The outcome is written to <root>/consent.log.
      const approval = await requestInstallApproval(ctx, exec, { version, root: settings.root })
      if (approval.outcome !== 'allowed-once') {
        const output = approvalDeniedOutput(approval.outcome)
        return { ok: false, denied: true, approval: approval.outcome, version: null, binary: null, log: [], output, error: output }
      }

      const result = await install(settings, {
        version: requested,
        force: args?.force === true,
        signal: exec?.signal,
      })
      return { ...result, approval: 'allowed-once' }
    },
  }
}

function nodeTool(settings) {
  return {
    name: 'xerj_node',
    description:
      'Inspect, start, stop or read the log of the local XERJ node. "start" runs `xerj --insecure --detach --data-dir <dataDir> --port <port>` (loopback only, no auth — the documented one-user dev setup) and waits until it serves; note that --port N also claims N+1 (native REST) and N+2 (gRPC), and a busy port is fatal. "stop" reads <dataDir>/node.lock.pid, checks the command line really is xerj, and terminates it. "logs" tails <dataDir>/node.log. Works on Windows, macOS and Linux.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'start', 'stop', 'logs'], description: 'What to do (default "status").' },
        lines: { type: 'integer', description: 'How many log lines "logs"/"start" returns (default 60, max 400).' },
        embedMode: {
          type: 'string',
          enum: EMBED_MODES,
          description: 'Embedding backend for "start": auto (XERJ default), lexical, neural or proxy. Changing it on a running node needs a restart, and the existing vector index must be rebuilt.',
        },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => {
        if (value.action === 'stop') {
          return render([`${value.ok ? 'stop' : 'stop FAILED'}: ${value.message}`, value.pid ? `pid: ${value.pid}` : ''].filter(Boolean))
        }
        const lines = [value.action === 'logs' ? `log: ${value.file}` : `xerj_node ${value.action}`]
        if (value.action === 'start') {
          lines.push(`command: ${value.command}`, `exit: ${value.exitCode}${value.timedOut ? ' (timed out)' : ''}`)
          if (value.output) lines.push(formatOutput('output', value.output, 2_000))
        }
        lines.push(...probeSummary(value.node))
        if (value.logTail) lines.push('', formatOutput(`log tail (${value.logFile})`, value.logTail, 4_000))
        if (value.text !== undefined) lines.push('', value.text ? formatOutput(value.file, value.text, 6_000) : '(log file is empty or missing)')
        return render(lines)
      },
    },
    async execute(args, exec) {
      const action = args?.action || 'status'
      const lines = Math.min(400, Math.max(1, Number.isFinite(args?.lines) ? Math.trunc(args.lines) : 60))
      if (action === 'start') {
        const resolved = resolveBinary(settings)
        const embedMode = EMBED_MODES.includes(args?.embedMode) ? args.embedMode : undefined
        const result = await startNode(settings, { binary: resolved.path, signal: exec?.signal, embedMode })
        return { action, embedMode: embedMode || 'auto', ...result, logTail: result.logTail?.split(/\r?\n/).slice(-lines).join('\n') }
      }
      if (action === 'stop') return { action, ...(await stopNode(settings)) }
      if (action === 'logs') {
        const log = readNodeLog(settings, lines)
        const node = await nodeStatus(settings)
        return { action, file: log.file, text: log.text, node }
      }
      const node = await nodeStatus(settings)
      return { action: 'status', node, logFile: node.logFile, logTail: readNodeLog(settings, lines).text }
    },
  }
}

function cliTool(settings) {
  return {
    name: 'xerj_cli',
    description:
      'Run the resolved xerj binary with any arguments and return exit code, stdout and stderr (no shell, argv array passed verbatim). Use it for the workflows that are not MCP tools: `autoindex <folder>` (index a project), `search "<query>"`, `def "<symbol>"`, `autoindex map`, `init`, `gain`, `--version`. Large trees need a larger timeoutMs. The child receives XERJ_URL, XERJ_AUTH/XERJ_API_KEY (when config.auth is set) and XERJ_DISABLE_FEEDBACK from the plugin config. XERJ quirk: `xerj autoindex` ignores XERJ_URL and takes its endpoint from `--url`, so on a non-default port pass `--url <url>` yourself.',
    parameters: {
      type: 'object',
      properties: {
        args: { type: 'array', items: { type: 'string' }, description: 'Exact CLI arguments, e.g. ["autoindex", "C:\\\\work\\\\repo"] or ["search", "how do we rotate the WAL segment"].' },
        cwd: { type: 'string', description: 'Working directory for the command (defaults to the Harness process directory).' },
        timeoutMs: { type: 'integer', description: 'Kill the command after this many milliseconds (default 180000, max 3600000).' },
        maxOutputChars: { type: 'integer', description: 'Trim each stream to this many characters for the model (default 8000, max 60000).' },
      },
      required: ['args'],
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => {
        const lines = [`$ ${value.command}`, `exit ${value.exitCode ?? 'null'}${value.timedOut ? ' (timed out, killed)' : ''} in ${value.ms} ms`]
        if (value.error) lines.push(`error: ${value.error}`)
        lines.push(formatOutput('stdout', value.stdout, 6_000))
        lines.push(formatOutput('stderr', value.stderr, 6_000))
        return render(lines)
      },
    },
    async execute(args, exec) {
      const resolved = resolveBinary(settings)
      if (!resolved.path) {
        throw new Error('the xerj binary is not installed; run xerj_install first, or set binPath in the plugin config')
      }
      const argv = Array.isArray(args?.args) ? args.args.map(String) : []
      if (argv.length === 0) throw new Error('args must contain at least one CLI argument, e.g. ["--version"]')
      const timeoutMs = Number.isFinite(args?.timeoutMs) ? Math.min(3_600_000, Math.max(1_000, Math.trunc(args.timeoutMs))) : 180_000
      const cwd = typeof args?.cwd === 'string' && args.cwd.trim() ? path.resolve(args.cwd.trim()) : undefined
      const maxChars = Math.min(60_000, Math.max(500, Number.isFinite(args?.maxOutputChars) ? Math.trunc(args.maxOutputChars) : 8_000))
      const result = await run(resolved.path, argv, {
        cwd,
        timeoutMs,
        env: childEnv(settings),
        signal: exec?.signal,
      })
      const trim = (text) => {
        const value = String(text || '').trimEnd()
        return value.length <= maxChars ? value : `${value.slice(0, maxChars)}\n... [${value.length - maxChars} more characters trimmed; raise maxOutputChars]`
      }
      return {
        ok: result.code === 0,
        exitCode: result.timedOut ? null : result.code,
        timedOut: Boolean(result.timedOut),
        stdout: trim(result.stdout),
        stderr: trim(result.stderr),
        error: result.error || null,
        command: [resolved.path, ...argv].map((part) => (/[\s"]/.test(part) ? JSON.stringify(part) : part)).join(' '),
        cwd: cwd || process.cwd(),
        url: settings.url,
        ms: result.ms,
      }
    },
  }
}

function installLauncher(settings) {
  ensureRoot(settings)
  const source = path.join(PACKAGE_DIR, 'scripts', 'mcp-launcher.cjs')
  const target = launcherPath(settings)
  fs.copyFileSync(source, target)
  // The detached restarter is spawned from the plugin data directory so it survives the Harness
  // it is about to stop (and a replaced package directory).
  const restartSource = path.join(PACKAGE_DIR, 'scripts', 'restart-dsh.mjs')
  if (fs.existsSync(restartSource)) fs.copyFileSync(restartSource, path.join(settings.root, 'restart-dsh.mjs'))
  writeRuntimeConfig(settings)
  // A previous install that replaced an in-use xerj.exe left a .old-* image behind (Windows
  // cannot delete a mapped file). The old MCP process is gone by the time a fresh plugin load
  // runs, so this is the moment it can be reclaimed.
  pruneOldBinaries(path.join(settings.root, 'bin'))
  return target
}

export function apply(ctx, config) {
  const settings = normalizeConfig(config)
  let launcher = null
  let launcherError = null
  try {
    launcher = installLauncher(settings)
  } catch (error) {
    launcherError = String((error && error.message) || error)
    // The MCP row's inline bootstrap reports the same condition; the Host tools keep working.
    console.error(`[dsh-xerj] could not prepare ${settings.root}: ${launcherError}`)
  }

  const definitions = [statusTool(settings), installTool(ctx, settings), nodeTool(settings), cliTool(settings)]
  let toolsOn = readToolsEnabled(settings)
  let toolDisposers = []
  const registerTools = () => {
    if (!toolsOn || toolDisposers.length > 0) return
    for (const definition of definitions) toolDisposers.push(ctx.tools.register(definition))
  }
  const unregisterTools = () => {
    while (toolDisposers.length > 0) {
      try {
        toolDisposers.pop()?.()
      } catch {
        /* keep unloading */
      }
    }
  }
  const setHostTools = (enabled) => {
    toolsOn = Boolean(enabled)
    if (toolsOn) registerTools()
    else unregisterTools()
  }
  ctx.effect(() => {
    try {
      if (toolsOn) registerTools()
      return () => unregisterTools()
    } catch (error) {
      unregisterTools()
      throw error
    }
  }, 'dsh-xerj: XERJ tools')

  // Settings page (Settings → dsh-xerj): status, node lifecycle, folder indexing, the XERJ tool
  // switch, update check/install and Harness restart. The page is a thin client over these routes;
  // the routes reuse the same node/probe/update code as the tools. Web profiles have webServer; a
  // non-web profile simply never activates this injection.
  ctx.inject(['webServer'], (webCtx) => {
    const api = createUiApi({
      ctx,
      settings,
      packageVersion: PACKAGE_JSON.version,
      packageDir: PACKAGE_DIR,
      setHostTools,
    })
    const guard = makeGuard(ctx)
    // Route-level DSH session policy (current DSH decides it in `webserver/authorize`). Older
    // carriers ignore the unknown `auth` key; the guard's own session confirmation still runs, so
    // an unauthenticated caller is refused on every DSH line.
    const route = (routePath) => {
      const base = { kind: 'exact', path: routePath, handler: (req, res) => {
        if (!guard(req, res)) return
        void api.dispatch(routePath, req, res)
      } }
      try {
        return webCtx.webServer.register({ ...base, auth: safeRouteAuth })
      } catch {
        return webCtx.webServer.register(base)
      }
    }
    webCtx.effect(() => {
      const disposers = Object.values(ROUTES).map((routePath) => route(routePath))
      return () => {
        for (const dispose of disposers) {
          try {
            dispose?.()
          } catch {
            /* keep unloading */
          }
        }
        api.dispose()
      }
    }, 'dsh-xerj: settings page API')
  })

  return {
    settings,
    root: settings.root,
    launcher,
    launcherError,
    packageVersion: PACKAGE_JSON.version,
  }
}

// Exported for tests and for the release checks.
export const internals = {
  PACKAGE_DIR,
  binaryVersion,
  statusReport,
  probeSummary,
  findPortOwner,
  installedVersion,
  defaultVersion,
}
