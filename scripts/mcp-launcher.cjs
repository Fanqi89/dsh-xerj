'use strict'
// dsh-xerj — stdio MCP launcher.
//
// The plugin's cordis.patch.yml inserts one @deepseek-ai/dsh-mcp-client row whose command is the
// Harness executable itself (ELECTRON_RUN_AS_NODE=1) running a tiny inline bootstrap; that
// bootstrap requires this file from <DSH_HOME>/plugins-data/dsh-xerj/mcp-launcher.cjs. Keeping
// the real logic here (instead of inline YAML) means it can be unit-tested and read, and the
// patch stays small.
//
// It resolves the xerj binary, builds the child environment, spawns `xerj mcp` with stdio
// inherited (so stdin/stdout are the MCP stream), forwards termination signals, and never lets a
// stuck child keep the Harness from shutting down.
//
// Diagnostics go to stderr and <root>/launcher.log; stdout must stay pure JSON-RPC, which is why
// nothing here writes to stdout.

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawn } = require('node:child_process')

const IS_WINDOWS = process.platform === 'win32'
const EXE = IS_WINDOWS ? 'xerj.exe' : 'xerj'
const LOG_LIMIT = 128 * 1024

function root() {
  if (process.env.DSH_XERJ_ROOT && process.env.DSH_XERJ_ROOT.trim()) return path.resolve(process.env.DSH_XERJ_ROOT.trim())
  const home = process.env.DSH_HOME && process.env.DSH_HOME.trim()
    ? process.env.DSH_HOME.trim()
    : path.join(process.env.USERPROFILE || process.env.HOME || os.homedir(), '.dsh')
  return path.join(home, 'plugins-data', 'dsh-xerj')
}

function readConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(root(), 'config.json'), 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function isFile(candidate) {
  try {
    return Boolean(candidate) && fs.statSync(candidate).isFile()
  } catch {
    return false
  }
}

function pathEntries() {
  return String(process.env.PATH || process.env.Path || '')
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function commonLocations() {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir()
  const out = []
  if (IS_WINDOWS) {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    out.push(
      path.join(localAppData, 'Programs', 'xerj', EXE),
      path.join(localAppData, 'xerj', EXE),
      path.join(home, '.local', 'bin', EXE),
      path.join(home, '.xerj', 'bin', EXE),
      path.join(home, 'xerj', EXE)
    )
  } else {
    out.push(
      path.join(home, '.local', 'bin', 'xerj'),
      '/usr/local/bin/xerj',
      '/opt/homebrew/bin/xerj',
      path.join(home, '.xerj', 'bin', 'xerj'),
      path.join(home, 'xerj', 'xerj')
    )
  }
  return out
}

function binaryCandidates(config) {
  const out = []
  const push = (candidate) => {
    if (!candidate) return
    const resolved = path.resolve(candidate)
    if (!out.includes(resolved)) out.push(resolved)
  }
  push(config.binPath)
  push(process.env.XERJ_BIN)
  push(path.join(root(), 'bin', EXE))
  for (const entry of pathEntries()) push(path.join(entry, EXE))
  for (const candidate of commonLocations()) push(candidate)
  return out
}

function resolveBinary(config) {
  for (const candidate of binaryCandidates(config)) {
    if (isFile(candidate)) return candidate
  }
  return null
}

function childEnv(config) {
  const env = { ...process.env }
  env.XERJ_URL = config.url || env.XERJ_URL || 'http://127.0.0.1:9200'
  if (config.auth) env.XERJ_AUTH = config.auth
  if (config.disableFeedback !== false) env.XERJ_DISABLE_FEEDBACK = 'true'
  // The plugin owns the node lifecycle (xerj_node); do not let `xerj mcp` spawn a hidden one.
  if (config.noAutostart !== false) env.XERJ_NO_AUTOSTART = '1'
  return env
}

function log(message) {
  try {
    const dir = root()
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'launcher.log')
    try {
      const stat = fs.statSync(file)
      if (stat.size > LOG_LIMIT) {
        const body = fs.readFileSync(file)
        fs.writeFileSync(file, body.subarray(body.length - Math.floor(LOG_LIMIT / 2)))
      }
    } catch {
      /* first write */
    }
    fs.appendFileSync(file, `${new Date().toISOString()} ${message}\n`)
  } catch {
    /* logging must never break the MCP stream */
  }
}

function describe() {
  const config = readConfig()
  const binary = resolveBinary(config)
  return {
    root: root(),
    binary,
    candidates: binaryCandidates(config),
    url: config.url || process.env.XERJ_URL || 'http://127.0.0.1:9200',
    auth: config.auth ? '(set)' : null,
    disableFeedback: config.disableFeedback !== false,
    noAutostart: config.noAutostart !== false,
    extraArgs: Array.isArray(config.extraArgs) ? config.extraArgs : [],
  }
}

function start() {
  const config = readConfig()
  const binary = resolveBinary(config)
  if (!binary) {
    log('xerj binary not found')
    console.error(
      '[dsh-xerj] xerj binary not found. Install it with the xerj_install tool in the Harness ' +
        '(or https://xerj.org/get), then reload the dsh-xerj plugin. Locations checked: ' +
        binaryCandidates(config).slice(0, 8).join(', ')
    )
    process.exit(2)
  }
  const args = ['mcp', ...(Array.isArray(config.extraArgs) ? config.extraArgs : [])]
  log(`launch ${binary} ${args.join(' ')} url=${config.url || 'default'}`)
  let child
  try {
    child = spawn(binary, args, {
      stdio: 'inherit',
      windowsHide: true,
      env: childEnv(config),
    })
  } catch (error) {
    log(`spawn failed: ${error && error.message}`)
    console.error(`[dsh-xerj] could not start ${binary}: ${(error && error.message) || error}`)
    process.exit(1)
    return
  }

  let stopping = false
  let forceTimer = null
  const stop = () => {
    if (stopping) return
    stopping = true
    log('stop requested')
    try {
      child.kill('SIGTERM')
    } catch {
      /* already gone */
    }
    const escalations = [
      setTimeout(() => {
        try {
          child.kill('SIGTERM')
        } catch {
          /* ignore */
        }
      }, 200),
      setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          /* ignore */
        }
      }, 1_500),
    ]
    for (const timer of escalations) if (typeof timer.unref === 'function') timer.unref()
    // Never let a stuck MCP server hold the Harness shutdown open.
    forceTimer = setTimeout(() => process.exit(0), 3_000)
    if (typeof forceTimer.unref === 'function') forceTimer.unref()
  }

  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    try {
      process.on(signal, stop)
    } catch {
      /* not all signals exist on every platform */
    }
  }
  child.on('error', (error) => {
    log(`child error: ${error && error.message}`)
    console.error(`[dsh-xerj] xerj mcp failed: ${(error && error.message) || error}`)
    process.exit(1)
  })
  child.on('exit', (code, signal) => {
    log(`child exit code=${code} signal=${signal || ''}`)
    process.exit(stopping ? 0 : code === null || code === undefined ? 1 : code)
  })
}

if (require.main === module) {
  const argv = process.argv.slice(2)
  if (argv.includes('--print')) {
    process.stdout.write(`${JSON.stringify(describe(), null, 2)}\n`)
  } else {
    start()
  }
}

module.exports = { start, describe, resolveBinary, binaryCandidates, root }
