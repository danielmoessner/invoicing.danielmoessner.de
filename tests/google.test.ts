import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultSources } from '../src/sources.ts'
import {
  prepareGoogle, configuredSources, connectSheet, forgetSession, forgetSources, loadSources, restoreConnection,
  saveSession, saveSources, spreadsheetId, withSheet,
} from '../src/google.ts'

const config = { clientId: 'test', apiKey: 'key', projectNumber: '123' }
const link = 'https://docs.google.com/spreadsheets/d/book_01-xy/edit?gid=3#gid=3'

function storage(t: import('node:test').TestContext, name: 'localStorage' | 'sessionStorage') {
  const saved = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value: {
    getItem: (key: string) => saved.get(key),
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  } })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous)
    else Reflect.deleteProperty(globalThis, name)
  })
  return saved
}

test('remember only the selected ID and validated sources, then forget them', t => {
  const saved = storage(t, 'localStorage')
  storage(t, 'sessionStorage')
  assert.equal(loadSources(), undefined)
  const mapping = { ...defaultSources, customerSheet: 'Contacts', invoiceSheet: 'Ledger', invoiceColumn: 'G',
    customerNumberColumn: '', settingsValueColumn: 'D', receiptColumn: 'Q' }
  const extra = { ...mapping, token: 'private', customers: ['private'], apiKey: 'secret' }
  saveSources(spreadsheetId(link)!, extra)
  assert.equal(saved.size, 1)
  const [key, raw] = [...saved][0]
  assert.deepEqual(JSON.parse(raw), { id: 'book_01-xy', sources: mapping })
  assert.deepEqual(loadSources(), { link: link.split('?')[0], sources: mapping })
  assert.throws(() => saveSources('book_02', { ...mapping, invoiceColumn: '2' }))
  assert.equal(saved.get(key), raw)
  saveSources('book_02', defaultSources)
  assert.equal(saved.size, 1)
  assert.equal(loadSources()?.link, 'https://docs.google.com/spreadsheets/d/book_02/edit')
  saved.set(key, 'bad data')
  assert.equal(loadSources(), undefined)
  saved.set(key, JSON.stringify({ id: 'invalid/id', sources: mapping }))
  assert.equal(loadSources(), undefined)
  forgetSources()
  assert.equal(saved.size, 0)
})

test('accept a spreadsheet ID or a native Google Sheets link', () => {
  assert.equal(spreadsheetId(''), undefined)
  assert.equal(spreadsheetId(link), 'book_01-xy')
  assert.equal(spreadsheetId(' 1actual_long-id123456789 '), '1actual_long-id123456789')
  assert.equal(spreadsheetId(' https://docs.google.com/spreadsheets/u/1/d/example/edit '), 'example')
  for (const invalid of ['https://other.example/spreadsheets/d/book', 'file:///tmp/test',
    'https://docs.google.com/spreadsheets/d/e/public/pubhtml', 'https://docs.google.com/spreadsheets/d/..'])
    assert.throws(() => spreadsheetId(invalid))
})

const auth = { token: 'test', expires: Date.now() + 3600000 }

test('a missing client secret shows setup and never opens a popup', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(config))
  await assert.rejects(prepareGoogle(), /GOOGLE_CLIENT_SECRET/)
})

test('a configured server enables same-tab sign-in without the popup script', async t => {
  const ready = { ...config, redirectUri: 'http://localhost:5173' }
  t.mock.method(globalThis, 'fetch', async () => Response.json(ready))
  assert.deepEqual(await prepareGoogle(), ready)
})

function sheetResponse() {
  const tabs = {
    Kunden: [['Name', 'Straße', 'PLZ', 'Ort', 'E-Mail']],
    Rechnungen: [['Rechnungsnummer'], ['388']],
    Einstellungen: Object.entries({
      Name: 'Firma', Straße: 'Weg 1', PLZ: '10115', Ort: 'Berlin', 'USt-ID': 'DE000000000',
      'E-Mail': 'test@example.org', Bank: 'Bank', IBAN: 'DE00', Kontoinhaber: 'Firma', Zahlungsziel: '10',
    }),
  }
  const sheets = Object.entries(tabs).map(([title, rows], sheetId) => ({
    properties: { title, sheetId },
    data: [{ rowData: rows.map(row => ({ values: row.map(formattedValue => ({ formattedValue })) })) }],
  }))
  return Response.json({ properties: { title: 'Faktura' }, sheets })
}

