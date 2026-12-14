// dsh-xerj probe: load the plugin in an isolated DSH profile and prove the settings-page routes
// refuse a caller whose DSH session cannot be confirmed, and admit a real browser session.
//
//   node tests/probe-routes.mjs
//
// It starts a fresh DSH (own DSH_HOME, probe profile), bootstraps the real browser session the way
// the page does (GET /?token=<launch token> -> signed cookie), and checks:
//   * no session        -> 401 on status, binary check and binary install
//   * forged cookie     -> 401
//   * real cookie       -> 200 on status (and the status reports the session mechanisms)
//   * a rejected install never creates a download job

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const CLI = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd')
const DESKTOP_NM = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules')
const SOURCE = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const HOME = path.join(os.tmpdir(), 'dsh-xerj-probe-home')
const PROFILE = path.join(HOME, 'profiles', 'probe')
const PORT = 54171

function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, 'utf8') }

function request(pathname, { cookie, method = 'GET', body } = {}) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: pathname, method, headers: {
      host: `127.0.0.1:${PORT}`,
      ...(cookie ? { cookie } : {}),
      ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}),
    } }, (res) => {
      let text = ''
      res.on('data', (chunk) => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, body: text }))
    })
    req.on('error', (error) => resolve({ status: 0, body: String(error) }))
    req.setTimeout(15000, () => { req.destroy(); resolve({ status: 0, body: 'timeout' }) })
    if (body) req.write(body)
    req.end()
  })
}

async function main() {
  fs.rmSync(HOME, { recursive: true, force: true })
  write(path.join(PROFILE, 'package.json'), JSON.stringify({
    name: 'dsh-profile-probe',
    private: true,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-xerj'] } },
    dependencies: { 'dsh-xerj': `link:${SOURCE}` },
  }, null, 2))
  write(path.join(PROFILE, 'cordis.patch.yml'), '[]\n')
  fs.mkdirSync(path.join(PROFILE, 'node_modules'), { recursive: true })
  for (const [name, target] of [['@deepseek-ai', path.join(DESKTOP_NM, '@deepseek-ai')], ['dsh-xerj', SOURCE]]) {
    const link = path.join(PROFILE, 'node_modules', name)
    if (fs.existsSync(link)) continue
    const r = spawn('cmd', ['/c', 'mklink', '/J', link, target], { stdio: 'ignore' })
    await new Promise((resolve) => r.on('exit', resolve))
  }

  const stdout = path.join(HOME, 'stdout.log')
  const stderr = path.join(HOME, 'stderr.log')
  const out = fs.openSync(stdout, 'w')
  const err = fs.openSync(stderr, 'w')
  const child = spawn('cmd.exe', ['/c', CLI, '--profile', 'probe', '--no-open', '--port', String(PORT)], {
    env: { ...process.env, DSH_HOME: HOME },
    stdio: ['ignore', out, err],
    windowsHide: true,
  })

  let launchToken
  for (let i = 0; i < 120; i += 1) {
    await new Promise((r) => setTimeout(r, 700))
    if (!fs.existsSync(stdout)) continue
    const text = fs.readFileSync(stdout, 'utf8')
    const m = /dsh web:\s*http:\/\/[^/]+\/\?token=([A-Za-z0-9._~-]+)/.exec(text)
    if (m) { launchToken = m[1]; break }
    if (child.exitCode !== null) break
  }
  fs.closeSync(out); fs.closeSync(err)
  const results = []
  const check = (name, actual, expected) => {
    const ok = actual === expected
    results.push({ name, ok, actual, expected })
    console.log(`${ok ? 'ok' : 'FAIL'} ${name}: ${actual} (expected ${expected})`)
  }

  if (!launchToken) {
    console.log('--- stdout ---')
    console.log(fs.existsSync(stdout) ? fs.readFileSync(stdout, 'utf8') : '(missing)')
    console.log('--- stderr ---')
    console.log(fs.existsSync(stderr) ? fs.readFileSync(stderr, 'utf8') : '(missing)')
    throw new Error('probe did not start')
  }

  // 1. no session at all
  check('status without a session', (await request('/dsh-xerj/api/status')).status, 401)
  check('binary check without a session', (await request('/dsh-xerj/api/binary')).status, 401)
  const deniedInstall = await request('/dsh-xerj/api/binary', { method: 'POST', body: JSON.stringify({ action: 'install' }) })
  check('binary install without a session', deniedInstall.status, 401)
  check('the refused install starts no job', /job/i.test(deniedInstall.body), false)

  // 2. forged cookie
  check('status with a forged cookie', (await request('/dsh-xerj/api/status', { cookie: 'dsh-session=AAAA' })).status, 401)

  // 3. real browser session (same bootstrap the page uses)
  const jar = []
  await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: `/?token=${encodeURIComponent(launchToken)}` }, (res) => {
      for (const value of res.headers['set-cookie'] || []) jar.push(value.split(';')[0])
      res.resume()
      res.on('end', resolve)
    })
    req.on('error', resolve)
    req.end()
  })
  console.log(`browser session cookies: ${jar.map((c) => c.split('=')[0]).join(', ') || '(none)'}`)
  const cookie = jar.join('; ')
  const status = await request('/dsh-xerj/api/status', { cookie })
  check('status with a real DSH session', status.status, 200)
  const parsed = status.body ? JSON.parse(status.body) : {}
  check('status reports session mechanisms', Array.isArray(parsed.auth?.session?.mechanisms) && parsed.auth.session.mechanisms.length > 0, true)
  console.log(`auth.session=${JSON.stringify(parsed.auth?.session)}`)
  check('binary check with a real DSH session', (await request('/dsh-xerj/api/binary', { cookie })).status, 200)

  // 4. a cross-site Origin is still refused even with a session
  const cross = await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/dsh-xerj/api/status', headers: {
      host: `127.0.0.1:${PORT}`, cookie, origin: 'https://evil.example',
    } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)) })
    req.on('error', () => resolve(0))
    req.end()
  })
  check('status with a cross-site Origin', cross, 403)

  try { child.kill() } catch { /* ignore */ }
  await new Promise((r) => setTimeout(r, 1200))
  try { child.kill('SIGKILL') } catch { /* ignore */ }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) process.exitCode = 1
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
