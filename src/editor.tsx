import { CalendarDays, Check, ChevronDown, Link2, Plus, Search, Trash2, X } from 'lucide-preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { blankItem, euros, germanDate, hundredths, projectFields, totals, type Customer, type Draft, type Item, type Project } from './invoice.ts'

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

type LineProps = {
  item: Item, index: number, projects: Project[], update: (patch: Partial<Item>) => void
}

function SuggestionInput({ field, item, index, projects, update }: LineProps & { field: 'unit' | 'description' }) {
  const unit = field === 'unit'
  const value = item[field]
  const label = unit ? 'Einheit' : 'Leistung'
  const listLabel = unit ? 'Einheiten' : 'Projekte'
  const id = `${field}-options-${index}`
  const input = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState<string>()
  const [active, setActive] = useState(-1)
  const options = unit ? units : projects
  const matches = !query ? options : options.filter(option => typeof option === 'string'
    ? option.toLowerCase().startsWith(query)
    : `${option.name} ${option.number} ${option.customer ?? ''}`.toLowerCase().includes(query))
  const open = query !== undefined && matches.length > 0

  useEffect(() => {
    if (open && active >= 0) menu.current?.children[active]?.scrollIntoView({ block: 'nearest' })
    else if (open && menu.current) menu.current.scrollTop = 0
  }, [active, query, open])

  function show(text = '') {
    setActive(-1)
    setQuery(text.trim().toLowerCase())
  }
  function choose(option: string | Project) {
    if (typeof option !== 'string' && option.completion?.rowIndex === null) return
    update(typeof option === 'string' ? { unit: option } : projectFields(option))
    setQuery(undefined)
  }
  const props = {
    ref: (element: HTMLInputElement | HTMLTextAreaElement | null) => { input.current = element },
    value, placeholder: label, autoComplete: 'off',
    'aria-label': `${label}, Position ${index + 1}`,
    'aria-controls': open ? id : undefined,
    'aria-autocomplete': options.length ? 'list' as const : undefined,
    'aria-activedescendant': open && active >= 0 ? `${id}-${active}` : undefined,
    'aria-describedby': unit && open && !value ? `${id}-help` : undefined,
    onFocus() {
      show()
      input.current?.scrollIntoView({ block: 'nearest' })
    },
    onClick() { if (!open) show() },
    onBlur() { setQuery(undefined) },
    onInput(e: Event) {
      const text = (e.currentTarget as HTMLInputElement | HTMLTextAreaElement).value
      update(unit ? { unit: text } : { description: text, project: text.trim() ? item.project : undefined })
      show(text)
    },
    onKeyDown(e: KeyboardEvent) {
      if (e.isComposing || e.shiftKey || !options.length) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!open && !unit && value && !e.altKey) return
        e.preventDefault()
        if (!open) show()
        const count = open ? matches.length : options.length
        const down = e.key === 'ArrowDown'
        setActive(!open || active < 0 ? (down ? 0 : count - 1)
          : (active + (down ? 1 : -1) + count) % count)
      } else if (open && e.key === 'Enter' && matches[active]) {
        e.preventDefault()
        choose(matches[active])
      } else if (e.key === 'Escape' || e.key === 'Enter') setQuery(undefined)
    },
  }
  return <div class={unit ? 'unit' : 'service'}>
    {unit ? <input {...props} role="combobox" aria-expanded={open} class="control" maxLength={10}/>
      : <textarea {...props} aria-haspopup={projects.length ? 'listbox' : undefined} class="control description" rows={1} maxLength={1000}/>}
    {options.length > 0 && <button class="suggest-toggle" type="button" tabIndex={-1} aria-label={listLabel + ' anzeigen'}
      aria-expanded={open} aria-controls={open ? id : undefined} onMouseDown={e => e.preventDefault()} onClick={() => {
        if (open) setQuery(undefined)
        else { input.current?.focus(); show() }
      }}><ChevronDown size={14}/></button>}
    {open && <>
      {unit && !value && <div class="unit-help" role="tooltip" id={`${id}-help`}>
        Wähle eine Einheit für diese Position oder gib eine eigene ein.
      </div>}
      <div class="suggest-menu" role="listbox" aria-label={listLabel} id={id} ref={menu}>
        {matches.map((option, i) => <button key={i} type="button" role="option" tabIndex={-1}
          id={`${id}-${i}`} class={active === i ? 'highlight' : ''} aria-selected={active === i}
          disabled={typeof option !== 'string' && option.completion?.rowIndex === null}
          onMouseDown={e => e.preventDefault()} onClick={() => choose(option)}>
          {typeof option === 'string' ? option : <>
            <span class="project-name">{option.name}
              {(option.number || option.customer) && <small>{[option.number, option.customer].filter(Boolean).join(' - ')}</small>}
              {option.completion?.rowIndex === null && <small>Projekt nicht eindeutig</small>}
            </span>
            <span class="project-total">{option.total === null ? 'Preis offen' : euros(option.total)}</span>
          </>}
        </button>)}
      </div>
    </>}
  </div>
}

function Line({ remove, date, ...props }: LineProps & { date: string, remove?: () => void }) {
  const { item, index, update } = props
  const label = (name: string) => `${name}, Position ${index + 1}`
  return <div class="line">
    <SuggestionInput field="description" {...props}/>
    <span class="mobile-labels" aria-hidden="true">
      <span>Menge</span><span>Einheit</span><span>Preis (€)</span><span>USt.</span>
    </span>
    <input class="control quantity" aria-label={label('Menge')} inputMode="decimal" maxLength={11} value={item.quantity}
      onInput={e => update({ quantity: e.currentTarget.value })} />
    <SuggestionInput field="unit" {...props}/>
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
    {remove && <button class="delete" type="button" title={`Position ${index + 1} löschen`} onClick={remove}><Trash2 size={16} /></button>}
    {item.project && <div class="project-link">
      <Link2 size={15}/>
      <span>{[item.project.name, item.project.number, item.project.customer].filter(Boolean).join(' · ')}</span>
      <span>Abschlussdatum {germanDate(date) || 'TT.MM.JJJJ'}</span>
      <button type="button" aria-label={label('Projektverknüpfung lösen')} title="Projektverknüpfung lösen"
        onClick={() => update({ project: undefined })}><X size={14}/></button>
    </div>}
  </div>
}

export function Editor({ draft, customers, projects, change }: {
  draft: Draft, customers: Customer[], projects: Project[], change: (values: Partial<Draft>) => void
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
      {items.map((item, index) => <Line item={item} index={index} projects={projects} date={date}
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
