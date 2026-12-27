import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultSources, sourceRanges, validateSources } from '../src/sources.ts'
import { blankItem, newDraft, projectCompletion, projectFields, type Project } from '../src/invoice.ts'
import { readCustomers, readLedger, readProjects, readSender, readWorkbook, reserve, reservationBatch } from '../src/sheets.ts'

const customers = [
  ['customer name', 'street', 'zipcode', 'city', 'email'],
  ['Müller', 'Weg 2', '04109', 'Leipzig', 'test@example.org'],
]
const settings = [
  ['Name', 'Beispiel GmbH'], ['Straße', 'Weg 4'], ['Ort', 'Leipzig'], ['PLZ', '04109'],
  ['USt-ID', 'DE000000000'], ['Rechnungstext', 'Erste Zeile\n\nLetzte Zeile'], ['E-Mail', 'test@example.org'],
  ['IBAN', 'DE00'], ['Bank', 'Beispiel'],
]

test('support English and German column names, ZIP text and optional customer number', () => {
  const customer = readCustomers(customers)[0]
  assert.equal(customer.zip, '04109')
  assert.equal(customer.name, 'Müller')
  assert.equal(customer.number, '')
  assert.deepEqual(readCustomers([['Person', 'Adresse', 'Code', 'Stadt', 'Postfach'], [], customers[1]]), [customer])
  assert.throws(() => readCustomers([['Name']]))
  assert.throws(() => readSender(settings.slice(0, -1)))
})

test('use the maximum across the entire column regardless of sorting, gaps and padding', () => {
  const header = ['Rechnungsnummer', 'Vorgang']
  assert.equal(readLedger([header]).next, 1)
  assert.equal(readLedger([header, ['00388'], [], ['3'], ['00201']]).next, 389)
  assert.equal(readLedger([header, ['00388'], ['388']]).next, 389)
  assert.equal(readLedger([header, ['Re-001'], ['2.5'], ['-1'], ['#N/A']]).next, 1)
  assert.throws(() => readLedger([header, ['999999999']]), /ausgeschöpft/)
  assert.equal(readLedger([['Beleg-Nr.'], ['123']]).next, 124)
  assert.throws(() => readLedger([['388']]), /A1/)
})

test('duplicate and invalid cashflow rows do not change the maximum or hide receipts', () => {
  const rows = Array.from({ length: 166 }, () => [] as string[])
  rows[0] = ['Beleg', 'Vorgang']
  rows[1] = ['400', 'first']
  rows.push(['00399'], ['00400', 'second'], ['400'], ['text'], ['9.5'], ['200'])
  const result = readLedger(rows, { ...defaultSources, invoiceSheet: 'Cashflow', invoiceColumn: 'G' })
  assert.equal(result.next, 401)
  assert.deepEqual(result.receipts.get(400), new Set(['first', 'second']))
  assert.equal(readLedger([...rows, ['450']]).next, 451)
})

test('simultaneous attempts use the same unique metadata ID and distinct receipts', () => {
  const target = { sheetId: 7, column: 0, receiptColumn: 1 }
  const a = reservationBatch({ number: 389, request: 'a', target })
  const b = reservationBatch({ number: 389, request: 'b', target })
  const c = reservationBatch({ number: 390, request: 'c', target })
  const first = a.requests[1].createDeveloperMetadata.developerMetadata
  const second = b.requests[1].createDeveloperMetadata.developerMetadata
  assert.equal(first.metadataId, second.metadataId)
  assert.notEqual(first.metadataValue, second.metadataValue)
  assert.deepEqual(first.location, { dimensionRange: a.requests[0].insertDimension.range })
  assert.notDeepEqual(a.requests[3], b.requests[3])
  assert.notEqual(second.metadataId, c.requests[1].createDeveloperMetadata.developerMetadata.metadataId)
})

function sheet(title: string, sheetId: number, rows: string[][], startColumn = 0) {
  return { properties: { title, sheetId }, data: [{ startColumn, rowData: rows.map(row => ({
    values: row.map(formattedValue => ({ formattedValue })),
  })) }] }
}

