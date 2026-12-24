import { newDraft, type Customer, type Sender } from './invoice.ts'

export const customers: Customer[] = [
  { name: 'Sophie Weber', street: 'Lindenstraße 24', zip: '80331', city: 'München', email: 'sophie@weber.example', number: 'K-00012' },
  { name: 'Jonas Klein', street: 'Blumenweg 7', zip: '04109', city: 'Leipzig', email: 'jonas@klein.example', number: 'K-00013' },
  { name: 'Atelier Nord GmbH', street: 'Am Hafen 13', zip: '20457', city: 'Hamburg', email: 'hallo@atelier-nord.example', number: 'K-00014' },
]

export const sender: Sender = {
  name: 'Max Mustermann', street: 'Beispielstraße 12', zip: '80331', city: 'München',
  phone: '089 000000', email: 'kontakt@webdesign.example', website: 'www.webdesign.example',
  taxId: 'DE000000000', bank: 'Musterbank', iban: 'DE00 0000 0000 0000 0000 00',
  bic: 'MUSTERXX', accountHolder: 'Max Mustermann', paymentDays: 10,
}

export function example() {
  return {
    ...newDraft(), customer: customers[0],
    items: [
      { description: 'Webentwicklung', quantity: '8', unit: 'Std.', price: '85,00', vat: 19 },
      { description: 'Website-Wartung', quantity: '1', unit: 'Psch.', price: '120,00', vat: 19 },
    ],
  }
}
