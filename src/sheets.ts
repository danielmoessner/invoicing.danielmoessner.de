import { logoUrl } from './logo.ts'
import { hundredths, matchesProject, projectKey, type Customer, type Project, type ProjectRef, type Sender } from './invoice.ts'
import { columnIndex, defaultSources, isCompletionDate, matchColumns, matchTabs, optionalColumn, sourceGroups, sourceRanges, validateSources, type Sources } from './sources.ts'

type Rows = string[][]
type LedgerTarget = { sheetId: number, column: number, receiptColumn: number | null }
export type Workbook = {
  title: string
  sources: Sources
  customers: Customer[]
  projects: Project[]
  projectNotes: Map<number, string>
  sender: Sender
  target: LedgerTarget
  receipts: Map<number, Set<string>>
  next: number
}

function key(label: string) {
  return label.toLowerCase().replace(/[\s._-]/g, '')
}

export function readCustomers([header = [], ...rows]: Rows, sources = defaultSources): Customer[] {
  for (const [field, label] of sourceGroups[0].fields) {
    const column = sources[field]
    if (!optionalColumn(field) && !header[columnIndex(column)])
      throw new Error(`Im Blatt „${sources.customerSheet}“ fehlt die Überschrift für „${label}“ in ${column}1.`)
  }
  const name = columnIndex(sources.nameColumn)
  const street = columnIndex(sources.streetColumn)
  const zip = columnIndex(sources.zipColumn)
  const city = columnIndex(sources.cityColumn)
  const email = columnIndex(sources.emailColumn)
  const number = columnIndex(sources.customerNumberColumn)
  return rows.filter(row => row[name]).map(row => ({
    name: row[name], street: row[street] ?? '', zip: row[zip] ?? '', city: row[city] ?? '',
    email: row[email] ?? '', number: row[number] ?? '',
  }))
}

function projectTotal(text: string) {
  // Currency-formatted numeric cells are already normalized from their raw
  // value. Also accept totals stored as text, such as "1.250,00 €".
  const amount = text.trim().replace(/^(?:EUR|€)\s*|\s*(?:EUR|€)$/gi, '')
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(amount)) return hundredths(amount.replaceAll('.', ''))
  if (/^\d{1,3}(?:,\d{3})+\.\d{1,2}$/.test(amount)) return hundredths(amount.replaceAll(',', ''))
  return hundredths(amount)
}

export function readProjects([header = [], ...rows]: Rows, sources: Sources, sheetId?: number): Project[] {
  const name = columnIndex(sources.projectNameColumn)
  const number = columnIndex(sources.projectNumberColumn)
  const total = columnIndex(sources.projectTotalColumn)
  const exclude = columnIndex(sources.projectExcludeColumn)
  const customer = sources.projectCustomerColumn ? columnIndex(sources.projectCustomerColumn) : -1
  for (const column of [sources.projectNameColumn, sources.projectNumberColumn, sources.projectTotalColumn, sources.projectExcludeColumn, sources.projectCustomerColumn]) {
    if (column && !header[columnIndex(column)])
      throw new Error(`Im Blatt „${sources.projectSheet}“ fehlt die Überschrift in ${column}1.`)
  }
  const projects: Project[] = []
  const counts = new Map<string, number>()
  const dated = isCompletionDate(header[exclude])
  rows.forEach((row, i) => {
    if (!row[name]?.trim()) return
    const project: Project = { name: row[name].trim(), number: row[number]?.trim() ?? '', total: projectTotal(row[total] ?? '') }
    if (row[customer]?.trim()) project.customer = row[customer].trim()
    // Include closed rows in the uniqueness check. A previous selection must
    // never transfer to a different project that happens to look identical.
    const id = projectKey(project)
    counts.set(id, (counts.get(id) ?? 0) + 1)
    if (row[exclude]?.trim()) return
    if (dated && sheetId !== undefined) project.completion = { sheetId, column: exclude, rowIndex: i + 1 }
    projects.push(project)
  })
  for (const project of projects) {
    if (project.completion && counts.get(projectKey(project)) !== 1) project.completion.rowIndex = null
  }
  return projects
}