test('read only selected ranges and send only a number and receipt to the invoice tab', async t => {
  const sheets = [sheet('Rechnungen', 42, [['Rechnungsnummer', 'Vorgang'], ['388']]),
    sheet('Kunden', 0, customers), sheet('Einstellungen', 14, settings)]
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer mock')
    if (options.method === 'POST') {
      assert.equal(url, 'https://sheets.googleapis.com/v4/spreadsheets/selected:batchUpdate')
      const body = JSON.parse(String(options.body))
      assert.equal(body.requests.length, 4)
      assert.equal(body.requests[1].createDeveloperMetadata.developerMetadata.metadataId, 1000000389)
      assert.deepEqual(body.requests[0].insertDimension, {
        range: { sheetId: 42, dimension: 'ROWS', startIndex: 1, endIndex: 2 },
        inheritFromBefore: false,
      })
      const writes = body.requests.slice(2).map((r: { updateCells: object }) => r.updateCells)
      assert.deepEqual(writes, [
        { start: { sheetId: 42, rowIndex: 1, columnIndex: 0 }, fields: 'userEnteredValue,note',
          rows: [{ values: [{ userEnteredValue: { numberValue: 389 }, note: 'Invoicing: receipt' }] }] },
        { start: { sheetId: 42, rowIndex: 1, columnIndex: 1 }, fields: 'userEnteredValue,note',
          rows: [{ values: [{ userEnteredValue: { stringValue: 'receipt' }, note: 'Invoicing: receipt' }] }] },
      ])
      return Response.json({})
    }
    assert.deepEqual(new URL(url).searchParams.getAll('ranges'), ["'Kunden'!A:F", "'Rechnungen'!A:B", "'Einstellungen'!A:B"])
    return Response.json({ properties: { title: 'Test' }, sheets })
  })
  const book = await readWorkbook('selected', 'mock', { ...defaultSources, receiptColumn: 'B' })
  assert.equal(book.customers[0].zip, '04109')
  assert.equal(book.sender.invoiceText, 'Erste Zeile\n\nLetzte Zeile')
  await reserve('selected', 'mock', { number: book.next, target: book.target, request: 'receipt' }, book)
  assert.equal(mock.mock.callCount(), 2)
})

test('custom sources survive reload and an uncertain write in a multi-letter column', async t => {
  const sources = {
    ...defaultSources, customerSheet: "O'Brien", settingsSheet: 'Firma', invoiceSheet: 'Jahr 2026', invoiceColumn: ' aa ',
  }
  const invoices = sheet('Jahr 2026', 43, [['Invoice Number'], ['00399'], ['384']], 26)
  const sheets = [sheet("O'Brien", 0, customers), sheet('Firma', 14, settings), invoices]
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (options.method === 'POST') {
      const { requests } = JSON.parse(String(options.body))
      assert.equal(requests.length, 3)
      const { updateCells } = requests[2]
      assert.deepEqual(updateCells.start, { sheetId: 43, rowIndex: 1, columnIndex: 26 })
      assert.equal(updateCells.fields, 'userEnteredValue,note')
      const [cell] = updateCells.rows[0].values
      assert.equal(cell.userEnteredValue.numberValue, 400)
      const rows = invoices.data[0].rowData
      rows.splice(requests[0].insertDimension.range.startIndex, 0,
        { values: [{ ...cell, formattedValue: String(cell.userEnteredValue.numberValue) }] })
      assert.deepEqual(rows.map(row => row.values[0].formattedValue), ['Invoice Number', '400', '00399', '384'])
      throw new Error('lost response')
    }
    assert.deepEqual(new URL(url).searchParams.getAll('ranges'), ["'O''Brien'!A:F", "'Jahr 2026'!AA:AA", "'Firma'!A:B"])
    return Response.json({ properties: { title: 'Test' }, sheets })
  })
  const book = await readWorkbook('selected', 'mock', sources)
  assert.equal(book.customers[0].name, 'Müller')
  assert.equal(book.sources.invoiceColumn, 'AA')
  assert.equal(book.next, 400)
  await assert.rejects(reserve('selected', 'mock', { number: book.next, target: book.target, request: 'mine' }, book), /lost response/)
  const refreshed = await readWorkbook('selected', 'mock', book.sources)
  assert.equal(refreshed.next, 401)
  assert.ok(refreshed.receipts.get(book.next)?.has('mine'))
})

