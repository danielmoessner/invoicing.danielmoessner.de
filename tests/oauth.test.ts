import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { routes } from '../server/routes.ts'
import { clearRedirect, finishRedirect, scope, startRedirect, takeRedirect } from '../src/oauth.ts'
import { defaultSources } from '../src/sources.ts'
import { newDraft } from '../src/invoice.ts'

const origin = 'http://localhost:5173'
const config = { clientId: 'demo-client', redirectUri: origin }

function browser(t: TestContext) {
  const values = new Map<string, string>()
  let target = ''
  const location = { origin, search: '', assign: (url: string) => { target = url } }
  const history = { replaceState: (_state: unknown, _title: string, url: string) => {
    assert.equal(url, '/')
    location.search = ''
  } }
  const sessionStorage = {
    getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
  for (const [name, value] of Object.entries({ location, history, sessionStorage })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  return { values, location, destination: () => new URL(target) }
}

test('same-tab login uses online access, one file scope, PKCE, and cleans the return URL before exchange', async t => {
  const tab = browser(t)
  await startRedirect(config)
  const url = tab.destination()
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth')
  const params = url.searchParams
  assert.equal(params.get('scope'), scope)
  assert.equal(params.get('include_granted_scopes'), 'false')
  assert.equal(params.get('client_id'), config.clientId)
  assert.equal(params.get('redirect_uri'), config.redirectUri)
  assert.equal(params.get('response_type'), 'code')
  assert.equal(params.get('access_type'), 'online')
  assert.equal(params.get('code_challenge_method'), 'S256')
  assert.ok(!params.has('code_verifier') && !params.has('client_secret'))
  tab.location.search = '?code=demo%2F123&state=' + params.get('state')
  const result = takeRedirect()!
  assert.equal(takeRedirect(), undefined)
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/auth/google')
    assert.equal(init.method, 'POST')
    assert.equal(tab.location.search, '')
    const { code, verifier } = JSON.parse(String(init.body))
    assert.equal(code, 'demo/123')
    assert.equal(createHash('sha256').update(verifier).digest('base64url'), params.get('code_challenge'))
    return Response.json({ token: 'test-token', expiresIn: 3600 })
  })
  const { access } = await finishRedirect(config, result)
  assert.equal(access.token, 'test-token')
  assert.ok(access.expires > Date.now() + 3500000)
  assert.equal(tab.values.size, 0)
  await assert.rejects(finishRedirect(config, result), /ungültig/)
  assert.equal(mock.mock.callCount(), 1)
})

test('mismatched tab, origin, client, duplicate state, cancellation and timeout cannot exchange a code', async t => {
  const tab = browser(t)
  const mock = t.mock.method(globalThis, 'fetch')
  await assert.rejects(startRedirect({ ...config, redirectUri: 'https://unrelated.example/' }))
  await startRedirect(config)
  const state = tab.destination().searchParams.get('state')!
  const params = new URLSearchParams({ state, code: 'test' })
  await assert.rejects(finishRedirect(config, new URLSearchParams({ state: 'wrong', code: 'test' })))
  await assert.rejects(finishRedirect(config, new URLSearchParams(params + '&state=second')))
  await assert.rejects(finishRedirect(config, new URLSearchParams({ state, error: 'access_denied' })), /abgebrochen/)
  await assert.rejects(finishRedirect(config, params))
  await startRedirect(config)
  params.set('state', tab.destination().searchParams.get('state')!)
  await assert.rejects(finishRedirect({ ...config, clientId: 'other' }, params))
  await startRedirect(config)
  params.set('state', tab.destination().searchParams.get('state')!)
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 601000)
  await assert.rejects(finishRedirect(config, params))
  assert.equal(tab.values.size, 0)
  assert.equal(mock.mock.callCount(), 0)
})

