import { CalendarDays, Check, ChevronDown, Plus, Search, Trash2 } from 'lucide-preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { blankItem, euros, germanDate, hundredths, totals, type Customer, type Draft, type Item } from './invoice.ts'

function Avatar({ name }: { name: string }) {
  return <span class="avatar">{name.split(/\s+/).slice(0, 2).map(s => s[0]).join('').toUpperCase()}</span>
}

function Customers({ current, customers, select }: {
  current?: Customer, customers: Customer[], select: (customer: Customer) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const matches = customers.filter(c => Object.values(c).join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  useEffect(() => {
    function close(e: Event) { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])
  useEffect(() => {
    if (open) {
      root.current?.querySelector('input')?.focus()
      setQuery('')
      setActive(0)
    }
  }, [open])
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active, query])
  function choose(customer?: Customer) {
    if (customer) select(customer)
    setOpen(false)
    trigger.current?.focus()
  }
  return <div class="customer" ref={root} onFocusOut={e => {
    if (e.relatedTarget && !root.current?.contains(e.relatedTarget as Node)) setOpen(false)
  }}>
    <label for="customer">Kunde</label>
    <button class="customer-button control" id="customer" ref={trigger}
      aria-expanded={open} aria-haspopup="listbox" onClick={() => setOpen(!open)}>
      {current ? <>
        <Avatar name={current.name} />
        <span class="identity"><b>{current.name}</b><small>{current.email || current.city}</small></span>
      </> : <span class="placeholder">Kunden auswählen</span>}
      <ChevronDown size={18} />
    </button>
    {open && <div class="choices" onKeyDown={e => {
      if (e.key === 'Escape') choose()
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setActive(Math.max(0, Math.min(matches.length - 1, active + (e.key === 'ArrowUp' ? -1 : 1))))
      }
      if (e.key === 'Enter' && matches[active]) {
        e.preventDefault()
        choose(matches[active])
      }
    }}>
      <div class="filter"><Search size={17} />
        <input aria-label="Kunden suchen" value={query} placeholder="Name, E-Mail oder Ort suchen …"
          role="combobox" aria-controls="customers" aria-expanded="true" aria-activedescendant={`c${active}`}
          onInput={e => { setQuery(e.currentTarget.value); setActive(0) }} />
      </div>
      <div class="results" role="listbox" id="customers" ref={list}>
        {matches.map((customer, i) => <button class={i === active ? 'highlight' : ''} id={`c${i}`}
          tabIndex={-1} role="option" aria-selected={current === customer}
          onClick={() => choose(customer)}>
          <Avatar name={customer.name} />
          <span class="identity"><b>{customer.name}</b><small>{[customer.number, customer.email, customer.street, customer.city].filter(Boolean).join(' · ')}</small></span>
          {current === customer && <Check size={17} />}
        </button>)}
        {!matches.length && <p>{customers.length ? 'Keine Treffer' : 'Keine Kunden in der Tabelle'}</p>}
      </div>
    </div>}
  </div>
}

function DateInput({ label, date, change }: { label: string, date: string, change: (date: string) => void }) {
  return <label>{label}
    <span class="control calendar">
      <CalendarDays size={17} />{germanDate(date) || 'TT.MM.JJJJ'}
      <input type="date" aria-label={label} value={date} required max="9999-12-31"
        onInput={e => change(e.currentTarget.value)} />
    </span>
  </label>
}

const units = ['Stunde', 'Stunden']

function UnitInput({ value, index, change }: { value: string, index: number, change: (unit: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const id = `units-${index}`

  function show() {
    setActive(-1)
    setOpen(true)
  }
  function choose(unit: string) {
    change(unit)
    setOpen(false)
  }
  return <div class="unit">
    <input ref={input} class="control" role="combobox" aria-label={`Einheit, Position ${index + 1}`}
      aria-controls={open ? id : undefined} aria-expanded={open} aria-autocomplete="list"
      aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
      aria-describedby={open && !value ? `${id}-help` : undefined}
      value={value} placeholder="Einheit" maxLength={10} autoComplete="off"
      onFocus={e => { show(); e.currentTarget.scrollIntoView({ block: 'nearest' }) }}
      onClick={show} onBlur={() => setOpen(false)}
      onInput={e => {
        const text = e.currentTarget.value
        change(text)
        setActive(-1)
        setOpen(units.some(unit => unit.toLowerCase().startsWith(text.toLowerCase())))
      }}
      onKeyDown={e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const down = e.key === 'ArrowDown'
          setActive(!open || active < 0 ? (down ? 0 : units.length - 1)
            : (active + (down ? 1 : -1) + units.length) % units.length)
          setOpen(true)
        } else if (open && e.key === 'Enter' && active >= 0) {
          e.preventDefault()
          choose(units[active])
        } else if (e.key === 'Escape' || e.key === 'Enter') setOpen(false)
      }}/>
    <button class="unit-toggle" type="button" tabIndex={-1} aria-label="Einheiten anzeigen"
      aria-expanded={open} onMouseDown={e => e.preventDefault()} onClick={() => {
        if (open) setOpen(false)
        else { input.current?.focus(); show() }
      }}><ChevronDown size={14}/></button>
    {open && <>
      {!value && <div class="unit-help" role="tooltip" id={`${id}-help`}>
        Wähle eine Einheit für diese Position oder gib eine eigene ein.
      </div>}
      <div class="unit-menu" role="listbox" aria-label="Einheiten" id={id}>
        {units.map((unit, i) => <button key={unit} type="button" role="option" tabIndex={-1}
          id={`${id}-${i}`} class={active === i ? 'highlight' : ''} aria-selected={value === unit}
          onMouseDown={e => e.preventDefault()} onClick={() => choose(unit)}>{unit}</button>)}
      </div>
    </>}
  </div>
}