test('sharing a tab keeps neighbouring customer fields out of invoice reads and writes', async t => {
  const sources = {
    ...defaultSources, invoiceSheet: 'Kunden', invoiceColumn: 'B', streetColumn: 'C',
    zipColumn: 'D', cityColumn: 'E', emailColumn: 'F', customerNumberColumn: '',
  }
  const rows = [
    ['Person', 'Beleg', ...customers[0].slice(1)],
    [customers[1][0], '6', ...customers[1].slice(1)],
    [customers[1][0], '', ...customers[1].slice(1)],
    ['', '12'],
  ]
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const sheets = [sheet('Kunden', 0, rows), sheet('Einstellungen', 14, settings)]
    assert.deepEqual(new URL(url).searchParams.getAll('ranges'), ["'Kunden'!A:F", "'Einstellungen'!A:B"])
    return Response.json({ properties: { title: 'Test' }, sheets })
  })
  const book = await readWorkbook('selected', 'mock', sources)
  assert.equal(book.customers.length, 2)
  assert.equal(book.customers[1].city, 'Leipzig')
  assert.equal(book.next, 13)
  assert.equal(book.receipts.has(6), false)
  const batch = reservationBatch({ number: book.next, target: book.target, request: 'mine' })
  const insert = batch.requests[0].insertDimension
  assert.deepEqual(insert.range, { sheetId: 0, dimension: 'ROWS', startIndex: 1, endIndex: 2 })
  const write = batch.requests[2].updateCells!
  assert.deepEqual(write.start, { sheetId: 0, rowIndex: 1, columnIndex: 1 })
  assert.deepEqual(write.rows[0].values, [{ userEnteredValue: { numberValue: 13 }, note: 'Invoicing: mine' }])
  const prior = rows.slice()
  rows.splice(insert.range.startIndex, 0, Array(rows[0].length).fill(''))
  rows[write.start.rowIndex][write.start.columnIndex] = '13'
  assert.deepEqual([rows[0], ...rows.slice(2)], prior)
  const updated = await readWorkbook('selected', 'mock', sources)
  assert.deepEqual(updated.customers, book.customers)
  assert.equal(updated.next, 14)
})

test('recognize existing Faktura notes and new Invoicing notes on the same ledger', async t => {
  const invoices = sheet('Rechnungen', 42, [['Rechnungsnummer'], ['11'], ['12'], ['13']])
  const rows = invoices.data[0].rowData
  Object.assign(rows[1].values[0], { note: 'Faktura: previous' })
  Object.assign(rows[2].values[0], { note: 'Invoicing: current' })
  Object.assign(rows[3].values[0], { note: 'Other: unrelated' })
  const sheets = [invoices, sheet('Kunden', 0, customers), sheet('Einstellungen', 14, settings)]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ properties: { title: 'Test' }, sheets }))
  const book = await readWorkbook('selected', 'mock')
  assert.deepEqual(book.receipts, new Map([[11, new Set(['previous'])], [12, new Set(['current'])]]))
  assert.equal(book.next, 14)
})

test('only use column B for receipts when explicitly reserved', async t => {
  const invoices = sheet('Rechnungen', 42, [['Rechnungsnummer', 'Adresse'], ['12', 'Weg 1'], ['', 'Weg 2']])
  const sheets = [invoices, sheet('Kunden', 0, customers), sheet('Einstellungen', 14, settings)]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ properties: { title: 'Test' }, sheets }))
  const book = await readWorkbook('selected', 'mock')
  assert.equal(book.next, 13)
  assert.equal(book.target.receiptColumn, null)
  assert.equal(book.receipts.has(12), false)
})

test('formatted invoice numbers block reuse without counting dates or rounded fractions', async t => {
  const invoices = sheet('Rechnungen', 42, [['Nummer'], ['1.000'], ['24.12.2026'], ['1.002']])
  const rows = invoices.data[0].rowData
  for (const [index, numberValue, type] of [[1, 1000, 'NUMBER'], [2, 46380, 'DATE'], [3, 1001.8, 'NUMBER']] as const)
    Object.assign(rows[index].values[0], { effectiveValue: { numberValue }, effectiveFormat: { numberFormat: { type } } })
  Object.assign(rows[1].values[0], { note: 'Invoicing: committed' })
  const sheets = [invoices, sheet('Kunden', 0, customers), sheet('Einstellungen', 14, settings)]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ properties: { title: 'Test' }, sheets }))
  const book = await readWorkbook('selected', 'mock')
  assert.equal(book.next, 1001)
  assert.ok(book.receipts.get(1000)?.has('committed'))
})

