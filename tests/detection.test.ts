import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectSources } from '../src/sheets.ts'
import {
  defaultSources, matchColumns, matchTabs, sourceRanges, suggestSources, validateSources,
} from '../src/sources.ts'

const contacts = ['#', 'Name', 'Gruppe', 'Erstkontakt', 'Status', 'Straße', 'PLZ', 'Ort', 'E-Mail']

test('detect Kontakte and Cashflow by title, then request only the matching header rows', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url)
    assert.equal(pathname, '/v4/spreadsheets/selected')
    assert.equal(init.method ?? 'GET', 'GET')
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer mock')
    const ranges = searchParams.getAll('ranges')
    if (!ranges.length) {
      assert.equal(searchParams.get('fields'), 'sheets(properties(title))')
      const titles = ['Unrelated', 'Cashflow', 'Einstellungen', 'Kontakte']
      return Response.json({ sheets: titles.map(title => ({ properties: { title } })) })
    }
    assert.deepEqual(ranges, ["'Kontakte'!1:1", "'Cashflow'!1:1", "'Einstellungen'!1:1"])
    function tab(title: string, row: string[], startColumn = 0) {
      const values = row.map(formattedValue => ({ formattedValue }))
      return { properties: { title }, data: [{ startColumn, rowData: [{ values }] }] }
    }
    return Response.json({ sheets: [
      tab('Cashflow', ['#', 'R#', 'Betrag'], 5),
      tab('Kontakte', contacts),
      tab('Einstellungen', ['Name', 'Musterfirma']),
    ] })
  })
  const found = await detectSources('selected', 'mock', defaultSources)
  const sources = validateSources(suggestSources(defaultSources, found, {}, true))
  assert.equal(mock.mock.callCount(), 2)
  assert.deepEqual(sources, {
    ...defaultSources, customerSheet: 'Kontakte', customerNumberColumn: 'A', nameColumn: 'B',
    streetColumn: 'F', zipColumn: 'G', cityColumn: 'H', emailColumn: 'I',
    invoiceSheet: 'Cashflow', invoiceColumn: 'G',
  })
  assert.deepEqual(sourceRanges(sources), ["'Kontakte'!A:B", "'Kontakte'!F:I", "'Cashflow'!G:G", "'Einstellungen'!A:B"])
})

test('R# is always the invoice number on Rechnungen and # alone never selects a write column', () => {
  const tabs = { invoiceSheet: 'Rechnungen' }
  const found = (row: string[]) => matchColumns(tabs, new Map([['Rechnungen', row]]))
  assert.equal(found(['#', 'R', 'R#']).invoiceColumn, 'C')
  assert.equal(found(['#', 'R', 'R# info']).invoiceColumn, undefined)
  assert.equal(found(['R#', 'Rechnungsnummer']).invoiceColumn, undefined)
  assert.equal(found(['R#', 'R#']).invoiceColumn, undefined)
  assert.equal(found([...Array(26).fill(''), ' r # ']).invoiceColumn, 'AA')
  assert.equal(found(['Rechnungs-Nr.']).invoiceColumn, 'A')
  const ambiguous = suggestSources(defaultSources, found(['R#', 'R#']), {}, true)
  assert.throws(() => validateSources(ambiguous), /Rechnungsnummer/)
})

test('synonyms ignore punctuation, spacing, case and German sharp s, preserving real tab names', () => {
  const tabs = matchTabs(['CONTACTS', 'Cash Flow', 'Settings'], defaultSources, {})
  const found = matchColumns(tabs, new Map([
    ['CONTACTS', ['eMail Adresse', 'STRASSE', 'Kunden-Name', 'Zip Code', 'Stadt']],
    ['Cash Flow', ['Vorgangs-ID', 'Invoice No.']],
    ['Settings', ['Value', '', 'Key']],
  ]))
  const sources = validateSources(suggestSources(defaultSources, found, {}, true))
  assert.deepEqual(sources, {
    ...defaultSources,
    customerSheet: 'CONTACTS', customerNumberColumn: '', nameColumn: 'C', streetColumn: 'B',
    zipColumn: 'D', cityColumn: 'E', emailColumn: 'A', invoiceSheet: 'Cash Flow', invoiceColumn: 'B',
    receiptColumn: 'A', settingsSheet: 'Settings', settingsKeyColumn: 'C', settingsValueColumn: 'A',
  })
})

