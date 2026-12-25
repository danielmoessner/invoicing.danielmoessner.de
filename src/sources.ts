export const sourceGroups = [
  {
    label: 'Kunden', sheet: 'customerSheet',
    fields: [
      ['nameColumn', 'Name'], ['streetColumn', 'Straße'], ['zipColumn', 'PLZ'],
      ['cityColumn', 'Ort'], ['emailColumn', 'E-Mail'], ['customerNumberColumn', 'Kundennummer'],
    ],
  },
  {
    label: 'Rechnungen', sheet: 'invoiceSheet',
    fields: [['invoiceColumn', 'Rechnungsnummer'], ['receiptColumn', 'Vorgangs-ID']],
  },
  {
    label: 'Projekte', sheet: 'projectSheet',
    fields: [
      ['projectNameColumn', 'Projektname'], ['projectNumberColumn', 'Projektnummer'],
      ['projectTotalColumn', 'Gesamtbetrag'], ['projectExcludeColumn', 'Ausblenden, wenn befüllt'],
      ['projectCustomerColumn', 'Kunde'],
    ],
  },
  {
    label: 'Absenderdaten', sheet: 'settingsSheet',
    fields: [['settingsKeyColumn', 'Feld'], ['settingsValueColumn', 'Wert']],
  },
] as const

type Group = typeof sourceGroups[number]
type Tab = Group['sheet']
type Column = Group['fields'][number][0]
export type Sources = Record<Tab | Column, string>

export const defaultSources: Sources = {
  customerSheet: 'Kunden', nameColumn: 'A', streetColumn: 'B', zipColumn: 'C',
  cityColumn: 'D', emailColumn: 'E', customerNumberColumn: 'F',
  invoiceSheet: 'Rechnungen', invoiceColumn: 'A', receiptColumn: '',
  projectSheet: '', projectNameColumn: '', projectNumberColumn: '', projectTotalColumn: '', projectExcludeColumn: '', projectCustomerColumn: '',
  settingsSheet: 'Einstellungen', settingsKeyColumn: 'A', settingsValueColumn: 'B',
}

// Keep aliases scoped to the field. In particular, '#' and 'R#' are distinct.
const aliases: Record<keyof Sources, string[]> = {
  customerSheet: ['Kunden', 'Kontakte', 'Kundenliste', 'Customers', 'Contacts'],
  invoiceSheet: ['Rechnungen', 'Cashflow', 'Rechnungsnummern', 'Invoices', 'Ledger'],
  projectSheet: ['Projekte', 'Projektliste', 'Projects'],
  settingsSheet: ['Einstellungen', 'Absenderdaten', 'Konfiguration', 'Settings'],
  nameColumn: ['Name', 'Kundenname', 'Kontaktname', 'Firma', 'Customer name', 'Company name'],
  streetColumn: ['Straße', 'Str.', 'Straße und Hausnummer', 'Straße Hausnr.', 'Anschrift', 'Adresse', 'Street', 'Address'],
  zipColumn: ['PLZ', 'Postleitzahl', 'ZIP', 'Zip code', 'Postal code'],
  cityColumn: ['Ort', 'Stadt', 'Wohnort', 'City', 'Town'],
  emailColumn: ['E-Mail', 'E-Mail-Adresse', 'Mail', 'Mailadresse', 'Email address'],
  customerNumberColumn: ['#', 'Kundennummer', 'Kunden-Nr.', 'Kunden-ID', 'Kunden#', 'Kd-Nr.', 'K#', 'Kontakt-ID', 'Customer number', 'Customer ID'],
  invoiceColumn: ['R#', 'R-Nr.', 'Re-Nr.', 'Rechnungsnummer', 'Rechnungs-Nr.', 'Rechnung Nr.', 'Rechnung #', 'Invoice number', 'Invoice no.', 'Invoice #'],
  receiptColumn: ['Vorgangs-ID', 'Invoicing-ID', 'Request ID'],
  projectNameColumn: ['Projektname', 'Projekt', 'Name', 'Projekttitel', 'Bezeichnung', 'Project name', 'Project'],
  projectNumberColumn: ['P#', '#', 'P-Nr.', 'Projekt-Nr.', 'Projektnummer', 'Projekt-ID', 'Projekt #', 'Project number', 'Project ID', 'Project #'],
  projectCustomerColumn: ['Kunde', 'Kundenname', 'Auftraggeber', 'Customer', 'Customer name', 'Client', 'Client name'],
  projectTotalColumn: ['Total', 'Gesamt', 'Gesamtbetrag', 'Unbezahlt', 'Summe', 'Betrag', 'Gesamtpreis', 'Gesamtsumme', 'Projektwert', 'Auftragswert', 'Gesamt netto', 'Project total'],
  projectExcludeColumn: ['Abschlussdatum', 'Abgeschlossen am', 'Abschluss', 'Enddatum', 'Fertiggestellt am', 'Completion date', 'Completed at', 'End date', 'Closed at'],
  settingsKeyColumn: ['Feld', 'Schlüssel', 'Einstellung', 'Key', 'Field'],
  settingsValueColumn: ['Wert', 'Value'],
}