test('bad sources fail before requesting Google data and wrong headers identify the cell', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  for (const patch of [{ invoiceColumn: 'A:B' }, { invoiceColumn: '2' }, { customerSheet: ' ' }, { invoiceSheet: 'Einstellungen' }])
    await assert.rejects(readWorkbook('selected', 'mock', { ...defaultSources, ...patch }))
  assert.equal(mock.mock.callCount(), 0)
  assert.throws(() => readLedger([['']], { ...defaultSources, invoiceSheet: 'Belege', invoiceColumn: 'F' }), /Belege.*F1/)
})

test('arbitrary headings and sparse grids map each customer, sender and invoice column by letter', async t => {
  const sources = {
    ...defaultSources,
    nameColumn: 'd', streetColumn: ' aA ', zipColumn: 'C', cityColumn: 'E', emailColumn: 'K', customerNumberColumn: 'A',
    invoiceColumn: 'G', receiptColumn: 'B', settingsKeyColumn: 'H', settingsValueColumn: 'D',
  }
  function grid(startColumn: number, ...rows: string[][]) {
    return sheet('', 0, rows, startColumn).data[0]
  }
  const tabs = [
    { properties: { title: 'Kunden', sheetId: 2 }, data: [
      grid(26, ['Weg'], ['Beispielstraße 11']),
      grid(2, ['Code', 'Person', 'Gemeinde'], ['01234', 'Test GmbH', 'Dresden']),
      grid(0, ['ID'], ['003']), grid(10, ['Postfach'], ['x@example.org']),
    ] },
    { properties: { title: 'Einstellungen', sheetId: 3 }, data: [
      grid(7, ...settings.map(([key]) => [key])), grid(3, ...settings.map(([, value]) => [value])),
    ] },
    { properties: { title: 'Rechnungen', sheetId: 9 }, data: [
      grid(6, ['Beleg'], ['786'], [], ['00012']), grid(1, ['Token'], ['previous']),
    ] },
  ]
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.deepEqual(new URL(url).searchParams.getAll('ranges'), [
      "'Kunden'!A:A", "'Kunden'!C:E", "'Kunden'!K:K", "'Kunden'!AA:AA",
      "'Rechnungen'!B:B", "'Rechnungen'!G:G", "'Einstellungen'!D:D", "'Einstellungen'!H:H",
    ])
    return Response.json({ properties: { title: 'Test' }, sheets: tabs })
  })
  const book = await readWorkbook('selected', 'mock', sources)
  assert.deepEqual(book.customers, [{
    name: 'Test GmbH', street: 'Beispielstraße 11', zip: '01234', city: 'Dresden', email: 'x@example.org', number: '003',
  }])
  assert.deepEqual(book.sender, readSender(settings))
  assert.equal(book.next, 787)
  assert.ok(book.receipts.get(786)?.has('previous'))
  const { requests } = reservationBatch({ number: book.next, target: book.target, request: 'mine' })
  const number = requests[2].updateCells!
  const receipt = requests[3].updateCells!
  assert.deepEqual(number.start, { sheetId: 9, rowIndex: 1, columnIndex: 6 })
  assert.deepEqual(receipt.start, { sheetId: 9, rowIndex: 1, columnIndex: 1 })
  assert.deepEqual(number.rows[0].values.map(cell => cell.userEnteredValue), [{ numberValue: 787 }])
  assert.deepEqual(receipt.rows[0].values.map(cell => cell.userEnteredValue), [{ stringValue: 'mine' }])
})