export function readSender(rows: Rows, sources = defaultSources): Sender {
  const keyColumn = columnIndex(sources.settingsKeyColumn)
  const valueColumn = columnIndex(sources.settingsValueColumn)
  const settings = new Map(rows.map(row => [key(row[keyColumn] ?? ''), row[valueColumn]]))
  function get(label: string, optional = false) {
    const value = settings.get(key(label))
    if (!value && !optional) throw new Error(`Im Blatt „${sources.settingsSheet}“ fehlt „${label}“.`)
    return value ?? ''
  }
  return {
    name: get('Name'), street: get('Straße'), zip: get('PLZ'), city: get('Ort'),
    email: get('E-Mail'), phone: get('Telefon', true), website: get('Website', true),
    taxId: get('USt-ID'), bank: get('Bank'), iban: get('IBAN'), bic: get('BIC', true),
    invoiceText: get('Rechnungstext', true), logoUrl: logoUrl(get('Logo-URL', true)),
  }
}

export function readLedger([header = [], ...rows]: Rows, { invoiceSheet, invoiceColumn } = defaultSources) {
  if (!header[0] || /^\d+$/.test(header[0]))
    throw new Error(`Im Blatt „${invoiceSheet}“ fehlt eine Überschrift in ${invoiceColumn}1.`)
  const receipts = new Map<number, Set<string>>()
  let max = 0
  for (const [value, request] of rows) {
    if (!value || !/^\d+$/.test(value)) continue
    const n = Number(value)
    if (n > 999999999) continue
    max = Math.max(max, n)
    // Repeated cashflow entries must not hide a receipt after a lost reply.
    if (request) {
      const entries = receipts.get(n) ?? new Set<string>()
      entries.add(request)
      receipts.set(n, entries)
    }
  }
  if (max === 999999999) throw new Error('Der Nummernbereich ist ausgeschöpft.')
  return { receipts, next: max + 1 }
}

type Cell = {
  formattedValue?: string
  userEnteredValue?: { formulaValue?: string }
  effectiveValue?: { numberValue?: number, boolValue?: boolean }
  effectiveFormat?: { numberFormat?: { type: string } }
  note?: string
}
type Sheet = {
  properties: { title: string, sheetId: number }
  data?: { startColumn?: number, rowData?: { values?: Cell[] }[] }[]
}

const receiptPrefix = 'Invoicing: '
const receiptPrefixes = [receiptPrefix, 'Faktura: ']

function cellNote(request: string, existing?: string) {
  const receipt = receiptPrefix + request
  if (!existing) return receipt
  return existing.split('\n').includes(receipt) ? existing : existing + '\n' + receipt
}

function value(cell?: Cell) {
  return cell?.formattedValue?.trim() ?? ''
}

function ledgerValue(cell: Cell, receipt: string) {
  // Use the unrounded number even with grouping separators. Dates and
  // percentages also have numeric values in Sheets but are not invoice IDs.
  const number = cell.effectiveValue?.numberValue
  if (number === undefined) return value(cell)
  const format = cell.effectiveFormat?.numberFormat?.type
  return receipt || !format || format === 'NUMBER' || format === 'TEXT' ? String(number) : ''
}

export class ApiError extends Error {
  status: number
  needsPicker: boolean
  constructor(status: number, reason?: string, detail?: string) {
    const errors: Record<number, string> = {
      400: 'Bitte die Blattnamen und Spalten in den Datenquellen prüfen.',
      401: 'Google-Anmeldung abgelaufen. Bitte erneut anmelden.',
      403: 'Google verweigert den Zugriff. Bitte die Freigabe und Schreibrechte prüfen.',
      404: 'Die Tabelle wurde nicht gefunden. Bitte erneut verbinden.',
      429: 'Zu viele Anfragen an Google. Bitte kurz warten und erneut versuchen.',
    }
    const disabled = reason === 'SERVICE_DISABLED' || reason === 'accessNotConfigured'
    super(disabled ? 'Die Google Sheets API ist für dieses Google-Cloud-Projekt deaktiviert. Bitte die API aktivieren.'
      : detail ?? errors[status] ?? 'Google Sheets ist nicht erreichbar. Bitte erneut versuchen.')
    this.status = status
    this.needsPicker = !disabled && (status === 404 || status === 403)
  }
}

