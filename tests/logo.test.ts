import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadLogo } from '../src/logo.ts'
import { readSender } from '../src/sheets.ts'
import { defaultSources } from '../src/sources.ts'

const logo = 'https://tortuga-webdesign.de/logos/tortuga.svg'
const settings = [
  ['Name', 'Test'], ['Straße', 'Weg 1'], ['PLZ', '04109'], ['Ort', 'Leipzig'],
  ['E-Mail', 'test@example.org'], ['USt-ID', 'DE000000000'], ['Bank', 'Test'],
  ['IBAN', 'Test'], ['Kontoinhaber', 'Test'], ['Zahlungsziel', '10'],
]

test('Logo-URL follows the mapped settings columns and remains optional', async () => {
  assert.equal(readSender(settings).logoUrl, undefined)
  assert.equal(readSender([...settings, ['Logo-URL', '']]).logoUrl, undefined)
  assert.equal(await loadLogo(), undefined)
  const rows = [...settings, ['Logo-URL', logo]].map(([key, value]) => ['', value, '', key])
  const sender = readSender(rows, { ...defaultSources, settingsKeyColumn: 'D', settingsValueColumn: 'B' })
  assert.equal(sender.logoUrl, logo)
  for (const bad of ['broken', 'http://example.org/a.svg', 'https://user:pass@example.org/a.svg', 'data:image/svg+xml,test'])
    assert.throws(() => readSender([...settings, ['Logo-URL', bad]]), /Logo-URL/)
})

test('only the exact Tortuga SVG uses the local route, and a failed logo cannot be silently omitted', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async (_url: string, _init: RequestInit) =>
    new Response('missing', { status: 404 }))
  const other = 'https://example.org/logos/tortuga.svg'
  for (const url of [logo, other]) await assert.rejects(loadLogo(url), /Logo-URL/)
  for (const { arguments: [, init] } of mock.mock.calls) {
    assert.ok(init)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.referrerPolicy, 'no-referrer')
    assert.equal(init.redirect, 'error')
  }
  assert.deepEqual(mock.mock.calls.map(call => call.arguments[0]), ['/invoice-logo.svg', other])
})