test('require letters and reject collisions, including shared tabs and optional fields', () => {
  for (const patch of [
    { nameColumn: '' }, { emailColumn: 'DD4' }, { streetColumn: ' z:z ' }, { zipColumn: 'd' },
    { invoiceSheet: 'Kunden', invoiceColumn: 'f' }, { receiptColumn: 'A' },
    { settingsKeyColumn: 'b' }, { settingsValueColumn: '' }, { customerNumberColumn: 'D' },
  ]) assert.throws(() => validateSources({ ...defaultSources, ...patch }))
  const sources = validateSources({ ...defaultSources, customerNumberColumn: ' ', receiptColumn: '' })
  assert.deepEqual(sourceRanges(sources), ["'Kunden'!A:E", "'Rechnungen'!A:A", "'Einstellungen'!A:B"])
  assert.equal(readCustomers([customers[0], [...customers[1], 'ignore']], sources)[0].number, '')
  assert.throws(() => readCustomers(customers, { ...sources, nameColumn: 'M' }), /Name.*M1/)
})

const legacy = { metadataId: 1000000389, metadataKey: 'nr', visibility: 'PROJECT', location: { spreadsheet: true } }
const target = { sheetId: 42, column: 6, receiptColumn: null }
const attempt = { number: 389, request: 'mine', target }
const oldRow = reservationBatch({ ...attempt, request: 'old' }).requests[1].createDeveloperMetadata.developerMetadata

async function conflict(t: import('node:test').TestContext, marker: object | null, competing?: string) {
  const invoices = sheet('Cashflow', 42, [['Nummer'], [''], ['388']], 6)
  const sheets = [invoices, sheet('Kunden', 0, customers), sheet('Einstellungen', 14, settings)]
  const writes: ReturnType<typeof JSON.parse>[] = []
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer mock')
    if (init.method === 'POST') {
      calls.push('write')
      const { requests } = JSON.parse(String(init.body))
      writes.push(requests)
      if (requests[0].deleteDeveloperMetadata) return Response.json({})
      return Response.json({ error: { message: 'Rejected by Sheets' } }, { status: 400 })
    }
    if (url.includes('/developerMetadata/')) {
      calls.push('lock')
      assert.equal(url, 'https://sheets.googleapis.com/v4/spreadsheets/selected/developerMetadata/1000000389')
      if (competing) Object.assign(invoices.data[0].rowData[1].values[0], {
        formattedValue: '00389', effectiveValue: { numberValue: 389 }, note: 'Invoicing: ' + competing,
      })
      return marker ? Response.json(marker) : Response.json({}, { status: 404 })
    }
    calls.push('read')
    return Response.json({ properties: { title: 'Test' }, sheets })
  })
  const live = await readWorkbook('selected', 'mock', { ...defaultSources, invoiceSheet: 'Cashflow', invoiceColumn: 'G' })
  return { calls, writes, issue: () => reserve('selected', 'mock', attempt, live) }
}

test('a deleted test row with a legacy spreadsheet lock is repaired in the same batch as the new row', async t => {
  const { calls, writes, issue } = await conflict(t, legacy)
  assert.equal(await issue(), undefined)
  assert.deepEqual(calls, ['read', 'write', 'lock', 'read', 'write'])
  assert.deepEqual(writes[1][0].deleteDeveloperMetadata.dataFilter.developerMetadataLookup, {
    metadataId: legacy.metadataId, metadataKey: 'nr', visibility: 'PROJECT',
    metadataLocation: { spreadsheet: true }, locationMatchingStrategy: 'EXACT_LOCATION',
  })
  assert.deepEqual(writes[1].slice(1), writes[0])
  assert.equal(writes[1][3].updateCells.start.columnIndex, 6)
})

test('clearing only the number replaces exactly the old row lock, never the next writer’s lock', async t => {
  const { writes, issue } = await conflict(t, oldRow)
  await issue()
  assert.deepEqual(writes[1][0].deleteDeveloperMetadata.dataFilter.developerMetadataLookup, {
    metadataId: oldRow.metadataId, metadataKey: oldRow.metadataKey, metadataValue: 'old', visibility: 'PROJECT',
  })
  assert.equal(writes[1][2].createDeveloperMetadata.developerMetadata.metadataValue, 'mine')
  assert.deepEqual(writes[1].slice(1), writes[0])
})

test('an invoice issued concurrently is returned for review without a second write', async t => {
  const { writes, issue } = await conflict(t, oldRow, 'other')
  assert.equal((await issue())?.next, 390)
  assert.equal(writes.length, 1)
})

