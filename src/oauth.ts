import type { Draft, Sender } from './invoice.ts'
import type { Reservation } from './sheets.ts'
import type { Sources } from './sources.ts'

export const scope = 'https://www.googleapis.com/auth/drive.file'
export type Access = { token: string, expires: number }
type Client = { clientId: string, redirectUri?: string }
type Resume = {
  id: string, sources: Sources, draft: Draft,
  pending?: { name: string, reservation: Reservation, sender: Sender, pdf: number[] }
}
type Request = { clientId: string, state: string, verifier: string, expires: number, resume?: Resume }
const key = 'invoicing.authorization.v1'

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function currentRequest(clientId: string): Request | undefined {
  try {
    const request = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (request?.clientId === clientId && request.expires > Date.now()) return request
    sessionStorage.removeItem(key)
  } catch { /* Missing or disabled storage is handled before leaving the app. */ }
}

// Only the matching browser tab can complete this one-time code exchange.
export async function startRedirect({ clientId, redirectUri }: Client, resume?: Resume) {
  if (redirectUri !== location.origin + '/') throw new Error('Ungültige Rücksprungadresse für die Google-Anmeldung.')
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const params = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', access_type: 'online',
    scope, include_granted_scopes: 'false', state, code_challenge_method: 'S256',
    code_challenge: base64url(new Uint8Array(digest)),
  })
  try {
    // Keep an interrupted draft on a retry after the user cancels at Google.
    const request: Request = { clientId, state, verifier, expires: Date.now() + 10 * 60_000,
      resume: resume ?? currentRequest(clientId)?.resume }
    sessionStorage.setItem(key, JSON.stringify(request))
  } catch {
    throw new Error('Der Browser konnte die Anmeldung nicht vorbereiten. Bitte Sitzungsspeicher zulassen.')
  }
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + params)
}

// Remove the one-time code before loading Google scripts or making any requests.
export function takeRedirect() {
  const params = new URLSearchParams(location.search)
  if (!params.has('code') && !params.has('error')) return
  history.replaceState(null, '', '/')
  return params
}

export async function finishRedirect({ clientId, redirectUri }: Client, params: URLSearchParams) {
  const request = currentRequest(clientId)
  if (!request || redirectUri !== location.origin + '/' || !request.state ||
      params.get('state') !== request.state || params.getAll('state').length !== 1)
    throw new Error('Die Google-Anmeldung ist ungültig oder abgelaufen. Bitte erneut anmelden.')
  // Consume the state even on cancellation or a lost response. Preserve only
  // the interrupted draft for a retry, never a reusable verifier.
  if (request.resume) sessionStorage.setItem(key, JSON.stringify({ ...request, state: '', verifier: '' }))
  else sessionStorage.removeItem(key)
  const code = params.get('code')
  if (params.has('error') || !code || params.getAll('code').length !== 1)
    throw new Error('Die Google-Anmeldung wurde abgebrochen.')
  const response = await fetch('/auth/google', {
    method: 'POST', cache: 'no-store', redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, verifier: request.verifier }), signal: AbortSignal.timeout(20000),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.token || !Number.isFinite(data.expiresIn) || data.expiresIn <= 60)
    throw new Error(data?.error === 'client' ? 'Bitte die Google-Client-ID und das zugehörige Client-Secret prüfen.'
      : 'Google konnte die Anmeldung nicht abschließen. Bitte erneut anmelden.')
  const access: Access = { token: data.token, expires: Date.now() + data.expiresIn * 1000 - 60000 }
  return { access, resume: request.resume }
}

export function clearRedirect() {
  try { sessionStorage.removeItem(key) } catch { /* Storage may be disabled. */ }
}
