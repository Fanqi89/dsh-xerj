// Read-only HTTP probe of a XERJ node. XERJ speaks the Elasticsearch REST API, so the same
// three calls an Elasticsearch client would make are enough to tell "down" from "up and
// answering" without touching any index content.
//
// Two XERJ details matter here:
//   - system indices (.xerj-*) are hidden from _cat unless expand_wildcards=all, and a node with
//     only system indices must still read as "no user data yet";
//   - an auth-on node mints <data-dir>/admin.key, so a 401 is retried once with that key when the
//     user has not put `auth` in the config.
import { resolveAuth } from './xerj.mjs'

const AUTH_ERRORS = new Set([401, 403])

function headersFor(auth) {
  const headers = { accept: 'application/json' }
  if (auth) headers.authorization = auth
  return headers
}

async function getJson(url, auth, timeoutMs) {
  const response = await fetch(url, {
    headers: headersFor(auth),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'follow',
  })
  const text = await response.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { status: response.status, ok: response.ok, json, text }
}

export async function probeNode(settings, options = {}) {
  const timeoutMs = options.timeoutMs ?? 1_500
  const base = settings.url
  const configured = resolveAuth(settings)
  let auth = configured.value
  const result = {
    url: base,
    reachable: false,
    authRequired: false,
    authSource: configured.source,
    healthy: false,
    info: null,
    health: null,
    indices: null,
    error: null,
    ms: 0,
  }
  const started = Date.now()
  try {
    let root = await getJson(`${base}/`, auth, timeoutMs)
    if (AUTH_ERRORS.has(root.status) && !auth) {
      const discovered = resolveAuth({ ...settings, auth: null })
      if (discovered.value) {
        auth = discovered.value
        result.authSource = discovered.source
        root = await getJson(`${base}/`, auth, timeoutMs)
      }
    }
    result.ms = Date.now() - started
    result.reachable = true
    if (AUTH_ERRORS.has(root.status)) {
      result.authRequired = true
      result.error = `HTTP ${root.status}: the node requires an API key (set auth to "ApiKey <key>"; the key is <data-dir>/admin.key)`
      return result
    }
    if (!root.ok) {
      result.error = `HTTP ${root.status} from ${base}/`
      return result
    }
    if (root.json && typeof root.json === 'object') {
      const version = root.json.version
      result.info = {
        name: typeof root.json.name === 'string' ? root.json.name : null,
        cluster: typeof root.json.cluster_name === 'string' ? root.json.cluster_name : null,
        version: version && typeof version === 'object' && typeof version.number === 'string'
          ? version.number
          : (typeof version === 'string' ? version : null),
        tagline: typeof root.json.tagline === 'string' ? root.json.tagline : null,
      }
    }
    try {
      const health = await getJson(`${base}/_cluster/health`, auth, timeoutMs)
      if (health.ok && health.json && typeof health.json === 'object') {
        result.healthy = health.json.status === 'green' || health.json.status === 'yellow'
        result.health = {
          status: typeof health.json.status === 'string' ? health.json.status : null,
          nodes: Number.isFinite(health.json.number_of_nodes) ? health.json.number_of_nodes : null,
          indices: Number.isFinite(health.json.number_of_indices) ? health.json.number_of_indices : null,
          shards: Number.isFinite(health.json.active_shards) ? health.json.active_shards : null,
        }
      }
    } catch {
      /* health is optional; the node already answered / */
    }
    try {
      // XERJ hides its own .xerj-* indices from _cat unless this flag is set; without it an
      // indexed node looks empty. Dot-prefixed indices are counted separately.
      const cat = await getJson(`${base}/_cat/indices?format=json&expand_wildcards=all`, auth, timeoutMs)
      if (cat.ok && Array.isArray(cat.json)) {
        let docs = 0
        let sizeBytes = 0
        let system = 0
        const names = []
        for (const row of cat.json) {
          if (!row || typeof row !== 'object' || typeof row.index !== 'string') continue
          if (row.index.startsWith('.')) {
            system += 1
            continue
          }
          names.push(row.index)
          const count = Number.parseInt(String(row['docs.count'] ?? ''), 10)
          if (Number.isFinite(count)) docs += count
          sizeBytes += parseSize(row['store.size'])
        }
        names.sort()
        result.indices = {
          count: names.length,
          docs,
          sizeBytes,
          systemCount: system,
          names: names.slice(0, 200),
        }
      }
    } catch {
      /* _cat can be disabled or empty; absence is not an outage */
    }
    return result
  } catch (error) {
    result.ms = Date.now() - started
    const message = String((error && error.message) || error)
    result.error = /timeout|timed out|aborted/i.test(message) ? `no answer within ${timeoutMs} ms` : message
    return result
  }
}

// "12.3kb" / "1.4gb" / "512b" -> bytes. Unknown formats count as 0 rather than NaN.
export function parseSize(value) {
  if (typeof value !== 'string') return 0
  const match = /^\s*([0-9]+(?:\.[0-9]+)?)\s*(b|kb|mb|gb|tb|pb)?\s*$/i.exec(value)
  if (!match) return 0
  const amount = Number.parseFloat(match[1])
  const unit = (match[2] || 'b').toLowerCase()
  const factor = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, pb: 1024 ** 5 }[unit] || 1
  return Math.round(amount * factor)
}

export function humanBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const text = value >= 10 || unit === 0 || Number.isInteger(value) ? String(Math.round(value)) : value.toFixed(1)
  return `${text} ${units[unit]}`
}