test('reload reuses the tab token and reads the mapped sheet afresh without a Google popup', async t => {
  const persistent = storage(t, 'localStorage')
  const tab = storage(t, 'sessionStorage')
  const auth = { id: 'book_01-xy', expires: Date.now() + 100000, token: 'private', data: 'excluded' }
  saveSources(auth.id, { ...defaultSources, invoiceColumn: 'G' })
  saveSession(config, auth)
  assert.ok(![...persistent.values()][0].includes(auth.token))
  assert.deepEqual(JSON.parse([...tab.values()][0]), {
    id: auth.id, expires: auth.expires, clientId: config.clientId, token: auth.token,
  })
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer private')
    assert.equal(new URL(url).pathname, '/v4/spreadsheets/book_01-xy')
    assert.equal(new URL(url).searchParams.getAll('ranges')[1], "'Rechnungen'!G:G")
    const response = await sheetResponse().json()
    response.sheets[1].data[0].startColumn = 6
    return Response.json(response)
  })
  assert.equal((await restoreConnection(config))?.book.next, 389)
  forgetSession()
  assert.equal(await restoreConnection(config), undefined)
  assert.equal(mock.mock.callCount(), 1)
  assert.equal(loadSources()?.sources.invoiceColumn, 'G')
  saveSession(config, auth)
  forgetSources()
  assert.equal(tab.size, 0)
})

test('expired, corrupt, wrong-client and wrong-file sessions cannot trigger a request', async t => {
  storage(t, 'localStorage')
  const tab = storage(t, 'sessionStorage')
  const auth = { id: 'book_01-xy', token: 'private', expires: Date.now() + 100000 }
  const mock = t.mock.method(globalThis, 'fetch', async () => sheetResponse())
  saveSources(auth.id, defaultSources)
  saveSession(config, { ...auth, expires: Date.now() })
  assert.equal(await restoreConnection(config), undefined)
  saveSession(config, auth)
  tab.set([...tab.keys()][0], '{')
  assert.equal(await restoreConnection(config), undefined)
  saveSession(config, auth)
  assert.equal(await restoreConnection({ ...config, clientId: 'other' }), undefined)
  saveSession(config, auth)
  saveSources('book2', defaultSources)
  assert.equal(await restoreConnection(config), undefined)
  assert.equal(tab.size, 0)
  assert.equal(mock.mock.callCount(), 0)
})

test('reject revoked access once and keep the saved column mapping for sign-in', async t => {
  storage(t, 'localStorage')
  const tab = storage(t, 'sessionStorage')
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 401 }))
  saveSources('book', defaultSources)
  saveSession(config, { id: 'book', expires: Date.now() + 100000, token: 'revoked' })
  await assert.rejects(restoreConnection(config), /abgelaufen/)
  assert.equal(tab.size, 0)
  assert.equal(await restoreConnection(config), undefined)
  assert.deepEqual(loadSources()?.sources, defaultSources)
  assert.equal(mock.mock.callCount(), 1)
})

test('an authorized sheet opens by link without loading the embedded picker or writing', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(new URL(url).pathname, '/v4/spreadsheets/book_01-xy')
    assert.equal(init.method ?? 'GET', 'GET')
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer test')
    return sheetResponse()
  })
  const connection = await connectSheet(config, link, defaultSources, auth)
  assert.equal(connection?.book.next, 389)
  assert.equal(connection?.session.id, 'book_01-xy')
  assert.equal(mock.mock.callCount(), 1)
})

test('one sign-in covers discovery and opening the saved workbook', async t => {
  const session = await withSheet(config, link, async selected => selected, auth)
  assert.equal(session?.token, auth.token)
  t.mock.method(globalThis, 'fetch', async () => sheetResponse())
  const connection = await connectSheet(config, link, defaultSources, auth)
  assert.equal(connection?.book.next, 389)
})

test('expired setup access requires re-authentication without opening a popup or reading the sheet', async t => {
  const mock = t.mock.method(globalThis, 'fetch')
  await assert.rejects(connectSheet(config, link, defaultSources, { token: 'expired', expires: 0 }), /abgelaufen/)
  assert.equal(mock.mock.callCount(), 0)
})

test('deployment defaults identify the spreadsheet and ranges, and can be overridden', async t => {
  const defaults = { ...config, spreadsheetId: '1actual_long-id123456789', invoiceSheet: 'Belege', invoiceColumn: 'f' }
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const request = new URL(url)
    if (request.pathname.endsWith('/book_01-xy')) return sheetResponse()
    assert.equal(request.pathname, '/v4/spreadsheets/1actual_long-id123456789')
    assert.equal(request.searchParams.getAll('ranges')[1], "'Belege'!F:F")
    const response = await sheetResponse().json()
    response.sheets[1].properties.title = 'Belege'
    response.sheets[1].data[0].startColumn = 5
    return Response.json(response)
  })
  const first = await connectSheet(defaults, undefined, undefined, auth)
  assert.equal(first?.book.target.column, 5)
  assert.equal(first?.book.next, 389)
  const second = await connectSheet(defaults, link, {
    ...defaultSources,
  }, auth)
  assert.equal(second?.session.id, 'book_01-xy')
  assert.equal(second?.book.target.column, 0)
})

