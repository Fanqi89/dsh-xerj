// Local XERJ node lifecycle for the dsh-xerj Host half.
//
// `xerj --detach --insecure --data-dir … --port …` is the documented way to run a node in the
// background. The plugin starts it explicitly (and sets XERJ_NO_AUTOSTART=1 for the MCP server by
// default) so there is exactly one data directory and no node spawned behind the user's back.
//
// XERJ has no `stop` command: it writes <data-dir>/node.lock.pid while it runs, so stopping means
// reading that pid, checking it really is a xerj process, and terminating it. The WAL is fsynced
// on POSIX SIGTERM; on Windows taskkill terminates the process, which XERJ's on-disk format
// tolerates (the node reopens the same data directory).
import fs from 'node:fs'
import path from 'node:path'
import { run } from './run.mjs'
import { probeNode } from './probe.mjs'
import { IS_WINDOWS, childEnv, nodeLogPath } from './xerj.mjs'

async function powershell(script, timeoutMs = 15_000) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeoutMs })
}

export async function processCommand(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return { command: null, name: null }
  try {
    if (IS_WINDOWS) {
      const found = await powershell(
        `$ErrorActionPreference='SilentlyContinue'; $p=Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if($p){ "{0}\t{1}" -f $p.Name, $p.CommandLine }`,
      )
      const line = (found.stdout || '').trim()
      if (!line) return { command: null, name: null }
      const [name, ...rest] = line.split('\t')
      return { name: name.trim() || null, command: rest.join('\t').trim() || null }
    }
    if (process.platform === 'darwin') {
      const ps = await run('ps', ['-p', String(pid), '-o', 'comm='], { timeoutMs: 10_000 })
      const command = await run('ps', ['-p', String(pid), '-o', 'command='], { timeoutMs: 10_000 })
      return { name: (ps.stdout || '').trim() || null, command: (command.stdout || '').trim() || null }
    }
    const command = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim()
    return { name: path.basename(command.split(/\s+/)[0] || ''), command }
  } catch {
    return { command: null, name: null }
  }
}

export async function findPortOwner(port) {
  try {
    if (IS_WINDOWS) {
      const found = await powershell(
        `$ErrorActionPreference='SilentlyContinue'; $c=Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen | Select-Object -First 1; if($c){ $p=Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"; "{0}\t{1}" -f $c.OwningProcess, $p.CommandLine }`,
      )
      const line = (found.stdout || '').trim()
      if (!line) return null
      const [pidText, ...rest] = line.split('\t')
      const pid = Number.parseInt(pidText, 10)
      if (!Number.isFinite(pid)) return null
      return { pid, command: rest.join('\t').trim() }
    }
    if (process.platform === 'darwin') {
      const found = await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { timeoutMs: 10_000 })
      const pid = Number.parseInt((found.stdout || '').trim().split(/\s+/)[0] || '', 10)
      if (!Number.isFinite(pid)) return null
      const info = await processCommand(pid)
      return { pid, command: info.command || '' }
    }
    const ss = await run('ss', ['-ltnp', `sport = :${port}`], { timeoutMs: 10_000 })
    const match = /pid=(\d+)/.exec(ss.stdout || '')
    if (match) {
      const pid = Number.parseInt(match[1], 10)
      return { pid, command: (await processCommand(pid)).command || '' }
    }
    const lsof = await run('lsof', ['-ti', `tcp:${port}`], { timeoutMs: 10_000 })
    const pid = Number.parseInt((lsof.stdout || '').trim().split(/\s+/)[0] || '', 10)
    return Number.isFinite(pid) ? { pid, command: (await processCommand(pid)).command || '' } : null
  } catch {
    return null
  }
}

function readLockPid(settings) {
  try {
    const text = fs.readFileSync(path.join(settings.dataDir, 'node.lock.pid'), 'utf8').trim()
    const pid = Number.parseInt(text.split(/\s+/)[0] || '', 10)
    if (Number.isFinite(pid) && pid > 0) return pid
  } catch {
    /* no lock file: the node was started elsewhere */
  }
  return null
}

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

export function tailFile(file, lines = 60) {
  try {
    const stat = fs.statSync(file)
    const readBytes = Math.min(stat.size, 256 * 1024)
    const buffer = Buffer.alloc(readBytes)
    const fd = fs.openSync(file, 'r')
    try {
      fs.readSync(fd, buffer, 0, readBytes, stat.size - readBytes)
    } finally {
      fs.closeSync(fd)
    }
    // xerj logs through a colour-aware subscriber even when stderr is a pipe; strip the SGR
    // escape codes so a tool result does not carry raw control sequences.
    return buffer
      .toString('utf8')
      .replace(ANSI, '')
      .replace(/\r/g, '')
      .trimEnd()
      .split('\n')
      .slice(-Math.max(1, lines))
      .join('\n')
  } catch {
    return ''
  }
}