async function getSpreadsheet(id: string, token: string, fields: string, ranges: string[] = []) {
  const query = new URLSearchParams({ fields })
  for (const range of ranges) query.append('ranges', range)
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}?${query}`, {
    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}))
    throw new ApiError(response.status, error?.details?.[0]?.reason ?? error?.errors?.[0]?.reason)
  }
  return response.json()
}

export async function detectSources(id: string, token: string, current: Sources, edits: Partial<Sources> = {}) {
  const list: { sheets: { properties: { title: string } }[] } =
    await getSpreadsheet(id, token, 'sheets(properties(title))')
  const tabs = matchTabs(list.sheets.map(tab => tab.properties.title), current, edits)
  return detectColumns(id, token, tabs)
}

async function detectColumns(id: string, token: string, tabs: ReturnType<typeof matchTabs>) {
  // Read only row 1 of matching tabs, once per tab even for shared layouts.
  const titles = [...new Set(Object.values(tabs))]
  if (!titles.length) return {}
  const ranges = titles.map(title => `'${title.replaceAll("'", "''")}'!1:1`)
  const { sheets }: { sheets: Sheet[] } = await getSpreadsheet(id, token,
    'sheets(properties(title),data(startColumn,rowData(values(formattedValue))))', ranges)
  const headers = new Map<string, string[]>()
  for (const tab of sheets) {
    const row: string[] = []
    for (const grid of tab.data ?? [])
      grid.rowData?.[0]?.values?.forEach((cell, i) => { row[(grid.startColumn ?? 0) + i] = value(cell) })
    headers.set(tab.properties.title, row)
  }
  return matchColumns(tabs, headers)
}

// Older saved project mappings lack Kunde. Resolve only that column on open,
// keeping the same mapping for all reads while issuing an invoice.
export async function openWorkbook(id: string, token: string, input: Sources) {
  const sources = validateSources(input)
  const { projectSheet } = sources
  if (projectSheet && !sources.projectCustomerColumn) {
    const { projectCustomerColumn } = await detectColumns(id, token, { projectSheet })
    if (projectCustomerColumn && !sourceGroups.some(({ sheet, fields }) =>
      sources[sheet] === projectSheet && fields.some(([key]) => sources[key] === projectCustomerColumn)))
      sources.projectCustomerColumn = projectCustomerColumn
  }
  return readWorkbook(id, token, sources)
}

