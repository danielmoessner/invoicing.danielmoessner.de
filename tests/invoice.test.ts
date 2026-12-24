import { test } from 'node:test'
import assert from 'node:assert/strict'
import { example, sender } from '../src/demo.ts'
import { amount, blankItem, filename, hundredths, totals, validate } from '../src/invoice.ts'
import { layout } from '../src/layout.ts'

const invoice = { ...example(), number: 389, sender, demo: false, date: '2026-11-28' }

test('German PDF filename, cents and summary match the reference amounts', () => {
  const result = totals([{ ...blankItem(), description: 'Beratung', price: '500,00' }])
  assert.equal(result.net, 50000)
  assert.deepEqual(result.taxes, [{ rate: 19, tax: 9500 }])
  assert.equal(result.gross, 59500)
  assert.equal(amount(123456), '1.234,56')
  assert.equal(filename(invoice), 'Rechnung_00389_Sophie_Weber_2026-11-28.pdf')
})

test('hundredths are exact, reject ambiguous separators and extra precision', () => {
  assert.equal(hundredths('2,5'), 250)
  assert.equal(hundredths('0.29'), 29)
  for (const bad of ['', '.1', '1e3', '-1', '1,000', '1.200,50', 'NaN']) assert.equal(hundredths(bad), null)
})

test('round a half cent up per line, then calculate VAT on each rate group', () => {
  const items = [19, 19, 7, 0].map(vat => ({
    ...blankItem(), vat, description: 'Test', price: '0,05', quantity: '0.5',
  }))
  const result = totals(items)
  assert.equal(result.net, 12)
  assert.deepEqual(result.taxes, [{ rate: 19, tax: 1 }, { rate: 7, tax: 0 }, { rate: 0, tax: 0 }])
  assert.equal(result.gross, 13)
})

test('invalid inputs never consume a number', () => {
  assert.equal(validate(invoice), '')
  for (const patch of [
    { customer: undefined }, { customer: { ...invoice.customer, zip: '' } },
    { date: '' }, { serviceDate: '' }, { items: [] }, { items: [blankItem()] },
    { items: [{ ...invoice.items[0], quantity: '0' }] },
    { items: [{ ...invoice.items[0], quantity: '99999999', price: '99999999' }] },
  ]) assert.ok(validate({ ...invoice, ...patch }))
})

test('suggested and typed units appear unchanged in the preview and PDF layout', () => {
  const units = ['Stunde', 'Stunden', 'Pauschale']
  const items = units.map(unit => ({ ...invoice.items[0], unit }))
  const { pages, error } = layout({ ...invoice, items }, (s, size) => s.length * size / 2)
  assert.equal(error, '')
  const labels = pages.flat().flatMap(op => op.kind === 'text' && units.includes(op.value) ? [op.value] : [])
  assert.deepEqual(labels, units)
})

test('page breaks repeat the heading and footer and never print totals twice', () => {
  const items = Array.from({ length: 28 }, (_, i) => ({
    ...invoice.items[0], description: 'Zeile ' + (i + 1) + '\n' + 'mehrzeilige Beschreibung '.repeat(3),
  }))
  const { pages, error } = layout({ ...invoice, items }, (s, size) => s.length * size / 2)
  assert.equal(error, '')
  assert.ok(pages.length > 2)
  const values = pages.map((page, i) => {
    const texts = page.filter(op => op.kind === 'text')
    assert.ok(texts.some(op => op.value === `Seite ${i + 1} von ${pages.length}`))
    assert.ok(texts.every(op => op.y < 774 || op.y >= 792))
    assert.ok(texts.some(op => op.value === 'Rechnung'))
    return texts.map(op => op.value)
  }).flat()
  assert.equal(values.filter(s => s === 'Netto').length, 1)
  assert.equal(values.filter(s => s.startsWith('Zeile ')).length, 28)
  assert.ok(!values.includes('MUSTER'))
})