function Line({ item, index, update, remove }: {
  item: Item, index: number, update: (patch: Partial<Item>) => void, remove?: () => void
}) {
  const label = (name: string) => `${name}, Position ${index + 1}`
  return <div class="line">
    <textarea class="control description" aria-label={label('Beschreibung')} value={item.description}
      rows={1} placeholder="Leistung" maxLength={1000} onInput={e => update({ description: e.currentTarget.value })} />
    <span class="mobile-labels" aria-hidden="true">
      <span>Menge</span><span>Einheit</span><span>Preis (€)</span><span>USt.</span>
    </span>
    <input class="control quantity" aria-label={label('Menge')} inputMode="decimal" maxLength={11} value={item.quantity}
      onInput={e => update({ quantity: e.currentTarget.value })} />
    <UnitInput index={index} value={item.unit} change={unit => update({ unit })}/>
    <input class="control price" aria-label={label('Einzelpreis')} value={item.price} placeholder="0,00"
      inputMode="decimal" maxLength={11} onInput={e => update({ price: e.currentTarget.value })}
      onBlur={() => {
        const cents = hundredths(item.price)
        if (cents !== null) update({ price: (cents / 100).toFixed(2).replace('.', ',') })
      }} />
    <span class="vat"><select class="control" aria-label={label('Umsatzsteuer')} value={item.vat}
      onChange={e => update({ vat: Number(e.currentTarget.value) })}>
      {[19, 7, 0].map(rate => <option value={rate}>{rate}%</option>)}
    </select><ChevronDown size={14} /></span>
    <button class="delete" disabled={!remove} title={`Position ${index + 1} löschen`} onClick={remove}><Trash2 size={16} /></button>
  </div>
}

export function Editor({ draft, customers, change }: {
  draft: Draft, customers: Customer[], change: (values: Partial<Draft>) => void
}) {
  const { items, customer, date, serviceDate } = draft
  const bill = totals(items)
  return <>
    <Customers current={customer} customers={customers} select={customer => change({ customer })} />
    <div class="dates">
      <DateInput label="Rechnungsdatum" date={date} change={value =>
        change({ date: value, serviceDate: date === serviceDate ? value : serviceDate })} />
      <DateInput label="Leistungsdatum" date={serviceDate} change={value => change({ serviceDate: value })} />
    </div>
    <section class="positions">
      <h2>Positionen</h2>
      <div class="line labels" aria-hidden="true">
        <span>Beschreibung</span><span>Menge</span><span>Einheit</span><span>Preis (€)</span><span>USt.</span>
      </div>
      {items.map((item, index) => <Line item={item} index={index}
        update={patch => change({ items: items.map((old, i) => i === index ? { ...old, ...patch } : old) })}
        remove={items.length > 1 ? () => change({ items: items.filter((_, i) => i !== index) }) : undefined}
      />)}
      <button class="add" onClick={() => {
        change({ items: [...items, blankItem()] })
        requestAnimationFrame(() => Array.from(document.querySelectorAll<HTMLTextAreaElement>('.description')).at(-1)?.focus())
      }}><Plus size={17} />Position hinzufügen</button>
    </section>
    <dl class="totals">
      <div><dt>Netto</dt><dd>{euros(bill.net)}</dd></div>
      {bill.taxes.map(({ rate, tax }) => <div><dt>Umsatzsteuer ({rate}%)</dt><dd>{euros(tax)}</dd></div>)}
      <div class="gross"><dt>Gesamt</dt><dd>{euros(bill.gross)}</dd></div>
    </dl>
  </>
}