export async function readWorkbook(id: string, token: string, input = defaultSources): Promise<Workbook> {
  const sources = validateSources(input)
  const book: { properties: { title: string }, sheets: Sheet[] } = await getSpreadsheet(id, token,
    'properties(title),sheets(properties(title,sheetId),data(startColumn,rowData(values(formattedValue,userEnteredValue(formulaValue),effectiveValue(numberValue,boolValue),effectiveFormat(numberFormat(type)),note))))',
    sourceRanges(sources))
  const column = columnIndex(sources.invoiceColumn)
  const receiptColumn = sources.receiptColumn ? columnIndex(sources.receiptColumn) : null
  const projectPrice = columnIndex(sources.projectTotalColumn)
  const projectExclude = columnIndex(sources.projectExcludeColumn)
  const projectNotes = new Map<number, string>()
  // Google returns one grid per requested range. Reassemble only the mapped
  // columns by their absolute offsets, even when two groups share a tab.
  function sheet(title: string) {
    const tab = book.sheets.find(tab => tab.properties.title === title)
    if (!tab) throw new Error(`Blatt „${title}“ fehlt.`)
    const rows: Rows = []
    const invoiceCells = new Map<number, Cell>()
    for (const grid of tab.data ?? []) {
      const start = grid.startColumn ?? 0
      grid.rowData?.forEach((row, i) => {
        const cells = rows[i] ??= []
        row.values?.forEach((cell, j) => {
          cells[start + j] = value(cell)
          if (title === sources.projectSheet && i > 0) {
            const number = cell.effectiveValue?.numberValue
            if (start + j === projectPrice && number !== undefined) {
              const format = cell.effectiveFormat?.numberFormat?.type
              cells[start + j] = !format || format === 'NUMBER' || format === 'CURRENCY' ? number.toFixed(2) : ''
            }
            if (start + j === projectExclude) {
              if (cell.note) projectNotes.set(i, cell.note)
              const stored = number ?? cell.effectiveValue?.boolValue ?? cell.userEnteredValue?.formulaValue
              if (stored !== undefined) cells[start + j] = String(stored)
            }
          }
          if (title === sources.invoiceSheet && start + j === column && i > 0) invoiceCells.set(i, cell)
        })
      })
    }
    return { sheetId: tab.properties.sheetId, rows, invoiceCells }
  }
  const customers = sheet(sources.customerSheet)
  const invoices = sources.invoiceSheet === sources.customerSheet ? customers : sheet(sources.invoiceSheet)
  const projects = sources.projectSheet ? sheet(sources.projectSheet) : undefined
  const ledgerRows = invoices.rows.map((row, i) => {
    const cell = invoices.invoiceCells.get(i)
    if (!cell) return [row[column] ?? '']
    const note = cell.note ?? ''
    const prefix = receiptPrefixes.find(prefix => note.startsWith(prefix))
    const receipt = prefix ? note.slice(prefix.length) : receiptColumn === null ? '' : row[receiptColumn] ?? ''
    return [ledgerValue(cell, receipt), receipt]
  })
  return {
    title: book.properties.title, sources,
    customers: readCustomers(customers.rows, sources),
    projects: projects ? readProjects(projects.rows, sources, projects.sheetId) : [],
    projectNotes,
    sender: readSender(sheet(sources.settingsSheet).rows, sources),
    target: { sheetId: invoices.sheetId, column, receiptColumn },
    ...readLedger(ledgerRows, sources),
  }
}

type Completion = { date: string, projects: ProjectRef[] }
export type Reservation = { number: number, request: string, target: LedgerTarget, completion?: Completion }

export function projectTargets(book: Workbook, completion?: Completion) {
  const targets = []
  for (const ref of completion?.projects ?? []) {
    const cell = book.projects.find(project => matchesProject(project, ref))?.completion
    if (!cell?.rowIndex) return undefined
    targets.push({ sheetId: cell.sheetId, rowIndex: cell.rowIndex, columnIndex: cell.column })
  }
  return targets
}

function projectWrites(book: Workbook, { completion, request }: Reservation) {
  if (!completion) return []
  // Sheets dates are whole days since 1899-12-30. Parse the ISO date in UTC.
  const serial = (Date.parse(completion.date) - Date.UTC(1899, 11, 30)) / 86400000
  if (!Number.isInteger(serial)) return undefined
  return projectTargets(book, completion)?.map(start => ({
    updateCells: {
      start, fields: 'userEnteredValue,userEnteredFormat.numberFormat,note',
      rows: [{ values: [{
        userEnteredValue: { numberValue: serial },
        userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd.mm.yyyy' } },
        note: cellNote(request, book.projectNotes.get(start.rowIndex)),
      }] }],
    },
  }))
}

function lockId(number: number) {
  return 1000000000 + number
}