test('an already committed receipt finishes without inserting a second row', async t => {
  const { writes, issue } = await conflict(t, oldRow, 'mine')
  assert.equal(await issue(), undefined)
  assert.equal(writes.length, 1)
})

test('other metadata and unrelated Sheets errors never trigger a delete or hide the reason', async t => {
  for (const marker of [null, { ...legacy, metadataKey: 'other' }, { ...legacy, visibility: 'DOCUMENT' },
    { ...oldRow, metadataKey: 'nr.7' }, { ...oldRow, location: { dimensionRange: { sheetId: 8, dimension: 'ROWS' } } }]) {
    await t.test(JSON.stringify(marker), async sub => {
      const { writes, issue } = await conflict(sub, marker)
      await assert.rejects(issue(), /Rejected by Sheets/)
      assert.equal(writes.length, 1)
    })
  }
})

const projectSources = {
  ...defaultSources, projectSheet: 'Projekte', projectNameColumn: 'B', projectNumberColumn: 'A',
  projectTotalColumn: 'D', projectExcludeColumn: 'E',
}

const mappedProjects = { ...projectSources, projectCustomerColumn: 'C' }
const projectHeader = ['P#', 'Projektname', 'Kunde', 'Unbezahlt', 'Abschlussdatum']
const shop = ['007', 'Shop', 'Nord', '125,50', '']
const otherShop = ['008', 'Shop', 'Süd', '125,50', '']

function selected(...projects: Project[]) {
  const items = projects.map(project => ({ ...blankItem(), ...projectFields(project) }))
  return projectCompletion({ ...newDraft(), date: '2026-11-28', serviceDate: '2026-10-10', items })
}

function projectBook(rows: string[][]) {
  return { properties: { title: 'Test' }, sheets: [
    sheet('Kunden', 0, customers), sheet('Rechnungen', 42, [['R#'], ['388']]),
    sheet('Projekte', 8, rows), sheet('Einstellungen', 14, settings),
  ] }
}

test('a linked invoice uses the latest project row and writes a real invoice date once with the invoice number', async t => {
  const chosen = readProjects([projectHeader, shop, otherShop], mappedProjects, 8)[0]
  assert.equal(chosen.customer, 'Nord')
  const completion = selected(chosen, chosen)
  assert.equal(completion?.projects.length, 1)
  assert.equal(completion?.date, '2026-11-28')
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (init.method !== 'POST') {
      assert.ok(new URL(url).searchParams.getAll('ranges').includes("'Projekte'!A:E"))
      return Response.json(projectBook([projectHeader, otherShop, [], ['009', 'Shop', 'Nord', '125,50', '01.10.2026'], shop]))
    }
    const { requests } = JSON.parse(String(init.body))
    assert.equal(requests.length, 4)
    assert.deepEqual(requests[0].updateCells, {
      start: { sheetId: 8, rowIndex: 4, columnIndex: 4 },
      fields: 'userEnteredValue,userEnteredFormat.numberFormat,note',
      rows: [{ values: [{ userEnteredValue: { numberValue: 46354 }, note: 'Invoicing: mine',
        userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd.mm.yyyy' } } }] }],
    })
    assert.equal(requests[1].insertDimension.range.sheetId, 42)
    assert.equal(requests[3].updateCells.rows[0].values[0].userEnteredValue.numberValue, 389)
    assert.equal(requests[3].updateCells.rows[0].values[0].note, 'Invoicing: mine')
    return Response.json({})
  })
  const live = await readWorkbook('selected', 'mock', mappedProjects)
  assert.equal(await reserve('selected', 'mock', { ...attempt, target: live.target, completion }, live), undefined)
  assert.equal(mock.mock.callCount(), 2)
})

test('each selected project keeps its own note and gets the same receipt as the invoice exactly once', async t => {
  const data = projectBook([projectHeader, shop, otherShop])
  const rows = data.sheets[2].data[0].rowData
  Object.assign(rows[1].values[4], { note: 'Rückfrage\nNoch offen' })
  Object.assign(rows[2].values[4], { note: 'Bestehende Notiz\nInvoicing: mine' })
  const mock = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json(data)
    const { requests } = JSON.parse(String(init.body))
    assert.equal(requests.length, 5)
    assert.equal(requests[0].updateCells.start.rowIndex, 2)
    assert.equal(requests[0].updateCells.rows[0].values[0].note, 'Bestehende Notiz\nInvoicing: mine')
    assert.equal(requests[1].updateCells.start.rowIndex, 1)
    assert.equal(requests[1].updateCells.rows[0].values[0].note, 'Rückfrage\nNoch offen\nInvoicing: mine')
    assert.equal(requests[4].updateCells.rows[0].values[0].note, 'Invoicing: mine')
    return Response.json({})
  })
  const live = await readWorkbook('selected', 'mock', mappedProjects)
  const completion = selected(live.projects[1], live.projects[0], live.projects[1])
  await reserve('selected', 'mock', { ...attempt, target: live.target, completion }, live)
  assert.equal(mock.mock.callCount(), 2)
})