test('a disabled Sheets API is reported instead of requesting the same grant again', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    error: { details: [{ reason: 'SERVICE_DISABLED' }] },
  }, { status: 403 }))
  await assert.rejects(connectSheet(config, link, defaultSources, auth), /deaktiviert/)
})

test('recover a missing picker callback after the popup grants access to the requested file', async t => {
  let disposed = false
  let requested = ''
  class Picker {
    setMimeTypes() { return this }
    setMode() { return this }
    setFileIds(id: string) { requested = id }
    setAppId() { return this }
    setDeveloperKey() { return this }
    setOAuthToken() { return this }
    setLocale() { return this }
    setTitle() { return this }
    setSelectableMimeTypes() { return this }
    addView() { return this }
    setCallback() { return this }
    build() { return this }
    setVisible() { window.dispatchEvent(new Event('focus')) }
    dispose() { disposed = true }
  }
  const picker = { PickerBuilder: Picker, DocsView: Picker, ViewId: {}, DocsViewMode: {} }
  Object.assign(globalThis, { google: { picker }, window: new EventTarget() })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'google')
    Reflect.deleteProperty(globalThis, 'window')
  })
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => ++calls === 1
    ? Response.json({}, { status: 404 }) : sheetResponse())
  const connection = await connectSheet(config, link, defaultSources, auth)
  assert.equal(requested, 'book_01-xy')
  assert.equal(connection?.book.title, 'Faktura')
  assert.equal(calls, 2)
  assert.ok(disposed)
})

test('use the configured column letters and never put Google credentials into the source map', () => {
  const sources = configuredSources({
    ...config, nameColumn: 'Y', customerNumberColumn: '', settingsValueColumn: 'F', receiptColumn: 'Q',
  })
  assert.deepEqual(sources, { ...defaultSources, nameColumn: 'Y', customerNumberColumn: '', settingsValueColumn: 'F', receiptColumn: 'Q' })
})

test('mappings predating projects still load, and configured projects survive a reload', t => {
  const persistent = storage(t, 'localStorage')
  const old = Object.fromEntries(Object.entries(defaultSources).filter(([key]) => !key.startsWith('project')))
  persistent.set('faktura.sources.v1', JSON.stringify({ id: 'existing', sources: old }))
  assert.deepEqual(loadSources()?.sources, defaultSources)
  const configured = { ...defaultSources, projectSheet: 'Projekte', projectNameColumn: 'B',
    projectNumberColumn: 'A', projectTotalColumn: 'K', projectExcludeColumn: 'AA' }
  saveSources('existing', configured)
  assert.deepEqual(loadSources()?.sources, configured)
})

test('a saved project mapping without Kunde discovers only the missing customer column on reload', async t => {
  const saved = storage(t, 'localStorage')
  storage(t, 'sessionStorage')
  const { projectCustomerColumn: _, ...old } = defaultSources
  const sources = { ...old, projectSheet: "Team's Projekte", projectNameColumn: 'B',
    projectNumberColumn: 'A', projectTotalColumn: 'C', projectExcludeColumn: 'D' }
  saved.set('faktura.sources.v1', JSON.stringify({ id: 'existing', sources }))
  saveSession(config, { ...auth, id: 'existing' })
  const header = ['P#', 'Projektname', 'Unbezahlt', 'Abschlussdatum', 'Kunde']
  const row = ['123', 'Website', '250', '', 'Nordlicht GmbH']
  const grid = (rows: string[][]) => ({
    properties: { title: sources.projectSheet, sheetId: 7 },
    data: [{ rowData: rows.map(cells => ({ values: cells.map(formattedValue => ({ formattedValue })) })) }],
  })
  let scans = 0
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const ranges = new URL(url).searchParams.getAll('ranges')
    if (ranges.length === 1) {
      assert.deepEqual(ranges, ["'Team''s Projekte'!1:1"])
      scans++
      return Response.json({ sheets: [grid([header])] })
    }
    assert.ok(ranges.includes("'Team''s Projekte'!A:E"))
    const data = await sheetResponse().json()
    data.sheets.push(grid([header, row]))
    return Response.json(data)
  })
  const restored = await restoreConnection(config)
  assert.ok(restored)
  assert.deepEqual(restored.book.sources, { ...sources, projectCustomerColumn: 'E' })
  assert.equal(restored.book.projects[0].number, '123')
  assert.equal(restored.book.projects[0].customer, 'Nordlicht GmbH')
  saveSources('existing', restored.book.sources)
  assert.equal((await restoreConnection(config))?.book.projects[0].customer, 'Nordlicht GmbH')
  assert.equal(scans, 1)
})
