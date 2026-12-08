// dsh-xerj — one-shot Host approval gate for MODEL-initiated binary installs.
//
// `xerj_install` downloads an executable from GitHub. When the model triggers it, the Host user
// must approve that exact download first. DSH's approval seam (`ctx.approval.request`) is
// one-shot (`allowed-once` is the only grant) and fail-closed: a missing service/agent, a throwing
// answerer, an aborted call, or a rogue return all resolve to `unavailable`/`cancelled` and the
// download must NOT start.
//
// The Settings page's "安装最新版 / Install latest" button is a direct user action (a click), so it
// does not go through this module; only the model-facing tool does.
//
// Every ask/outcome pair is appended to `<root>/consent.log` as JSONL for audit (0600).

import fs from 'node:fs'
import path from 'node:path'

export const INSTALL_TOOL_NAME = 'xerj_install'
export const APPROVAL_OUTCOMES = ['allowed-once', 'rejected', 'cancelled', 'unavailable']

export function consentLogFile(root) {
  return path.join(root, 'consent.log')
}

/** Append one audit record. Never throws: a log failure must not change the decision. */
export function appendConsentRecord(root, record) {
  if (!root) return
  try {
    fs.mkdirSync(root, { recursive: true })
    fs.appendFileSync(consentLogFile(root), `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 })
  } catch {
    /* audit failure is reported through the returned outcome, not by throwing */
  }
}

export function installApprovalReason({ version, root }) {
  const target = path.join(root, 'bin')
  return `dsh-xerj wants to download and install the official XERJ binary from github.com/xerj-org/xerj releases (version: ${version}) into ${target}, verifying the release SHA-256 before unpacking. Approve once to allow this download; deny to cancel it.`
}

/**
 * Ask the Host approval seam for a single-use grant to download/install the XERJ binary.
 * Returns `{ outcome, reason, callId }`; only `allowed-once` permits the download.
 */
export async function requestInstallApproval(ctx, exec, options = {}) {
  const root = options.root
  const version = options.version || 'latest'
  const reason = installApprovalReason({ version, root })
  const callId = exec && exec.callId !== undefined ? String(exec.callId) : undefined
  const base = { at: new Date().toISOString(), tool: INSTALL_TOOL_NAME, version, reason, ...(callId ? { callId } : {}) }
  const finish = (outcome, extra = {}) => {
    appendConsentRecord(root, { ...base, outcome, ...extra })
    return { outcome, reason, callId }
  }

  let approval
  try {
    approval = ctx && typeof ctx.get === 'function' ? ctx.get('approval') : undefined
  } catch {
    approval = undefined
  }
  if (!approval || typeof approval.request !== 'function') {
    return finish('unavailable', { detail: 'no approval service is composed' })
  }
  if (!exec || exec.agent === undefined) {
    return finish('unavailable', { detail: 'the tool call has no agent to route the approval through' })
  }
  let outcome
  try {
    outcome = await approval.request({
      agent: exec.agent,
      toolName: INSTALL_TOOL_NAME,
      ...(callId !== undefined ? { callId } : {}),
      reason,
      signal: exec.signal,
    })
  } catch (error) {
    return finish('unavailable', { detail: String((error && error.message) || error).slice(0, 300) })
  }
  if (!APPROVAL_OUTCOMES.includes(outcome)) outcome = 'unavailable'
  return finish(outcome)
}

/** Model-facing explanation for a denied install (the download never started). */
export function approvalDeniedOutput(outcome) {
  switch (outcome) {
    case 'rejected':
      return 'Install not started: the host did not approve this download. If approval prompts are disabled in this session, run the install yourself from Settings → dsh-xerj and click "安装最新版" — that click is a direct user action and needs no prompt.'
    case 'cancelled':
      return 'Install not started: the approval request was cancelled (the tool call was aborted).'
    case 'unavailable':
      return 'Install blocked: no Host approval channel is available to authorize a model-initiated download. Run the install yourself from Settings → dsh-xerj → "安装最新版", or enable approval prompts and retry.'
    default:
      return `Install not started: approval outcome "${outcome}".`
  }
}