test('different clients distinguish projects, and manual text and custom filters never close one', () => {
  const projects = readProjects([projectHeader, shop, ['007', 'Shop', 'Süd', '125,50', '']], mappedProjects, 8)
  assert.deepEqual(selected(...projects)?.projects.map(p => p.customer), ['Nord', 'Süd'])
  assert.deepEqual(projects.map(p => p.completion?.rowIndex), [1, 2])
  const duplicates = readProjects([projectHeader, shop, shop, otherShop], mappedProjects, 8)
  assert.deepEqual(duplicates.map(p => p.completion?.rowIndex), [null, null, 3])
  const line = { ...blankItem(), ...projectFields(projects[0]) }
  const edited = { ...line, price: '12,00', description: 'Zusatzarbeiten' }
  assert.deepEqual(projectCompletion({ ...newDraft(), items: [edited] })?.projects, [line.project])
  assert.equal(projectCompletion({ ...newDraft(), items: [{ ...line, project: undefined }] }), undefined)
  const custom = readProjects([[...projectHeader.slice(0, 4), 'Archiv'], shop], mappedProjects, 8)
  assert.equal(selected(...custom), undefined)
})

test('no invoice or date is written if a selected project is closed, ambiguous, missing, moved to a different sheet or protected by a formula', async t => {
  const completion = selected(...readProjects([projectHeader, shop, otherShop], mappedProjects, 8))
  const withFormula = projectBook([projectHeader, shop, otherShop])
  Object.assign(withFormula.sheets[2].data[0].rowData[1].values[4], { userEnteredValue: { formulaValue: '=""' } })
  const replaced = projectBook([projectHeader, shop, otherShop])
  replaced.sheets[2].properties.sheetId = 24
  let current = withFormula
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(current))
  const closed = [...shop.slice(0, 4), '01.12.2026']
  for (const data of [withFormula, replaced, projectBook([projectHeader, otherShop]),
    projectBook([projectHeader, closed, otherShop]), projectBook([projectHeader, shop, shop, otherShop]),
    projectBook([projectHeader, shop, closed, otherShop]), projectBook([[...projectHeader.slice(0, 4), 'Status'], shop, otherShop])]) {
    current = data
    const live = await readWorkbook('selected', 'mock', mappedProjects)
    assert.equal(await reserve('selected', 'mock', { ...attempt, target: live.target, completion }, live), live)
  }
  assert.equal(mock.mock.callCount(), 7)
})

test('an invoice lock retry rechecks the project and uses the new row after sorting', async t => {
  const writes: ReturnType<typeof JSON.parse>[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.includes('/developerMetadata/')) return Response.json(legacy)
    if (init.method !== 'POST') {
      const data = projectBook(writes.length ? [projectHeader, otherShop, shop] : [projectHeader, shop, otherShop])
      if (writes.length) Object.assign(data.sheets[2].data[0].rowData[2].values[4], { note: 'Aktuell' })
      return Response.json(data)
    }
    writes.push(JSON.parse(String(init.body)).requests)
    return Response.json({}, { status: writes.length === 1 ? 409 : 200 })
  })
  const live = await readWorkbook('selected', 'mock', mappedProjects)
  const completion = selected(live.projects[0])
  await reserve('selected', 'mock', { ...attempt, target: live.target, completion }, live)
  assert.equal(writes.length, 2)
  assert.equal(writes[0][0].updateCells.start.rowIndex, 1)
  assert.equal(writes[1][1].updateCells.start.rowIndex, 2)
  assert.equal(writes[1][1].updateCells.rows[0].values[0].note, 'Aktuell\nInvoicing: mine')
})

