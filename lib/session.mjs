// dsh-xerj — DSH session confirmation for the settings-page HTTP routes.
//
// The settings page's routes live on DSH's host Web server. That carrier does not authenticate
// requests on every DSH line: older releases have no route-level `auth`, and newer ones moved the
// decision into `webserver/authorize` while removing `connection.requestRejection`. The plugin
// therefore confirms the caller's DSH session itself, positively, and fails closed: a request whose
// session cannot be established is refused before the handler runs. This is what keeps the settings
// page's install interface from acting for an unauthenticated caller (a local process, a page that
// lost its session, or a carrier that ignores route auth).
//
// Probe order (mirrors the DSH lines this plugin supports):
//   1. `connection.admit({ headers, signal?, socket?, method?, url? })` — current DSH.
//      Returns `{ peer }` on success or `{ rejection: 401|403|503 }`.
//   2. `connection.authentication.authenticate(facts)` — the credential registry behind it.
//   3. `connection.requestRejection({ headers })` — DSH <= 0.2.1-rc.5, where `undefined` means
//      "admitted" and 401/403 means refused.
//   4. Nothing usable — refuse (401).
//
// Everything is read through the root Context: Cordis service getters are inject-checked, so
// calling `connection.admit()` on a Context that never injected that service throws
// `cannot get property "connection.authentication" without inject`.

/** One header value, normalized to a string (arrays are joined, names are case-insensitive). */
export function headerOf(headers, name) {
  if (!headers) return undefined
  const wanted = name.toLowerCase()
  let value = headers[name]
  if (value === undefined) value = headers[wanted]
  if (value === undefined) {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === wanted) { value = headers[key]; break }
    }
  }
  if (Array.isArray(value)) return value.join(', ')
  return typeof value === 'string' ? value : undefined
}

/** Browser-originated request? A page fetch carries Sec-Fetch-*; a navigation has `none`. */
export function isBrowserRequest(req) {
  const site = headerOf(req?.headers, 'sec-fetch-site')
  if (site !== undefined) return site !== 'none'
  return headerOf(req?.headers, 'origin') !== undefined || headerOf(req?.headers, 'referer') !== undefined
}

/**
 * DSH route-auth rule: browser sessions are decided by the `webserver/authorize` waterfall, local
 * non-browser clients are anonymous there and still hit the handler's session confirmation below.
 */
export function safeRouteAuth(request) {
  const headers = request?.headers
  const site = headerOf(headers, 'sec-fetch-site')
  if (site !== undefined) return site === 'none' ? 'anonymous' : 'required'
  if (headerOf(headers, 'origin') !== undefined || headerOf(headers, 'referer') !== undefined) return 'required'
  return 'anonymous'
}

/**
 * The most privileged DSH context reachable from ours. Cordis service getters are inject-checked,
 * so the admission chain must be read from the root Context to touch its own dependencies.
 */
export function privilegedContext(ctx) {
  try {
    const root = ctx?.[Symbol.for('cordis.root')]
    if (root !== undefined && root !== null) return root
  } catch { /* no root symbol: use the caller's context */ }
  return ctx
}

/**
 * Positively confirm a DSH session for one request. Fail-closed by construction: only a live DSH
 * Peer (or an explicit "no rejection" from a line that enforces admission in the handler) counts.
 * An unavailable hook, a thrown verifier, an aborted or missing peer, or an unknown rejection all
 * refuse.
 */
export function confirmDshSession(connection, req) {
  const facts = { headers: req?.headers || {} }
  if (req?.signal !== undefined) facts.signal = req.signal
  if (req?.socket !== undefined) facts.socket = req.socket
  if (req?.method !== undefined) facts.method = req.method
  if (req?.url !== undefined) facts.url = req.url
  const live = (admission) => Boolean(
    admission && typeof admission === 'object' && admission.peer !== undefined &&
    admission.peer !== null && admission.peer.signal !== undefined &&
    admission.peer.signal !== null && admission.peer.signal.aborted !== true,
  )

  let sourceRejection
  let credentialRejection
  if (connection && typeof connection.admit === 'function') {
    try {
      const admission = connection.admit(facts)
      if (live(admission)) return { confirmed: true, via: 'connection.admit', peer: admission.peer }
      const status = admission && typeof admission.rejection === 'number' ? admission.rejection : 401
      if (status === 401 || status === 503) credentialRejection = 401
      else sourceRejection = status
    } catch {
      return { confirmed: false, status: 401, via: 'connection.admit', reason: 'the DSH session verifier failed' }
    }
  }

  let authentication
  try { authentication = connection?.authentication } catch { authentication = undefined }
  if (authentication && typeof authentication.authenticate === 'function') {
    try {
      const admission = authentication.authenticate(facts)
      if (live(admission)) return { confirmed: true, via: 'connection.authentication', peer: admission.peer }
      const status = admission && typeof admission.rejection === 'number' ? admission.rejection : 401
      if (status === 401 || status === 503) credentialRejection = 401
      else sourceRejection = sourceRejection ?? status
    } catch {
      return { confirmed: false, status: 401, via: 'connection.authentication', reason: 'the DSH session verifier failed' }
    }
  }

  if (sourceRejection !== undefined) {
    return { confirmed: false, status: sourceRejection, via: 'connection.admit', reason: 'the request source is not trusted by DSH' }
  }
  if (credentialRejection !== undefined) {
    return { confirmed: false, status: credentialRejection, via: 'connection.authentication', reason: 'no DSH session credential was accepted' }
  }

  if (connection && typeof connection.requestRejection === 'function') {
    try {
      const rejection = connection.requestRejection({ headers: facts.headers })
      if (rejection === 401 || rejection === 403) {
        return { confirmed: false, status: rejection, via: 'connection.requestRejection', reason: 'DSH refused the request' }
      }
      if (rejection === undefined) return { confirmed: true, via: 'connection.requestRejection' }
      return { confirmed: false, status: 401, via: 'connection.requestRejection', reason: 'DSH returned an unrecognized rejection' }
    } catch {
      return { confirmed: false, status: 401, via: 'connection.requestRejection', reason: 'the DSH admission hook failed' }
    }
  }

  return { confirmed: false, status: 401, via: 'none', reason: 'this DSH build exposes no way to confirm a session' }
}

/** Which session-confirmation hooks this DSH build offers (for status reports and diagnostics). */
export function sessionProbe(connection) {
  const has = (name) => {
    try { return Boolean(connection && typeof connection[name] === 'function') } catch { return false }
  }
  let authentication = false
  try { authentication = typeof connection?.authentication?.authenticate === 'function' } catch { authentication = false }
  const mechanisms = []
  if (has('admit')) mechanisms.push('connection.admit')
  if (authentication) mechanisms.push('connection.authentication')
  if (has('requestRejection')) mechanisms.push('connection.requestRejection')
  return { available: mechanisms.length > 0, mechanisms }
}
