// One-click install of the official XERJ binary for this machine.
//
// The download is pinned by default (package.json `xerjVersion`) so what we tested is what new
// users get; `version: "latest"` resolves the GitHub release tag instead. Every archive is
// checked against the release's published `.sha256` sidecar before it is unpacked, and the
// binary lands in the plugin's own data directory rather than a system location, so nothing
// outside ~/.dsh/plugins-data/dsh-xerj is touched.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { run } from './run.mjs'
import { EXE, IS_WINDOWS, UPSTREAM } from './xerj.mjs'

const PACKAGE_JSON = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

// GitHub release downloads are frequently slow or blocked on some networks (the built-in curl
// guard used to abort with "(28) Operation too slow"). These public GitHub mirrors also proxy
// the release API, so trying them makes the one-click install work where github.com does not.
const DEFAULT_DOWNLOAD_MIRRORS = [
  'https://gh-proxy.com/',
  'https://gh-proxy.org/',
  'https://ghproxy.net/',
  'https://ghfast.top/',
]

export function downloadMirrorBases(settings = {}) {
  const custom = Array.isArray(settings.downloadMirrors) ? settings.downloadMirrors : []
  const bases = []
  for (const value of [...custom, ...DEFAULT_DOWNLOAD_MIRRORS]) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (!text) continue
    const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`
    const base = withScheme.endsWith('/') ? withScheme : `${withScheme}/`
    if (!bases.includes(base)) bases.push(base)
  }
  return bases
}

function isGitHubUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === 'github.com' || host === 'api.github.com' || host.endsWith('.githubusercontent.com')
  } catch {
    return false
  }
}

export function targetInfo(settings = {}) {
  const arch = process.arch === 'arm64' ? 'aarch64' : process.arch === 'ia32' ? 'i686' : 'x86_64'
  let triple
  let ext
  if (process.platform === 'win32') {
    triple = `${arch}-pc-windows-msvc`
    ext = 'zip'
  } else if (process.platform === 'darwin') {
    triple = `${arch}-apple-darwin`
    ext = 'tar.gz'
  } else {
    const libc = settings.libc === 'musl' || (settings.libc === undefined && !hasGlibc()) ? 'musl' : 'gnu'
    triple = `${arch}-unknown-linux-${libc}`
    ext = 'tar.gz'
  }
  return {
    platform: process.platform,
    arch: process.arch,
    triple,
    ext,
    os: process.platform === 'win32' ? 'windows' : process.platform,
  }
}

function hasGlibc() {
  try {
    const report = process.report?.getReport?.()
    return Boolean(report && report.header && report.header.glibcVersionRuntime)
  } catch {
    return true
  }
}

export function defaultVersion(settings = {}) {
  return (settings.xerjVersion || PACKAGE_JSON.xerjVersion || '').replace(/^v/, '')
}

function assetName(version, target) {
  return `xerj-${version}-${target.triple}.${target.ext}`
}

function releaseBase(settings, version) {
  return `${settings.downloadBase}/${`v${version}`}`
}

function curlArgs(settings, url, dest, proxy, options = {}) {
  const mirror = options.mirror === true
  const args = [
    '-fsSL',
    '--retry', '1',
    '--retry-delay', '1',
    '--connect-timeout', mirror ? '10' : '20',
  ]
  // The strict 1 KB/s guard rejected ordinary slow links; keep a stall guard for direct GitHub
  // but apply a much lower floor to mirror attempts, which are tried first when no proxy exists.
  if (mirror) args.push('--speed-limit', '128', '--speed-time', '45', '--max-time', '900')
  else args.push('--speed-limit', '64', '--speed-time', '180', '--max-time', '1800')
  if (IS_WINDOWS) args.push('--ssl-no-revoke')
  if (proxy) args.push('--proxy', proxy)
  args.push('-o', dest, url)
  return args
}

let proxyCache
// curl does not read the Windows WinINET / macOS SystemConfiguration proxy, so a machine behind
// one would download at direct-internet speed (or not at all). Explicit config wins, then the
// usual environment variables, then the OS proxy setting.
export async function detectProxy(settings) {
  if (settings.proxy) return settings.proxy
  const env = process.env
  const fromEnv = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy
  if (fromEnv) return fromEnv
  if (proxyCache !== undefined) return proxyCache
  proxyCache = null
  try {
    if (IS_WINDOWS) {
      const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
      const enabled = await run('reg', ['query', key, '/v', 'ProxyEnable'], { timeoutMs: 10_000 })
      if (/0x1\b/.test(enabled.stdout || '')) {
        const server = await run('reg', ['query', key, '/v', 'ProxyServer'], { timeoutMs: 10_000 })
        const line = (server.stdout || '').split(/\r?\n/).find((row) => /ProxyServer/i.test(row)) || ''
        const value = line.split(/\s{2,}/).filter(Boolean).pop() || ''
        let candidate = ''
        if (/=/.test(value)) {
          const parts = Object.fromEntries(
            value.split(';').map((part) => {
              const index = part.indexOf('=')
              return index > 0 ? [part.slice(0, index).trim().toLowerCase(), part.slice(index + 1).trim()] : ['', '']
            }),
          )
          candidate = parts.https || parts.http || ''
        } else {
          candidate = value.trim()
        }
        if (candidate && !/^socks/i.test(candidate)) {
          proxyCache = /^[a-z]+:\/\//i.test(candidate) ? candidate : `http://${candidate}`
        }
      }
    } else if (process.platform === 'darwin') {
      const scutil = await run('scutil', ['--proxy'], { timeoutMs: 10_000 })
      const text = scutil.stdout || ''
      const enabled = /HTTPSEnable\s*:\s*1/.test(text)
      const host = /HTTPSProxy\s*:\s*(\S+)/.exec(text)
      const port = /HTTPSPort\s*:\s*(\d+)/.exec(text)
      if (enabled && host && port) proxyCache = `http://${host[1]}:${port[1]}`
    }
  } catch {
    proxyCache = null
  }
  return proxyCache
}

