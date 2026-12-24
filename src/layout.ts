import { amount, germanDate, invoiceNumber, totals, type Invoice } from './invoice.ts'

export const width = 595.28
export const height = 841.89
export const logo = { x: 56.7, y: 14.18, width: 340.16, height: 85 }
type Text = { kind: 'text', x: number, y: number, size: number, bold: boolean, value: string }
type Rect = { kind: 'rect', x: number, y: number, width: number, height: number, gray: number }
export type Page = (Text | Rect)[]
export type Measure = (value: string, size: number, bold: boolean) => number

export function browserMeasure(): Measure {
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.fontKerning = 'none'
  return (value, size, bold) => {
    ctx.font = (bold ? '700' : '400') + ' 100px OpenSans'
    return ctx.measureText(value).width * size / 100
  }
}

function wrap(value: string, maxWidth: number, measure: Measure) {
  const lines: string[] = []
  for (const paragraph of value.trim().split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.split(/\s+/)) {
      if (line && measure(line + ' ' + word, 10, false) > maxWidth) {
        lines.push(line)
        line = ''
      }
      if (line) line += ' '
      for (const char of word) {
        if (measure(line + char, 10, false) > maxWidth) {
          lines.push(line)
          line = ''
        }
        line += char
      }
    }
    lines.push(line)
  }
  return lines
}

// A4 points measured from the top left. Both the SVG and PDF use this plan.
export function layout(invoice: Invoice, measure: Measure) {
  const { customer, sender, number, date, serviceDate } = invoice
  const bill = totals(invoice.items)
  const pages: Page[] = [[]]
  let page = pages[0]
  let error = ''
  const left = logo.x, right = width - left
  function rect(x: number, y: number, w: number, h: number, gray = 202) {
    page.push({ kind: 'rect', x, y, width: w, height: h, gray })
  }
  function text(value: string, x: number, y: number, size = 10, bold = false, max = 482, alignRight = false) {
    if (!value) return
    const w = measure(value, size, bold)
    const scale = Math.min(1, max / w)
    if (scale < 0.69) error ||= `Text zu lang für die Rechnung. Bitte „${value.slice(0, 25)}…“ kürzen.`
    page.push({ kind: 'text', value, x: alignRight ? x - w * scale : x, y, size: size * scale, bold })
  }
  function heading() {
    if (invoice.demo) text('MUSTER', right, 58, 9, true, 80, true)
    text('Rechnung', right, 144, 18, false, 150, true)
  }
  function table(y: number) {
    rect(left, y, right - left, 18, 226)
    for (const [label, x, max, end] of [
      ['Pos.', 59, 23, false], ['Beschreibung', 84, 206, false], ['Menge', 349, 50, true],
      ['Einheit', 355, 38, false], ['USt.', 430, 30, true],
      ['Einzelpreis', 488, 54, true], ['Gesamt', 536, 44, true],
    ] as const) text(label, x, y + 12.5, 9.5, true, max, end)
    return y + 37
  }
  function nextPage(withTable: boolean) {
    page = []
    pages.push(page)
    heading()
    text('Rechnungsnummer ' + invoiceNumber(number), left, 144, 10, true)
    return withTable ? table(162) : 180
  }

  heading()
  const address = ' | ' + sender.street + ' | ' + sender.zip + ' ' + sender.city
  const nameWidth = measure(sender.name, 8, true)
  const ratio = Math.min(1, (right - left) / (nameWidth + measure(address, 8, false)))
  text(sender.name, left, 164, 8, true, nameWidth * ratio)
  text(address, left + nameWidth * ratio, 164, 8, false, right - left - nameWidth * ratio)
  if (customer) {
    const recipient = [customer.name, customer.street, customer.zip + ' ' + customer.city]
      .flatMap(value => wrap(value, 260, measure))
    if (recipient.length > 7) error = 'Die Empfängeradresse ist zu lang.'
    recipient.slice(0, 7).forEach((value, i) => text(value, left, 188 + 13 * i))
  }
  text('Rechnungsnummer', left, 304, 10, true)
  text(invoiceNumber(number), left, 318)
  if (customer?.number) {
    text('Kundennummer', 198, 304, 10, true)
    text(customer.number, 198, 318, 10, false, 108)
  }
  text('Leistungszeitraum', 312, 304, 10, true)
  text(germanDate(serviceDate), 312, 318)
  text('Datum', right, 304, 10, true, 70, true)
  text(germanDate(date), right, 318, 10, false, 70, true)
  let y = table(335)
  for (const [index, item] of bill.lines.entries()) {
    const lines = wrap(item.description, 210, measure)
    // Keep normal rows intact. A very long description can use both pages.
    const keepLines = lines.length > 18 ? 3 : lines.length
    if (y + (keepLines - 1) * 13 + 22 > 745) y = nextPage(true)
    text((index + 1) + '.', 59, y, 10, true, 22)
    if (item.quantity !== null) text(amount(item.quantity), 349, y, 10, false, 49, true)
    text(item.unit, 355, y, 10, false, 42)
    text(item.vat + '%', 430, y, 10, false, 30, true)
    if (item.price !== null) text(amount(item.price), 488, y, 10, false, 53, true)
    text(amount(item.total), 536, y, 10, false, 44, true)
    for (const line of lines) {
      if (y + 22 > 745) {
        y = nextPage(true)
        text((index + 1) + '.', 59, y, 10, true, 22)
      }
      text(line, 84, y)
      y += 13
    }
    rect(left, y + 8, right - left, 0.6)
    y += 29
  }

  const days = sender.paymentDays === 1 ? 'innerhalb eines Tages' : `innerhalb der nächsten ${sender.paymentDays} Tage`
  const note = [
    ...wrap(`Bitte überweisen Sie den Betrag ${days} auf das unten genannte Konto.`, 472, measure),
    ...wrap(`Bitte geben Sie bei der Überweisung als Empfänger ${sender.accountHolder} an.`, 472, measure),
    '', 'Vielen Dank für Ihren Auftrag!',
  ]
  y += 21
  if (y + 73 + bill.taxes.length * 23 + note.length * 13 > 750) y = nextPage(false)
  function summary(label: string, cents: number, bold: boolean) {
    text(label, 440, y, 11.25, bold, 140, true)
    text('€ ' + amount(cents), 536, y, 11.25, bold, 90, true)
    y += 23
  }
  summary('Netto', bill.net, true)
  for (const { rate, tax } of bill.taxes) summary(`zzgl. ${rate}% USt.`, tax, false)
  y += 11
  summary('Gesamt', bill.gross, true)
  note.forEach((value, i) => text(value, 60, y + 26 + 13 * i))

  pages.forEach((p, index) => {
    page = p
    for (const mark of [297, 421, 594]) rect(0, mark, 14, 0.5)
    rect(0, 774, width, 0.6)
    const columns = [
      [sender.name, sender.street, sender.zip + ' ' + sender.city, 'USt-ID: ' + sender.taxId],
      ['Kontakt', sender.phone && 'Telefon: ' + sender.phone, 'E-Mail: ' + sender.email,
        sender.website && 'Website: ' + sender.website],
      ['Bankverbindung', 'Bank: ' + sender.bank, 'IBAN: ' + sender.iban, sender.bic && 'BIC: ' + sender.bic],
    ]
    columns.forEach((column, i) => column.filter(Boolean).forEach((value, j) =>
      text(value, left + 130 * i, 792 + j * 8, 6.4, !j, 126)))
    text(`Seite ${index + 1} von ${pages.length}`, right, 792, 6.4, false, 80, true)
  })
  return { pages, error }
}