test('a manual tab works for shared data, explicit edits win, and a duplicate header is never guessed', () => {
  const edits = { customerSheet: "O'Brien", invoiceSheet: "O'Brien", nameColumn: 'J', customerNumberColumn: '' }
  const current = { ...defaultSources, ...edits }
  const tabs = matchTabs(['Kontakte', "O'Brien", 'Cashflow'], current, edits)
  const found = matchColumns(tabs, new Map([["O'Brien", [...contacts, 'Firma', 'R#']]]))
  assert.equal(found.nameColumn, undefined)
  assert.equal(found.customerNumberColumn, 'A')
  const sources = validateSources(suggestSources(current, found, edits, true))
  assert.equal(sources.nameColumn, 'J')
  assert.equal(sources.customerNumberColumn, '')
  assert.equal(sources.invoiceColumn, 'K')
  assert.equal(sources.customerSheet, "O'Brien")
})

test('no unrelated rows are fetched when tab names are missing or ambiguous', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    sheets: ['Kontakte', 'Customers', 'Unrelated'].map(title => ({ properties: { title } })),
  }))
  assert.deepEqual(await detectSources('id', 'test', defaultSources), {})
  assert.equal(mock.mock.callCount(), 1)
})

test('redetection keeps a saved custom column if its header is unknown', () => {
  const current = { ...defaultSources, invoiceColumn: 'Q' }
  const found = matchColumns({ invoiceSheet: 'Rechnungen' }, new Map([['Rechnungen', ['#', 'Custom']]]))
  assert.deepEqual(suggestSources(current, found, {}, false), current)
  assert.deepEqual(matchTabs(['Cashflow'], { ...current, invoiceSheet: 'Custom' }, { invoiceSheet: 'Custom' }), {})
})

test('Unbezahlt matches the project total only when the header is unambiguous', () => {
  const total = (row: string[]) => matchColumns({ projectSheet: 'Projekte' }, new Map([['Projekte', row]])).projectTotalColumn
  assert.equal(total(['Projektname', 'unbezahlt', 'Abschlussdatum']), 'B')
  assert.equal(total(['Gesamtbetrag', 'Unbezahlt']), undefined)
})

test('Projekte maps number, name, total and a custom skip column independently of customer and invoice fields', () => {
  const tabs = matchTabs(['Projekte', 'Kontakte', 'Cashflow'], defaultSources, {})
  const found = matchColumns(tabs, new Map([
    ['Projekte', ['P#', 'Kunde', 'Projektname', 'Total', '', 'Abschlussdatum']],
    ['Kontakte', contacts], ['Cashflow', ['R#']],
  ]))
  const sources = validateSources(suggestSources(defaultSources, found, {}, true))
  assert.equal(sources.projectSheet, 'Projekte')
  assert.equal(sources.projectNumberColumn, 'A')
  assert.equal(sources.projectNameColumn, 'C')
  assert.equal(sources.projectCustomerColumn, 'B')
  assert.equal(sources.projectTotalColumn, 'D')
  assert.equal(sources.projectExcludeColumn, 'F')
  assert.equal(sources.invoiceColumn, 'A')
  assert.equal(sources.customerNumberColumn, 'A')
  const changed = suggestSources(sources, found, { projectExcludeColumn: 'Z' }, false)
  assert.equal(changed.projectExcludeColumn, 'Z')
  assert.equal(suggestSources(sources, found, { projectCustomerColumn: '' }, false).projectCustomerColumn, '')
  assert.equal(matchColumns(tabs, new Map([['Projekte', ['Kundenname']]])).projectCustomerColumn, 'A')
  assert.deepEqual(matchTabs(['Projekte'], defaultSources, { projectSheet: '' }), {})
})