export async function nodeStatus(settings) {
  const probe = await probeNode(settings, { timeoutMs: 1_500 })
  const lockPid = readLockPid(settings)
  const owner = probe.reachable ? await findPortOwner(settings.port) : null
  const pid = lockPid || (owner && /\bxerj(\.exe)?\b/i.test(owner.command || '') ? owner.pid : null)
  const logFile = nodeLogPath(settings)
  return {
    ...probe,
    dataDir: settings.dataDir,
    lockPid,
    logFile,
    logExists: fs.existsSync(logFile),
    pid,
    portOwner: owner,
  }
}

export async function startNode(settings, options = {}) {
  const binary = options.binary
  if (!binary) throw new Error('the xerj binary is not installed; run xerj_install first')
  const before = await probeNode(settings, { timeoutMs: 1_000 })
  if (before.reachable) {
    return { ok: true, alreadyRunning: true, node: before, logTail: tailFile(nodeLogPath(settings), 20) }
  }
  fs.mkdirSync(settings.dataDir, { recursive: true })
  const args = ['--insecure', '--detach', '--data-dir', settings.dataDir, '--port', String(settings.port)]
  // `auto` is XERJ's default (proxy when configured, else lexical), so pass the flag only for an
  // explicit backend. Switching it on a running node requires a restart and a re-index.
  if (options.embedMode && options.embedMode !== 'auto') args.push('--embed-mode', options.embedMode)
  const result = await run(binary, args, {
    timeoutMs: settings.nodeStartTimeoutMs,
    env: childEnv(settings),
    signal: options.signal,
    // --detach hands the stdio handles to the detached node, so wait for the launcher process
    // to exit rather than for the pipes to close.
    waitForClose: false,
  })
  const after = await probeNode(settings, { timeoutMs: 5_000 })
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim()
  return {
    ok: after.reachable && result.code === 0,
    alreadyRunning: false,
    command: `${binary} ${args.join(' ')}`,
    exitCode: result.code,
    timedOut: result.timedOut,
    output,
    node: after,
    logFile: nodeLogPath(settings),
    logTail: tailFile(nodeLogPath(settings), 40),
    ms: result.ms,
  }
}

async function waitForShutdown(settings, attempts = 40) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    const after = await probeNode(settings, { timeoutMs: 400 })
    if (!after.reachable) return true
  }
  return false
}

export async function stopNode(settings) {
  const probe = await probeNode(settings, { timeoutMs: 1_000 })
  if (!probe.reachable) return { ok: true, alreadyStopped: true, message: `nothing is listening at ${settings.url}` }

  const candidates = []
  const lockPid = readLockPid(settings)
  if (lockPid) candidates.push(lockPid)
  const owner = await findPortOwner(settings.port)
  if (owner && !candidates.includes(owner.pid)) candidates.push(owner.pid)
  if (candidates.length === 0) {
    return {
      ok: false,
      message: `the node answers at ${settings.url} but its process could not be found (no ${path.join(settings.dataDir, 'node.lock.pid')}, no port owner); stop it where it was started`,
    }
  }

  let target = null
  for (const pid of candidates) {
    const info = await processCommand(pid)
    if (!info.command) continue
    if (!/\bxerj(\.exe)?\b/i.test(info.command) && !/\bxerj(\.exe)?\b/i.test(info.name || '')) continue
    target = { pid, ...info }
    break
  }
  if (!target) {
    const described = []
    for (const pid of candidates) {
      const info = await processCommand(pid)
      described.push(`PID ${pid}: ${info.command || info.name || 'not running'}`)
    }
    return {
      ok: false,
      message: `refusing to kill a process that is not xerj (${described.join('; ')}). Stop it yourself if that is intentional.`,
    }
  }

  if (IS_WINDOWS) {
    const killed = await run('taskkill', ['/PID', String(target.pid), '/T', '/F'], { timeoutMs: 20_000 })
    if (killed.code !== 0 && !/not found/i.test(killed.stderr || '')) {
      return { ok: false, pid: target.pid, message: killed.stderr?.trim() || `taskkill exited ${killed.code}` }
    }
  } else {
    try {
      process.kill(target.pid, 'SIGTERM')
    } catch (error) {
      if (!/ESRCH/.test(String(error))) return { ok: false, pid: target.pid, message: String(error) }
    }
  }
  const stopped = await waitForShutdown(settings)
  return {
    ok: stopped,
    pid: target.pid,
    command: target.command,
    message: stopped
      ? `stopped the node at ${settings.url} (PID ${target.pid})`
      : `sent the stop signal to PID ${target.pid}, but ${settings.url} still answers`,
  }
}

export function readNodeLog(settings, lines = 80) {
  const file = nodeLogPath(settings)
  return { file, exists: fs.existsSync(file), text: tailFile(file, lines) }
}
