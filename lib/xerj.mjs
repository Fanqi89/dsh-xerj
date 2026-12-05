// Shared XERJ facts for the dsh-xerj Host half: where the plugin keeps its state, how the
// `xerj` binary is found, and which environment the CLI / MCP server should see.
//
// The same rules are mirrored in scripts/mcp-launcher.cjs (the MCP row starts through an
// inline bootstrap that cannot import this module), so path candidates and env keys are
// duplicated there on purpose. tests/run.mjs cross-checks both sides.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const IS_WINDOWS = process.platform === 'win32'
export const EXE = IS_WINDOWS ? 'xerj.exe' : 'xerj'
export const DEFAULT_URL = 'http://127.0.0.1:9200'
export const PLUGIN_DATA_DIR = 'dsh-xerj'
export const UPSTREAM = 'https://github.com/xerj-org/xerj'
export const DOWNLOAD_BASE = 'https://github.com/xerj-org/xerj/releases/download'
export const SERVER_NAME = 'xerj'

export function dshHome(env = process.env) {
  const fromEnv = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  if (fromEnv) return fromEnv
  return path.join(os.homedir(), '.dsh')
}

export function defaultRoot(env = process.env) {
  const fromEnv = typeof env.DSH_XERJ_ROOT === 'string' ? env.DSH_XERJ_ROOT.trim() : ''
  if (fromEnv) return fromEnv
  return path.join(dshHome(env), 'plugins-data', PLUGIN_DATA_DIR)
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function normalizeUrl(value) {
  const text = nonEmptyString(value)
  if (!text) return undefined
  try {
    const url = new URL(text)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    return url.toString().replace(/\/+$/, '')
  } catch {
    return undefined
  }
}

export function urlPort(urlText) {
  try {
    const url = new URL(urlText)
    if (url.port) return Number(url.port)
    return url.protocol === 'https:' ? 443 : 80
  } catch {
    return 9200
  }
}

// Row config (cordis.patch.yml / the profile patch override) plus defaults. Everything the
// Host tools and the launcher need is derived from here, so a profile override that restates
// the whole config behaves predictably.
export function normalizeConfig(raw) {
  const config = raw && typeof raw === 'object' ? raw : {}
  const root = nonEmptyString(config.root) || defaultRoot()
  const url = normalizeUrl(config.url) || DEFAULT_URL
  const dataDir = nonEmptyString(config.dataDir) || path.join(root, 'data')
  const portFlag = Number.isFinite(config.port) ? Math.trunc(config.port) : undefined
  return {
    root,
    url,
    dataDir,
    port: portFlag && portFlag > 0 && portFlag < 65536 ? portFlag : urlPort(url),
    binPath: nonEmptyString(config.binPath),
    auth: nonEmptyString(config.auth),
    xerjVersion: nonEmptyString(config.xerjVersion),
    extraMcpArgs: Array.isArray(config.extraMcpArgs) ? config.extraMcpArgs.map(String).filter(Boolean) : [],
    disableFeedback: config.disableFeedback !== false,
    // Default: never let `xerj mcp` spawn a background node on its own. The plugin starts the
    // node explicitly (xerj_node), so there is one data directory and no orphan server.
    noAutostart: config.noAutostart !== false,
    proxy: nonEmptyString(config.proxy),
    downloadBase: nonEmptyString(config.downloadBase) || DOWNLOAD_BASE,
    // Extra GitHub mirror prefixes tried before/after github.com when downloading release assets.
    downloadMirrors: Array.isArray(config.downloadMirrors)
      ? config.downloadMirrors.map((value) => nonEmptyString(value)).filter(Boolean)
      : [],
    verifyChecksum: config.verifyChecksum !== false,
    libc: nonEmptyString(config.libc),
    insecure: config.insecure !== false,
    nodeStartTimeoutMs: Number.isFinite(config.nodeStartTimeoutMs)
      ? Math.max(5_000, Math.trunc(config.nodeStartTimeoutMs))
      : 90_000,
  }
}

export function runtimeConfig(settings) {
  // The subset written to <root>/config.json and read by scripts/mcp-launcher.cjs.
  return {
    url: settings.url,
    auth: settings.auth || '',
    binPath: settings.binPath || '',
    extraArgs: settings.extraMcpArgs,
    disableFeedback: settings.disableFeedback,
    noAutostart: settings.noAutostart,
  }
}

export function ensureRoot(settings) {
  fs.mkdirSync(settings.root, { recursive: true })
  fs.mkdirSync(path.join(settings.root, 'bin'), { recursive: true })
  // The data directory is deliberately NOT created here: `xerj` announces (on stderr, with a
  // WARN) when it creates one, which is how a typo'd dataDir gets noticed instead of silently
  // becoming an empty node.
  return settings.root
}

// XERJ writes a 64-hex admin key to <data-dir>/admin.key on the first auth-on start. Reading it
// lets xerj_status probe an auth-on node without the user pasting the key into config.
export function resolveAuth(settings) {
  if (settings.auth) return { value: settings.auth, source: 'config' }
  try {
    const key = fs.readFileSync(path.join(settings.dataDir, 'admin.key'), 'utf8').trim()
    if (/^[0-9a-fA-F]{32,}$/.test(key)) return { value: `ApiKey ${key}`, source: path.join(settings.dataDir, 'admin.key') }
  } catch {
    /* no key file: the node is running --insecure or uses another data directory */
  }
  return { value: null, source: null }
}

export function writeRuntimeConfig(settings) {
  const target = path.join(settings.root, 'config.json')
  const body = `${JSON.stringify(runtimeConfig(settings), null, 2)}\n`
  fs.mkdirSync(settings.root, { recursive: true })
  fs.writeFileSync(target, body, { encoding: 'utf8', mode: 0o600 })
  try {
    fs.chmodSync(target, 0o600)
  } catch {
    /* best effort on filesystems without POSIX modes */
  }
  return target
}

function isFile(candidate) {
  try {
    return Boolean(candidate) && fs.statSync(candidate).isFile()
  } catch {
    return false
  }
}

function pathEntries(env) {
  return String(env.PATH || env.Path || '')
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function commonLocations(env) {
  const home = env.USERPROFILE || env.HOME || os.homedir()
  const out = []
  if (IS_WINDOWS) {
    const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    out.push(
      path.join(localAppData, 'Programs', 'xerj', EXE),
      path.join(localAppData, 'xerj', EXE),
      path.join(home, '.local', 'bin', EXE),
      path.join(home, '.xerj', 'bin', EXE),
      path.join(home, 'xerj', EXE),
    )
  } else {
    out.push(
      path.join(home, '.local', 'bin', 'xerj'),
      '/usr/local/bin/xerj',
      '/opt/homebrew/bin/xerj',
      path.join(home, '.xerj', 'bin', 'xerj'),
      path.join(home, 'xerj', 'xerj'),
    )
  }
  return out
}

// Ordered resolution: explicit config path, explicit environment, the plugin's own managed
// install, PATH, then the locations the official installers use. Windows installers differ:
// get.ps1 uses %LOCALAPPDATA%\Programs\xerj, get (sh) uses ~/.local/bin.
export function binaryCandidates(settings, env = process.env) {
  const out = []
  const push = (candidate) => {
    if (!candidate) return
    const resolved = path.resolve(candidate)
    if (!out.includes(resolved)) out.push(resolved)
  }
  push(settings.binPath)
  push(nonEmptyString(env.XERJ_BIN))
  push(path.join(settings.root, 'bin', EXE))
  for (const entry of pathEntries(env)) push(path.join(entry, EXE))
  for (const candidate of commonLocations(env)) push(candidate)
  return out
}

export function resolveBinary(settings, env = process.env) {
  const candidates = binaryCandidates(settings, env)
  for (const candidate of candidates) {
    if (isFile(candidate)) {
      let source
      if (candidate === settings.binPath) source = 'config'
      else if (candidate === nonEmptyString(env.XERJ_BIN)) source = 'XERJ_BIN'
      else if (candidate === path.join(settings.root, 'bin', EXE)) source = 'managed'
      else if (pathEntries(env).some((entry) => path.join(entry, EXE) === candidate)) source = 'PATH'
      else source = 'common-location'
      return { path: candidate, source, candidates }
    }
  }
  return { path: null, source: null, candidates }
}

export function childEnv(settings, env = process.env, extra = {}) {
  const next = { ...env, ...extra }
  next.XERJ_URL = settings.url
  if (settings.auth) {
    next.XERJ_AUTH = settings.auth
    // `xerj autoindex` / `xerj search` read XERJ_API_KEY (not XERJ_AUTH) when they talk to an
    // auth-on node; the key is the part after "ApiKey ".
    const key = settings.auth.replace(/^\s*ApiKey\s+/i, '').trim()
    if (key) next.XERJ_API_KEY = key
  } else {
    delete next.XERJ_AUTH
    delete next.XERJ_API_KEY
  }
  if (settings.disableFeedback) next.XERJ_DISABLE_FEEDBACK = 'true'
  else delete next.XERJ_DISABLE_FEEDBACK
  if (settings.noAutostart) next.XERJ_NO_AUTOSTART = '1'
  else delete next.XERJ_NO_AUTOSTART
  return next
}

export function nodeLogPath(settings) {
  return path.join(settings.dataDir, 'node.log')
}

export function launcherPath(settings) {
  return path.join(settings.root, 'mcp-launcher.cjs')
}

export function parseVersion(text) {
  const match = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/.exec(String(text || ''))
  return match ? match[1] : null
}