test('renewal keeps the draft in this tab across cancellation and never sends it to Google or the server', async t => {
  const tab = browser(t)
  const resume = { id: 'my-workbook', draft: newDraft(), sources: defaultSources }
  resume.draft.items[0].description = 'private-line-item'
  await startRedirect(config, resume)
  const state = tab.destination().searchParams.get('state')!
  await assert.rejects(finishRedirect(config, new URLSearchParams({ state, error: 'access_denied' })))
  await startRedirect(config)
  const retry = tab.destination()
  assert.ok(!retry.href.includes('private-line-item') && !retry.href.includes(resume.id))
  const next = retry.searchParams.get('state')!
  assert.notEqual(state, next)
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.deepEqual(Object.keys(JSON.parse(String(init.body))).sort(), ['code', 'verifier'])
    return Response.json({ token: 'test', expiresIn: 3600 })
  })
  const result = await finishRedirect(config, new URLSearchParams({ state: next, code: 'test' }))
  assert.deepEqual(result.resume, resume)
  clearRedirect()
  assert.equal(tab.values.size, 0)
})

test('exchange is same-origin only, keeps the secret server-side, and discards refresh tokens and unrelated scopes', async t => {
  const secret = 'test-secret'
  const server = createServer()
  const send = globalThis.fetch
  let credential: string | undefined = secret
  const getConfig = () => ({ clientId: config.clientId, apiKey: 'key' })
  let publicHost = 'localhost:5173'
  server.on('request', (req, res) => {
    // Simulate the Host header forwarded by the reverse proxy on a random test port.
    req.headers.host = publicHost
    const handler = routes({ GOOGLE_CLIENT_ID: config.clientId, GOOGLE_API_KEY: 'key', GOOGLE_CLIENT_SECRET: credential })
    handler(req, res, () => res.writeHead(404).end())
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const host = 'http://127.0.0.1:' + address.port
  const endpoint = host + '/auth/google'
  const verifier = 'x'.repeat(43)
  const headers = { origin, 'content-type': 'application/json' }
  const post = { method: 'POST', headers, body: JSON.stringify({ code: 'a/b', verifier }) }
  const settings = await send(host + '/config.json')
  assert.equal(settings.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await settings.json(), { ...getConfig(), redirectUri: origin })
  let expectedRedirect = origin
  let granted = scope
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token')
    assert.equal(init.redirect, 'error')
    assert.equal(init.method, 'POST')
    assert.deepEqual(Object.fromEntries(init.body as URLSearchParams), {
      client_id: config.clientId, client_secret: secret, code: 'a/b', grant_type: 'authorization_code',
      code_verifier: verifier, redirect_uri: expectedRedirect,
    })
    return Response.json({ access_token: 'demo-token', expires_in: 3600, scope: granted, refresh_token: 'do-not-store' })
  })
  assert.equal((await send(endpoint)).status, 405)
  assert.equal((await send(endpoint, { ...post, headers: { ...headers, origin: 'https://unrelated.example' } })).status, 403)
  assert.equal((await send(endpoint, { ...post, body: '{}' })).status, 400)
  assert.equal((await send(endpoint, { ...post, body: 'x'.repeat(4100) })).status, 413)
  assert.equal(mock.mock.callCount(), 0)
  const response = await send(endpoint, post)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { token: 'demo-token', expiresIn: 3600 })
  for (publicHost of ['127.0.0.1:5173', 'localhost:18084', 'unrelated.example', 'invoicing.danielmoessner.de.example']) {
    assert.equal((await send(host + '/config.json')).status, 403)
    assert.equal((await send(endpoint, post)).status, 403)
  }
  publicHost = 'invoicing.danielmoessner.de'
  expectedRedirect = 'https://invoicing.danielmoessner.de'
  assert.deepEqual(await (await send(host + '/config.json')).json(), { ...getConfig(), redirectUri: expectedRedirect })
  assert.equal((await send(endpoint, post)).status, 403)
  headers.origin = expectedRedirect
  assert.equal((await send(endpoint, post)).status, 200)
  granted = scope + ' email'
  assert.equal((await send(endpoint, post)).status, 403)
  credential = undefined
  assert.deepEqual(await (await send(host + '/config.json')).json(), getConfig())
  assert.equal((await send(endpoint, post)).status, 503)
  assert.equal(mock.mock.callCount(), 3)
})
