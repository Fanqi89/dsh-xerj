#!/usr/bin/env node
// dsh-xerj — detached Harness restarter (copied into the plugin data directory at load).
//
// Spawned by the Host half after an update or a tools toggle:
//
//   <Harness exe> -e restart-dsh.mjs --pid <pid> --delay 900 \
//        --cmd '["C:\\…\\DeepSeek Harness.exe"]' --cwd <dir> --log <file>
//
// It waits for the HTTP response to leave the Host process, stops only that pid, waits for it to
// exit, then relaunches the same command detached. Every step goes to --log; a marker file makes
// a repeated request wait instead of starting two restarts.
import fs from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'

const argv = process.argv.slice(2)
const option = (name, fallback) => {
  const index = argv.indexOf(name)
  return index >= 0 && index + 1 < argv.length ? argv[index + 1] : fallback
}

const PID = Number(option('--pid', '0'))
const DELAY_MS = Math.max(0, Number(option('--delay', '900')) || 0)
const LOG_FILE = option('--log', '')
const CWD = option('--cwd', process.cwd())
const MARKER = option('--marker', '')
let CMD = []
try {
  CMD = JSON.parse(option('--cmd', '[]'))
} catch {
  CMD = []
}

function logLine(line) {
  try {
    if (LOG_FILE) fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${line}\n`)
  } catch {
    /* logging is best effort */
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function alive(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitForExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!alive(pid)) return true
    await sleep(150)
  }
  return !alive(pid)
}

async function main() {
  logLine(`restarter start: pid=${PID} delay=${DELAY_MS}ms cmd=${JSON.stringify(CMD)}`)
  if (!Array.isArray(CMD) || CMD.length === 0 || typeof CMD[0] !== 'string') {
    logLine('ERROR: --cmd is missing or not a JSON array; nothing to relaunch')
    process.exit(2)
  }
  await sleep(DELAY_MS)
  if (alive(PID)) {
    logLine('stopping the Harness (SIGTERM/TerminateProcess)')
    try {
      process.kill(PID, 'SIGTERM')
    } catch (error) {
      logLine(`stop signal failed: ${String((error && error.message) || error)}`)
    }
    if (!(await waitForExit(PID, 6_000))) {
      logLine('still alive after 6 s; forcing it')
      if (process.platform === 'win32') {
        try {
          execFileSync('taskkill', ['/PID', String(PID), '/F'], { stdio: 'ignore' })
        } catch (error) {
          logLine(`taskkill failed: ${String((error && error.message) || error)}`)
        }
      }
      try {
        process.kill(PID, 'SIGKILL')
      } catch {
        /* already gone */
      }
      if (!(await waitForExit(PID, 6_000))) {
        logLine('ERROR: the Harness is still alive; not relaunching')
        process.exit(1)
      }
    }
    logLine('the Harness stopped')
  } else {
    logLine('the Harness pid is already gone; only relaunching')
  }
  try {
    const child = spawn(CMD[0], CMD.slice(1), {
      cwd: CWD,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      env: { ...process.env },
    })
    child.unref()
    logLine(`relaunched pid ${child.pid}`)
    try {
      if (MARKER) fs.rmSync(MARKER, { force: true })
    } catch {
      /* marker cleanup is best effort */
    }
  } catch (error) {
    logLine(`ERROR: relaunch failed: ${String((error && error.message) || error)}`)
    process.exit(1)
  }
}

main().catch((error) => {
  logLine(`ERROR: ${String((error && error.stack) || error)}`)
  process.exit(1)
})
