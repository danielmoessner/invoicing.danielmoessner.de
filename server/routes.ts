import type { IncomingMessage, ServerResponse } from 'node:http'

const scope = 'https://www.googleapis.com/auth/drive.file'

// The reverse proxy forwards the public host. Only local development uses HTTP.
function site(host = '') {
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return
  const local = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)
  return URL.parse((local ? 'http://' : 'https://') + host)?.origin
}

// Vite and the production server share this handler. Only the server knows
// the client secret. No tokens, authorization codes or sheet data are logged.
export function routes(env: Record<string, string | undefined>) {
  const secret = env.GOOGLE_CLIENT_SECRET
  const config = {
    clientId: env.GOOGLE_CLIENT_ID, apiKey: env.GOOGLE_API_KEY, projectNumber: env.GOOGLE_PROJECT_NUMBER,
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID, customerSheet: env.GOOGLE_CUSTOMER_SHEET,
    invoiceSheet: env.GOOGLE_INVOICE_SHEET, invoiceColumn: env.GOOGLE_INVOICE_COLUMN, settingsSheet: env.GOOGLE_SETTINGS_SHEET,
  }
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = req.url?.split('?')[0]
    if (path !== '/config.json' && path !== '/auth/google' && path !== '/invoice-logo.svg') return next()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    function finish(status: number, body?: object) {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }

    try {
      if (path === '/invoice-logo.svg') {
        if (req.method !== 'GET' && req.method !== 'HEAD') return finish(405)
        const logo = await fetch('https://tortuga-webdesign.de/logos/tortuga.svg', {
          redirect: 'error', signal: AbortSignal.timeout(10000),
        })
        if (!logo.ok || logo.headers.get('content-type')?.split(';')[0] !== 'image/svg+xml') return finish(502)
        const bytes = await logo.arrayBuffer()
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Content-Security-Policy': "sandbox; default-src 'none'" })
        res.end(new Uint8Array(bytes))
        return
      }

      const origin = site(req.headers.host)
      const redirectUri = secret && origin ? origin + '/' : undefined
      if (path === '/config.json') {
        if (req.method !== 'GET' && req.method !== 'HEAD') return finish(405)
        return finish(200, { ...config, redirectUri })
      }

      if (req.method !== 'POST') return finish(405)
      if (!secret || !config.clientId || !redirectUri) return finish(503)
      if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') return finish(403)
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 4096) return finish(413)
      }
      const { code, verifier } = JSON.parse(raw) ?? {}
      if (typeof code !== 'string' || !code || typeof verifier !== 'string' ||
          !/^[A-Za-z0-9_-]{43}$/.test(verifier)) return finish(400)

      const response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        body: new URLSearchParams({
          grant_type: 'authorization_code', client_id: config.clientId, client_secret: secret,
          redirect_uri: redirectUri, code, code_verifier: verifier,
        }),
      })
      const data = await response.json()
      if (!response.ok) return finish(400, { error: data.error === 'invalid_client' ? 'client' : 'code' })
      if (data.scope !== scope || typeof data.access_token !== 'string' || !data.access_token ||
          !Number.isFinite(data.expires_in) || data.expires_in <= 60) return finish(403)
      // Discard all other response fields, including any refresh token.
      finish(200, { token: data.access_token, expiresIn: data.expires_in })
    } catch (error) {
      finish(error instanceof SyntaxError ? 400 : 502)
    }
  }
}