test('project suggestions ignore any populated filter, skip empty names and preserve project numbers', () => {
  const header = ['#', 'Projekt', 'Status', 'Total', 'Abschlussdatum']
  const rows = [
    header, ['0003', 'Redesign', 'Neu', '1.234,56 €', '  '], ['0004', 'Redesign', '', '150', '2026-01-01'],
    ['0005', 'Anderes', '', '1,200.20', 'x'], ['0006', 'Leer', '', '0', '0'], [], ['0007', ' ', '', '150'],
    ['0008', 'Webshop', '', '12,30'], ['0009', 'Test', '', 'EUR 0'], ['0010', 'Angebot', '', '#N/A'],
    ['0011', 'Hosting', '', '1,200.20'], ['0012', 'Support', '', ''],
  ]
  assert.deepEqual(readProjects(rows, projectSources), [
    { name: 'Redesign', number: '0003', total: 123456 },
    { name: 'Webshop', number: '0008', total: 1230 },
    { name: 'Test', number: '0009', total: 0 },
    { name: 'Angebot', number: '0010', total: null },
    { name: 'Hosting', number: '0011', total: 120020 },
    { name: 'Support', number: '0012', total: null },
  ])
  assert.throws(() => readProjects([header.slice(0, 4)], projectSources), /Projekte.*E1/)
  assert.throws(() => validateSources({ ...projectSources, projectExcludeColumn: 'D' }), /D/)
  assert.throws(() => validateSources({ ...projectSources, projectExcludeColumn: '' }), /Ausblenden/)
})

test('custom project columns use numeric totals and a hidden nonempty filter still excludes the row', async t => {
  const input = { ...projectSources, projectSheet: 'Jobs', projectTotalColumn: 'AA' }
  const projects = sheet('Jobs', 9, [['P#', 'Titel'], ['007', 'Shop'], ['008', 'Grafik'], ['009', 'Ohne Betrag']])
  const filter = sheet('', 0, [['Archiv'], [], ['']], 4).data[0]
  Object.assign(filter.rowData[2].values[0], { effectiveValue: { numberValue: 0 } })
  const price = sheet('', 0, [['Summe'], ['1.235 €'], ['42'], ['25%']], 26).data[0]
  Object.assign(price.rowData[1].values[0], { effectiveValue: { numberValue: 1234.56 }, effectiveFormat: { numberFormat: { type: 'CURRENCY' } } })
  Object.assign(price.rowData[3].values[0], { effectiveValue: { numberValue: .25 }, effectiveFormat: { numberFormat: { type: 'PERCENT' } } })
  projects.data.push(price, filter)
  const sheets = [projects, sheet('Kunden', 0, customers), sheet('Rechnungen', 1, [['R#']]), sheet('Einstellungen', 14, settings)]
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.method ?? 'GET', 'GET')
    assert.deepEqual(new URL(url).searchParams.getAll('ranges'), [
      "'Kunden'!A:F", "'Rechnungen'!A:A", "'Jobs'!A:B", "'Jobs'!E:E", "'Jobs'!AA:AA", "'Einstellungen'!A:B",
    ])
    return Response.json({ properties: { title: 'Test' }, sheets })
  })
  const book = await readWorkbook('selected', 'mock', input)
  assert.equal(mock.mock.callCount(), 1)
  assert.deepEqual(book.projects, [
    { name: 'Shop', number: '007', total: 123456 },
    { name: 'Ohne Betrag', number: '009', total: null },
  ])
})

test('Rechnungstext is optional and reads multiline text from the mapped settings columns', () => {
  const required = settings.filter(([key]) => key !== 'Rechnungstext')
  assert.equal(readSender(required).invoiceText, '')
  const swapped = settings.map(([key, value]) => ['', value, '', key])
  assert.equal(readSender(swapped, { ...defaultSources, settingsKeyColumn: 'D', settingsValueColumn: 'B' }).invoiceText, 'Erste Zeile\n\nLetzte Zeile')
})