function normalized(text: string) {
  return text.toLowerCase().replaceAll('ß', 'ss').replace(/[\s._\-/]/g, '')
}

// Other filter columns (e.g. "Archiv") are read-only.
export function isCompletionDate(header: string) {
  return normalized(header) === 'abschlussdatum'
}

function uniqueMatch(values: string[], names: string[]) {
  const accepted = new Set(names.map(normalized))
  const matches = values.flatMap((value, i) => accepted.has(normalized(value)) ? [i] : [])
  return matches.length === 1 ? matches[0] : undefined
}

export function matchTabs(titles: string[], current: Sources, edits: Partial<Sources>) {
  const tabs: Partial<Record<Tab, string>> = {}
  for (const { sheet } of sourceGroups) {
    // Explicit tab names also allow custom names and shared customer/invoice tabs.
    if (edits[sheet] === '') continue
    const named = current[sheet].trim()
    const exact = titles.find(title => title === named)
    if (exact) tabs[sheet] = exact
    else {
      const index = uniqueMatch(titles, edits[sheet] ? [named] : [named, ...aliases[sheet]])
      if (index !== undefined) tabs[sheet] = titles[index]
    }
  }
  return tabs
}

function columnLetter(index: number) {
  let letter = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    letter = String.fromCharCode(65 + (n - 1) % 26) + letter
  return letter
}

export function matchColumns(tabs: Partial<Record<Tab, string>>, headers: Map<string, string[]>) {
  const found: Partial<Sources> = { ...tabs }
  for (const { sheet, fields } of sourceGroups) {
    const title = tabs[sheet]
    const row = title && headers.get(title)
    if (!row) continue
    for (const [key] of fields) {
      const index = uniqueMatch(row, aliases[key])
      if (index !== undefined) found[key] = columnLetter(index)
    }
  }
  return found
}

export function suggestSources(current: Sources, found: Partial<Sources>, edits: Partial<Sources>, fresh: boolean): Sources {
  const next = { ...current, ...found }
  for (const { sheet, fields } of sourceGroups) {
    // Settings can start immediately with key/value pairs, without headings.
    if (sheet === 'settingsSheet' || !found[sheet]) continue
    for (const [key] of fields) {
      // Avoid guessing a destination or mistaking column F for a customer ID.
      if (!found[key] && (fresh || found[sheet] !== current[sheet])) next[key] = ''
    }
  }
  return { ...next, ...edits }
}

export function optionalColumn(key: keyof Sources) {
  return key === 'customerNumberColumn' || key === 'receiptColumn' || key === 'projectCustomerColumn'
}

export function columnIndex(letter: string) {
  return [...letter].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
}

export function validateSources(input: Sources): Sources {
  const sources = { ...defaultSources }
  const assigned = new Map<string, string>()
  for (const { label, sheet, fields } of sourceGroups) {
    // Older saved mappings have no project fields. An empty tab disables suggestions.
    if (sheet === 'projectSheet' && !input.projectSheet?.trim()) continue
    const title = input[sheet].trim()
    if (!title) throw new Error(`Bitte das Tabellenblatt für „${label}“ eintragen.`)
    sources[sheet] = title
    for (const [key, name] of fields) {
      const letter = input[key]?.trim().toUpperCase() ?? ''
      sources[key] = letter
      if (!letter && optionalColumn(key)) continue
      if (!/^[A-Z]{1,3}$/.test(letter))
        throw new Error(`Bitte für „${name}“ einen Spaltenbuchstaben wie A, F oder AA eintragen.`)
      const address = `${title.toLowerCase()}!${letter}`
      const previous = assigned.get(address)
      if (previous)
        throw new Error(`„${previous}“ und „${name}“ verwenden beide Spalte ${letter} in „${title}“. Bitte verschiedene Spalten wählen.`)
      assigned.set(address, name)
    }
  }
  if ([sources.customerSheet, sources.invoiceSheet, sources.projectSheet].includes(sources.settingsSheet))
    throw new Error('Die Absenderdaten benötigen ein eigenes Tabellenblatt.')
  return sources
}

// Combine adjacent columns without reading unrelated columns between them.
export function sourceRanges(sources: Sources) {
  const tabs = new Map<string, string[]>()
  for (const { sheet, fields } of sourceGroups) {
    const title = sources[sheet]
    if (!title) continue
    const columns = tabs.get(title) ?? []
    for (const [key] of fields) if (sources[key]) columns.push(sources[key])
    tabs.set(title, columns)
  }
  const ranges = []
  for (const [title, columns] of tabs) {
    columns.sort((a, b) => columnIndex(a) - columnIndex(b))
    for (let i = 0; i < columns.length; i++) {
      const start = columns[i]
      while (i + 1 < columns.length && columnIndex(columns[i + 1]) === columnIndex(columns[i]) + 1) i++
      ranges.push(`'${title.replaceAll("'", "''")}'!${start}:${columns[i]}`)
    }
  }
  return ranges
}