export function reservationBatch({ number, request, target }: Reservation) {
  const { sheetId, column, receiptColumn } = target
  const rowIndex = 1 // Zero-based. Leave the header in row 1.
  const range = { sheetId, dimension: 'ROWS', startIndex: rowIndex, endIndex: rowIndex + 1 }
  function writeCell(columnIndex: number, userEnteredValue: { numberValue: number } | { stringValue: string }) {
    return { updateCells: {
      start: { sheetId, rowIndex, columnIndex },
      fields: 'userEnteredValue,note',
      rows: [{ values: [{ userEnteredValue, note: cellNote(request) }] }],
    } }
  }
  // Insert first so deleting this row also deletes the lock. A short UUID
  // suffix distinguishes successive locks within Sheets' metadata quota.
  return { requests: [
    { insertDimension: { range, inheritFromBefore: false } },
    { createDeveloperMetadata: { developerMetadata: {
      metadataId: lockId(number), metadataKey: 'nr.' + column, metadataValue: request.slice(-12),
      location: { dimensionRange: range }, visibility: 'PROJECT',
    } } },
    writeCell(column, { numberValue: number }),
    ...(receiptColumn === null ? [] : [writeCell(receiptColumn, { stringValue: request })]),
  ] as const }
}

async function findLock(url: string, token: string, { number, target }: Reservation) {
  const metadataId = lockId(number)
  const response = await fetch(`${url}/developerMetadata/${metadataId}`, {
    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: AbortSignal.timeout(20000),
  })
  if (response.status === 404) return
  if (!response.ok) throw new ApiError(response.status)
  const marker = await response.json()
  const { metadataKey, metadataValue, visibility, location } = marker
  if (marker.metadataId !== metadataId || visibility !== 'PROJECT') return
  // Old versions tagged the spreadsheet itself, even after a row was deleted.
  if (metadataKey === 'nr' && !metadataValue && location?.spreadsheet === true)
    return { metadataId, metadataKey, visibility, metadataLocation: { spreadsheet: true }, locationMatchingStrategy: 'EXACT_LOCATION' }
  const row = location?.dimensionRange
  if (metadataKey === 'nr.' + target.column && typeof metadataValue === 'string' && metadataValue &&
      row?.dimension === 'ROWS' && row.sheetId === target.sheetId)
    return { metadataId, metadataKey, visibility, metadataValue }
}

async function writeBatch(url: string, token: string, requests: readonly object[]) {
  const response = await fetch(url + ':batchUpdate', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }), signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}))
    const detail = response.status === 400 || response.status === 409
      ? 'Google Sheets konnte die Rechnung nicht eintragen. ' + (error?.message || 'Bitte die Schreibrechte und den Blattschutz prüfen.')
      : undefined
    throw new ApiError(response.status, error?.details?.[0]?.reason, detail)
  }
}

// A changed workbook needs review in the editor. Never automatically issue a
// different number, or retry a write with an unknown outcome.
export async function reserve(id: string, token: string, reservation: Reservation, live: Workbook): Promise<Workbook | undefined> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`
  const { requests } = reservationBatch(reservation)
  const dates = projectWrites(live, reservation)
  if (!dates) return live
  try {
    // Write dates before inserting row 2 in case projects and invoices share a tab.
    await writeBatch(url, token, [...dates, ...requests])
  } catch (error) {
    if (!(error instanceof ApiError) || ![400, 409].includes(error.status)) throw error
    const lock = await findLock(url, token, reservation)
    if (!lock) throw error
    // Read *after* observing the lock to see any competing writer's row.
    const latest = await readWorkbook(id, token, live.sources)
    if (latest.receipts.get(reservation.number)?.has(reservation.request)) return
    if (latest.next !== reservation.number || JSON.stringify(latest.target) !== JSON.stringify(reservation.target) ||
        JSON.stringify(latest.sender) !== JSON.stringify(live.sender) ||
        JSON.stringify(latest.customers) !== JSON.stringify(live.customers)) return latest
    const retryDates = projectWrites(latest, reservation)
    if (!retryDates) return latest
    // Remove only the observed generation. If another tab already replaced
    // it, the unique ID still conflicts and Sheets rolls back the entire batch.
    await writeBatch(url, token, [
      { deleteDeveloperMetadata: { dataFilter: { developerMetadataLookup: lock } } },
      ...retryDates,
      ...requests,
    ])
  }
}