async function download(settings, url, dest, signal) {
  const proxy = await detectProxy(settings)
  const mirrors = isGitHubUrl(url) ? downloadMirrorBases(settings).map((base) => `${base}${url}`) : []
  // With a working proxy, github.com is the best first try. Without one (or when the proxy is
  // dead), the mirrors go first so a blocked github.com is not given two long stalls.
  const failures = []
  for (const attemptProxy of proxy ? [proxy, null] : [null]) {
    // A dead/unreachable proxy must not also spend the direct-github stall before the mirrors:
    // on the second pass (no proxy) the mirrors are the fastest working path.
    const ordered = attemptProxy ? [url, ...mirrors] : [...mirrors, url]
    for (const candidate of ordered) {
      const mirror = candidate !== url
      const curl = await run('curl', curlArgs(settings, candidate, dest, attemptProxy, { mirror }), { timeoutMs: 1_800_000, signal })
      if (!curl.error && curl.code === 0) {
        try {
          const stat = fs.statSync(dest)
          if (stat.size > 0) {
            const via = `${attemptProxy ? `curl via ${attemptProxy}` : 'curl'}${mirror ? ` (mirror ${candidate})` : ''}`
            return { via, bytes: stat.size, url: candidate, mirrored: mirror }
          }
        } catch {
          /* fall through */
        }
      }
      failures.push(
        `${mirror ? 'mirror' : 'direct'}${attemptProxy ? ' via proxy' : ''}: ${curl.stderr?.trim() || curl.error || `exit ${curl.code}`}`,
      )
    }
  }
  // Last resort for machines without curl: plain fetch. It ignores a proxy, but a mirror usually
  // does not need one.
  for (const candidate of [...mirrors, url]) {
    try {
      const response = await fetch(candidate, { redirect: 'follow', signal: signal || AbortSignal.timeout?.(180_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const buffer = Buffer.from(await response.arrayBuffer())
      fs.writeFileSync(dest, buffer)
      return { via: `fetch${candidate !== url ? ` (mirror ${candidate})` : ''}`, bytes: buffer.length, url: candidate, mirrored: candidate !== url }
    } catch (error) {
      failures.push(`fetch${candidate !== url ? ' mirror' : ''}: ${(error && error.message) || error}`)
    }
  }
  throw new Error(
    `download failed for ${url}. ${failures.slice(-5).join(' | ')}. ` +
      'If GitHub is slow or blocked here, set config.proxy or add a reachable config.downloadMirrors entry.',
  )
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(file)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function normalizeVersion(text) {
  const match = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/.exec(String(text || ''))
  return match ? match[1] : null
}

async function resolveLatest(settings, signal, note) {
  const api = 'https://api.github.com/repos/xerj-org/xerj/releases/latest'
  const tmp = path.join(settings.root, 'downloads', 'release.json')
  fs.mkdirSync(path.dirname(tmp), { recursive: true })
  try {
    await download(settings, api, tmp, signal)
    const body = JSON.parse(fs.readFileSync(tmp, 'utf8'))
    const version = normalizeVersion(body.tag_name)
    if (!version) throw new Error(`could not read a version from the GitHub release response (tag_name=${body.tag_name})`)
    return version
  } catch (error) {
    // The release API can be blocked even when the asset mirror works. Falling back to the
    // package's pinned version keeps "install latest" usable instead of failing outright.
    const pinned = defaultVersion(settings).replace(/^v/, '')
    if (!pinned) throw error
    note?.(`latest release lookup failed (${String((error && error.message) || error).split('. ')[0]}); using pinned v${pinned}`)
    return pinned
  }
}

async function extract(settings, archive, target, dir, signal) {
  fs.mkdirSync(dir, { recursive: true })
  let command
  let args
  if (target.ext === 'zip') {
    if (process.platform === 'darwin' || process.platform === 'linux') {
      command = 'unzip'
      args = ['-q', '-o', archive, '-d', dir]
      const probe = await run('unzip', ['-v'], { timeoutMs: 5_000 })
      if (probe.error || probe.code !== 0) {
        command = 'tar'
        args = ['-xf', archive, '-C', dir]
      }
    } else {
      command = 'tar'
      args = ['-xf', archive, '-C', dir]
    }
  } else {
    command = 'tar'
    args = ['-xzf', archive, '-C', dir]
  }
  const result = await run(command, args, { timeoutMs: 180_000, signal })
  if (result.code !== 0 || result.error) {
    throw new Error(`could not unpack ${path.basename(archive)} with ${command}: ${result.stderr?.trim() || result.error || `exit ${result.code}`}`)
  }
}

function findBinary(dir, depth = 0) {
  if (depth > 4) return null
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name === EXE) return path.join(dir, entry.name)
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const found = findBinary(path.join(dir, entry.name), depth + 1)
    if (found) return found
  }
  return null
}

// Windows cannot overwrite the image of a running executable (the MCP row keeps `xerj.exe mcp`
// alive while the harness runs), but it can rename it. Move the old image aside, write the new
// one at the original path, and let the old process keep its now-renamed file until it exits.
function replaceBinary(source, dest) {
  try {
    fs.copyFileSync(source, dest)
    return { method: 'copy', backup: null }
  } catch (error) {
    if (!IS_WINDOWS || !fs.existsSync(dest)) throw error
    const backup = `${dest}.old-${Date.now()}`
    try {
      fs.renameSync(dest, backup)
    } catch {
      throw new Error(
        `cannot replace ${dest}: the file is in use (${(error && error.message) || error}). ` +
          'Reload the dsh-xerj plugin (which stops the xerj-mcp row) and retry, or restart the harness.',
      )
    }
    try {
      fs.copyFileSync(source, dest)
    } catch (copyError) {
      try {
        fs.renameSync(backup, dest)
      } catch {
        /* leave the backup in place; the next run reports the missing binary */
      }
      throw copyError
    }
    // Still mapped by the old process, so this usually fails until the row reloads.
    try {
      fs.unlinkSync(backup)
    } catch {
      /* best effort; the next install prunes it */
    }
    return { method: 'rename', backup }
  }
}

function pruneOldBinaries(binaryDir) {
  try {
    for (const entry of fs.readdirSync(binaryDir)) {
      if (!entry.startsWith(`${EXE}.old-`)) continue
      try {
        fs.unlinkSync(path.join(binaryDir, entry))
      } catch {
        /* still in use by the process that was replaced */
      }
    }
  } catch {
    /* nothing to prune */
  }
}

export { pruneOldBinaries }

export async function installedVersion(binary, signal) {
  if (!binary) return null
  const result = await run(binary, ['--version'], { timeoutMs: 15_000, signal })
  return normalizeVersion(result.stdout || result.stderr)
}

export async function installXerj(settings, options = {}) {
  const log = []
  const note = (line) => {
    log.push(line)
    options.onLog?.(line)
  }
  const started = Date.now()
  const signal = options.signal
  const target = targetInfo(settings)
  const requested = (options.version || defaultVersion(settings) || '').toString().trim()
  const downloads = path.join(settings.root, 'downloads')
  const binaryDir = path.join(settings.root, 'bin')
  const binary = path.join(binaryDir, EXE)
  fs.mkdirSync(downloads, { recursive: true })
  fs.mkdirSync(binaryDir, { recursive: true })

  try {
    let version = requested && requested !== 'latest' ? requested.replace(/^v/, '') : null
    if (!version) version = await resolveLatest(settings, signal, note)
    if (!version) throw new Error(`no XERJ version to install (package.json xerjVersion is ${PACKAGE_JSON.xerjVersion || 'missing'})`)
    note(`target: ${target.triple}`)
    note(`version: v${version}`)

    if (!options.force) {
      const current = await installedVersion(binary, signal)
      if (current && current === version) {
        note(`already installed: ${binary} (${current})`)
        return { ok: true, alreadyInstalled: true, version, binary, ms: Date.now() - started, log }
      }
    }

    const asset = assetName(version, target)
    const base = releaseBase(settings, version)
    const archiveUrl = `${base}/${asset}`
    const sidecarUrl = `${archiveUrl}.sha256`
    const archive = path.join(downloads, asset)

    note(`downloading ${archiveUrl}`)
    const downloadResult = await download(settings, archiveUrl, archive, signal)
    note(`downloaded ${downloadResult.bytes} bytes via ${downloadResult.via}`)

    let expected = null
    const sidecarPath = path.join(downloads, `${asset}.sha256`)
    if (settings.verifyChecksum !== false) {
      note(`downloading ${sidecarUrl}`)
      await download(settings, sidecarUrl, sidecarPath, signal)
      const text = fs.readFileSync(sidecarPath, 'utf8')
      const match = /\b([a-fA-F0-9]{64})\b/.exec(text)
      if (!match) throw new Error(`could not read a SHA-256 digest from ${sidecarUrl}`)
      expected = match[1].toLowerCase()
      const actual = await sha256File(archive)
      note(`sha256 ${actual}`)
      if (actual !== expected) {
        throw new Error(`SHA-256 mismatch for ${asset}: expected ${expected}, got ${actual}; the download was discarded and nothing was installed`)
      }
      note('sha256 verified')
    } else {
      note('checksum verification disabled (verifyChecksum: false)')
    }

    const extractDir = path.join(downloads, `unpack-${Date.now()}`)
    await extract(settings, archive, target, extractDir, signal)
    const unpacked = findBinary(extractDir)
    if (!unpacked) throw new Error(`the ${asset} archive did not contain ${EXE}`)
    pruneOldBinaries(binaryDir)
    const replaced = replaceBinary(unpacked, binary)
    if (process.platform !== 'win32') fs.chmodSync(binary, 0o755)
    note(`installed ${binary}${replaced.method === 'rename' ? ' (the running copy was renamed aside; reload the plugin to use the new binary)' : ''}`)

    const installed = await installedVersion(binary, signal)
    if (installed) note(`xerj --version -> ${installed}`)
    // The archive is 36 MB; keep the plugin data directory to the binary and its logs.
    try {
      fs.rmSync(extractDir, { recursive: true, force: true })
    } catch {
      /* best effort */
    }
    try {
      fs.rmSync(archive, { force: true })
      fs.rmSync(sidecarPath, { force: true })
    } catch {
      /* best effort */
    }
    return {
      ok: true,
      alreadyInstalled: false,
      version: installed || version,
      requestedVersion: version,
      binary,
      sha256: expected,
      url: archiveUrl,
      upstream: UPSTREAM,
      ms: Date.now() - started,
      log,
    }
  } catch (error) {
    note(`FAILED: ${String((error && error.message) || error)}`)
    return {
      ok: false,
      version: null,
      binary: fs.existsSync(binary) ? binary : null,
      upstream: UPSTREAM,
      ms: Date.now() - started,
      log,
      error: String((error && error.message) || error),
    }
  }
}
