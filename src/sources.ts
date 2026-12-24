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
    label: 'Absenderdaten', sheet: 'settingsSheet',
    fields: [['settingsKeyColumn', 'Feld'], ['settingsValueColumn', 'Wert']],
  },
] as const

type Group = typeof sourceGroups[number]
type Column = Group['fields'][number][0]
export type Sources = Record<Group['sheet'] | Column, string>

export const defaultSources: Sources = {
  customerSheet: 'Kunden', nameColumn: 'A', streetColumn: 'B', zipColumn: 'C',
  cityColumn: 'D', emailColumn: 'E', customerNumberColumn: 'F',
  invoiceSheet: 'Rechnungen', invoiceColumn: 'A', receiptColumn: '',
  settingsSheet: 'Einstellungen', settingsKeyColumn: 'A', settingsValueColumn: 'B',
}

export function optionalColumn(key: Column) {
  return key === 'customerNumberColumn' || key === 'receiptColumn'
}

export function columnIndex(letter: string) {
  return [...letter].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
}

export function validateSources(input: Sources): Sources {
  const sources = { ...defaultSources }
  const assigned = new Map<string, string>()
  for (const { label, sheet, fields } of sourceGroups) {
    const title = input[sheet].trim()
    if (!title) throw new Error(`Bitte das Tabellenblatt für „${label}“ eintragen.`)
    sources[sheet] = title
    for (const [key, name] of fields) {
      const letter = input[key].trim().toUpperCase()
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
  if (sources.settingsSheet === sources.customerSheet || sources.settingsSheet === sources.invoiceSheet)
    throw new Error('Die Absenderdaten benötigen ein eigenes Tabellenblatt.')
  return sources
}

// Combine adjacent columns without reading unrelated columns between them.
export function sourceRanges(sources: Sources) {
  const tabs = new Map<string, string[]>()
  for (const { sheet, fields } of sourceGroups) {
    const title = sources[sheet]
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
