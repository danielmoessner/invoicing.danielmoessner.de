export type Customer = {
  name: string
  street: string
  zip: string
  city: string
  email: string
  number: string
}

export type Sender = {
  name: string
  street: string
  zip: string
  city: string
  email: string
  phone: string
  website: string
  taxId: string
  bank: string
  iban: string
  bic: string
  invoiceText: string
  logoUrl?: string
}

export type Item = {
  description: string
  project?: ProjectRef
  quantity: string
  unit: string
  price: string
  vat: number
}

// A draft retains the chosen identity, never a row number from an old read.
type ProjectIdentity = { name: string, number: string, customer?: string }
export type ProjectRef = ProjectIdentity & { sheetId: number, column: number }
export type Project = ProjectIdentity & {
  total: number | null
  completion?: { sheetId: number, column: number, rowIndex: number | null }
}

export function projectFields({ name, number, customer, total, completion }: Project): Pick<Item, 'description' | 'price' | 'project'> {
  return {
    description: number ? `${name} (${number})` : name,
    price: total === null ? '' : (total / 100).toFixed(2).replace('.', ','),
    project: completion && { name, number, customer, sheetId: completion.sheetId, column: completion.column },
  }
}

export function projectKey({ number, name, customer }: ProjectIdentity) {
  return JSON.stringify([number, name, customer])
}

export function matchesProject(project: Project, ref: ProjectRef) {
  return project.completion?.sheetId === ref.sheetId && project.completion.column === ref.column &&
    projectKey(project) === projectKey(ref)
}

export function projectCompletion({ items, date }: Draft) {
  const projects = new Map<string, ProjectRef>()
  for (const { project } of items) {
    if (project) projects.set(JSON.stringify([project.sheetId, project.column, projectKey(project)]), project)
  }
  return projects.size ? { date, projects: [...projects.values()] } : undefined
}

export type Draft = {
  customer?: Customer
  date: string
  serviceDate: string
  items: Item[]
}

export type Invoice = Draft & {
  sender: Sender
  number: number
  demo: boolean
}

export const invoiceNumber = (n: number) => String(n).padStart(5, '0')
export const germanDate = (iso: string) => iso.split('-').reverse().join('.')
const formatter = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const amount = (cents: number) => formatter.format(cents / 100)
export const euros = (cents: number) => amount(cents) + ' €'

export function blankItem(): Item {
  return { description: '', quantity: '1', unit: '', price: '', vat: 19 }
}

export function newDraft(now = new Date()): Draft {
  const date = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  return { date, serviceDate: date, items: [blankItem()] }
}

// Accept a decimal comma or point. Only integer hundredths enter the calculations.
export function hundredths(value: string) {
  const parts = /^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(value.trim())
  if (!parts) return null
  return Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'))
}

export function totals(items: Item[]) {
  const byRate = new Map<number, number>()
  let error = ''
  let net = 0
  const lines = items.map((item, index) => {
    const quantity = hundredths(item.quantity)
    const price = hundredths(item.price)
    const product = (quantity ?? 0) * (price ?? 0)
    if (!item.description.trim()) error ||= `Position ${index + 1} braucht eine Beschreibung.`
    if (!quantity || price === null) error ||= `Bitte Menge und Einzelpreis in Position ${index + 1} prüfen. Maximal zwei Nachkommastellen.`
    // Leave room for VAT and rounding within the safe integer range.
    if (!Number.isSafeInteger(product + 50)) error ||= 'Der Positionsbetrag ist zu hoch.'
    const total = Math.floor((product + 50) / 100)
    net += total
    byRate.set(item.vat, (byRate.get(item.vat) ?? 0) + total)
    return { ...item, quantity, price, total }
  })
  if (net > 99999999999) error ||= 'Der Gesamtbetrag ist zu hoch.'
  const taxes = Array.from(byRate, ([rate, base]) => ({
    rate, tax: Math.floor((base * rate + 50) / 100),
  }))
  const gross = net + taxes.reduce((sum, { tax }) => sum + tax, 0)
  return { lines, net, taxes, gross, error }
}

export function validate(invoice: Invoice) {
  const { customer, date, serviceDate, items } = invoice
  if (!customer) return 'Bitte einen Kunden auswählen.'
  if (!customer.name || !customer.street || !customer.zip || !customer.city)
    return 'Bitte die Kundenadresse in Google Sheets vervollständigen und neu laden.'
  if (!date || !serviceDate) return 'Bitte beide Datumsfelder ausfüllen.'
  if (!items.length) return 'Bitte mindestens eine Position hinzufügen.'
  return totals(items).error
}

export function filename(invoice: Invoice) {
  const name = invoice.customer!.name.replace(/[^\p{L}\p{N}-]+/gu, '_')
  return `${invoice.demo ? 'Muster_' : ''}Rechnung_${invoiceNumber(invoice.number)}_${name}_${invoice.date}.pdf`
}
