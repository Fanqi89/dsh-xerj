// One small process runner for the dsh-xerj Host half: fixed argv (never a shell), a bounded
// output buffer, a timeout that kills the process tree on Windows, and abort-signal support so
// a cancelled agent tool call stops the child instead of leaking it.
import { spawn } from 'node:child_process'

const IS_WINDOWS = process.platform === 'win32'
const MAX_CAPTURE = 8 * 1024 * 1024

function killTree(child) {
  if (!child || child.killed) return
  try {
    if (IS_WINDOWS && child.pid) {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    }
  } catch {
    /* fall through to the direct kill */
  }
  try {
    child.kill('SIGKILL')
  } catch {
    /* already gone */
  }
}

export function run(command, args, options = {}) {
  const {
    cwd,
    env,
    timeoutMs = 120_000,
    signal,
    maxCapture = MAX_CAPTURE,
    windowsHide = true,
    // `xerj --detach` starts a background process that inherits the stdio handles of the
    // launcher; 'close' then never fires even though the launcher exited. Callers that start a
    // daemon use waitForClose: false and get the result when the process itself exits.
    waitForClose = true,
  } = options
  const started = Date.now()
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide })
    } catch (error) {
      resolve({
        code: null,
        signal: null,
        stdout: '',
        stderr: '',
        ms: Date.now() - started,
        timedOut: false,
        error: String((error && error.message) || error),
      })
      return
    }
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false
    const timer = timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          killTree(child)
        }, timeoutMs)
      : null
    if (timer && typeof timer.unref === 'function') timer.unref()

    const onAbort = () => killTree(child)
    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    const finish = (payload) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve({
        stdout: stdout.length > maxCapture ? `${stdout.slice(0, maxCapture)}\n... [stdout truncated]` : stdout,
        stderr: stderr.length > maxCapture ? `${stderr.slice(0, maxCapture)}\n... [stderr truncated]` : stderr,
        ms: Date.now() - started,
        timedOut,
        ...payload,
      })
    }

    child.stdout?.on('data', (chunk) => {
      if (stdout.length < maxCapture) stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < maxCapture) stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => finish({ code: null, signal: null, error: String((error && error.message) || error) }))
    child.on('close', (code, sig) => {
      if (waitForClose) finish({ code, signal: sig || null })
    })
    child.on('exit', (code, sig) => {
      if (waitForClose) return
      // Give the pipe a moment to deliver the last chunk, then stop waiting for the detached
      // grandchild that still holds the handle.
      setTimeout(() => {
        try {
          child.stdout?.destroy()
          child.stderr?.destroy()
        } catch {
          /* ignore */
        }
        finish({ code, signal: sig || null })
      }, 150)
    })
  })
}

// Convenience for probes: run and parse JSON stdout, tolerating CLI chatter before the body.
export async function runJson(command, args, options = {}) {
  const result = await run(command, args, options)
  const text = (result.stdout || '').trim()
  const start = text.indexOf('{')
  if (start < 0) return { ...result, json: null }
  try {
    return { ...result, json: JSON.parse(text.slice(start)) }
  } catch {
    return { ...result, json: null }
  }
}

export { killTree }
