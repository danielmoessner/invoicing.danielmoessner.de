import { render, type ComponentChildren } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { AlertCircle, Check, Download, Eye, FilePlus2, LoaderCircle, LogOut, PencilLine, RefreshCw, ScanSearch, Sheet, SlidersHorizontal, X } from 'lucide-preact'
import { Editor } from './editor.tsx'
import { Preview } from './preview.tsx'
import { loadLogo } from './logo.ts'
import { clearRedirect, finishRedirect, startRedirect, takeRedirect } from './oauth.ts'
import { browserMeasure, layout } from './layout.ts'
import { filename, invoiceNumber, matchesProject, newDraft, projectCompletion, validate, type Draft, type Invoice } from './invoice.ts'
import {
  configuredSources, connectSheet, forgetSession, forgetSources, loadSources, prepareGoogle,
  restoreConnection, savedSession, saveSession, saveSources, spreadsheetId, withSheet, type Access, type Connection, type Session,
} from './google.ts'
import { ApiError, detectSources, openWorkbook, projectTargets, readWorkbook, reserve, type Reservation, type Workbook } from './sheets.ts'
import { defaultSources, optionalColumn, sourceGroups, suggestSources, validateSources, type Sources } from './sources.ts'
import '@fontsource-variable/inter'
import './style.css'

type LoadedConnection = Connection & { logo?: string }
type FileResult = { name: string, pdf: Blob, reservation: Reservation }

function download({ name, pdf }: Pick<FileResult, 'name' | 'pdf'>) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(pdf)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

function GoogleMark() {
  return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path fill="#4285F4" d="M22.6 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.94a5.08 5.08 0 0 1-2.2 3.34v2.76h3.56c2.09-1.92 3.3-4.74 3.3-8.11Z" />
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.3-2.64l-3.56-2.76c-.98.66-2.23 1.05-3.74 1.05-2.87 0-5.3-1.94-6.17-4.55H2.15v2.84A11 11 0 0 0 12 23Z" />
    <path fill="#FBBC05" d="M5.83 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.15a11 11 0 0 0 0 9.88Z" />
    <path fill="#EA4335" d="M12 5.35c1.62 0 3.07.56 4.21 1.65l3.15-3.15A10.58 10.58 0 0 0 12 1a11 11 0 0 0-9.85 6.06L5.83 9.9C6.7 7.29 9.13 5.35 12 5.35Z" />
  </svg>
}

function Dialog({ children, close }: { children: ComponentChildren, close?: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} aria-labelledby="modal-heading" onCancel={e => {
    e.preventDefault()
    close?.()
  }}>
    {close && <button class="close" title="Schließen" onClick={close}><X size={18}/></button>}
    {children}
  </dialog>
}

function SourceFields({ sources, found, change }: {
  sources: Sources, found?: Partial<Sources>, change: (key: keyof Sources, value: string) => void
}) {
  function field(key: keyof Sources, label: string, required = true, column = false) {
    const detected = found?.[key] === sources[key]
    return <input class={detected ? 'control detected' : 'control'} required={required}
      aria-label={label} title={detected ? 'Automatisch erkannt' : undefined} autoComplete="off" spellcheck={false}
      placeholder={key === 'projectCustomerColumn' ? 'Auto' : column ? '–' : key === 'projectSheet' ? 'z. B. Projekte' : 'Blattname'} value={sources[key]}
      onInput={e => change(key, column ? e.currentTarget.value.toUpperCase() : e.currentTarget.value)}/>
  }
  return <div class="sources">
    <div class="source-heading"><span>Datenbereich</span><span>Tabellenblatt</span></div>
    {sourceGroups.map(({ label, sheet, fields }) => <fieldset key={sheet} aria-label={label}>
      <label class="sheet-row">
        <span>{label}{sheet === 'projectSheet' && <small> optional</small>}</span>
        {field(sheet, label + ' – Tabellenblatt', sheet !== 'projectSheet')}
      </label>
      {sheet === 'projectSheet' && <p class="project-help">{sources.projectSheet.trim()
        ? 'Nur Projekte mit leerer Filterspalte erscheinen unter Leistung. Heißt die Spalte „Abschlussdatum“, trägt Invoicing dort beim Download das Rechnungsdatum ein.'
        : 'Trage ein Blatt ein, um offene Projekte unter Leistung vorzuschlagen.'}</p>}
      {(sheet !== 'projectSheet' || sources.projectSheet.trim()) && <div class="columns">
        {fields.map(([key, name]) => <label key={key}>
          <span>{name}{optionalColumn(key) && <small> optional</small>}</span>
          {field(key, label + ' – ' + name, !optionalColumn(key), true)}
        </label>)}
      </div>}
    </fieldset>)}
  </div>
}

function App() {
  const [config, setConfig] = useState<Awaited<ReturnType<typeof prepareGoogle>>>()
  const [access, setAccess] = useState<Access>()
  const [connection, setConnection] = useState<LoadedConnection>()
  const redirect = useRef<URLSearchParams | undefined>(undefined)
  const [restoring, setRestoring] = useState(() => !!location.search || !!savedSession())
  const [draft, setDraft] = useState<Draft>(newDraft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<'connect' | 'disconnect' | null>(null)
  const [link, setLink] = useState('')
  const [sources, setSources] = useState(defaultSources)
  const [stored, setStored] = useState<Sources>()
  const [scan, setScan] = useState<{ session: Session, found: Partial<Sources> }>()
  const edits = useRef<Partial<Sources>>({})
  const [loginError, setLoginError] = useState('')
  const [connectError, setConnectError] = useState('')
  const [pending, setPending] = useState<FileResult>()
  const [issued, setIssued] = useState<FileResult>()
  const [mobilePreview, setMobilePreview] = useState(false)
  const [fontsReady, setFontsReady] = useState(false)
  const errorBox = useRef<HTMLDivElement>(null)
  const measure = useMemo(browserMeasure, [])
  const book = connection?.book
  const saved = stored === sources
  const scanFirst = !book && !stored && !scan
  const invoice: Invoice | undefined = book && { ...draft, number: book.next, sender: book.sender, demo: false }
  const plan = useMemo(() => invoice && layout(invoice, measure), [draft, book, fontsReady])

  useEffect(() => {
    redirect.current = takeRedirect()
    Promise.all([document.fonts.load('400 10px OpenSans'), document.fonts.load('700 10px OpenSans')])
      .then(() => setFontsReady(true)).catch(() => setError('Schrift konnte nicht geladen werden. Bitte neu laden.'))
    prepareGoogle().then(setConfig).catch(e => setLoginError(e.message))
  }, [])
  useEffect(() => {
    if (!config || !restoring) return
    const params = redirect.current
    redirect.current = undefined
    run(async () => {
      if (!params) {
        const selected = await restoreConnection(config)
        if (selected) await openSheet(selected)
        return
      }
      const { access, resume } = await finishRedirect(config, params)
      if (!resume) return signedIn(access)

      // Reopen only the workbook that owned this draft. Never replay a
      // download or a Sheets write as a side effect of returning from Google.
      const session = { ...access, id: resume.id }
      const book = await openWorkbook(session.id, session.token, resume.sources)
      await openSheet({ session, book })
      const customer = book.customers.find(c => JSON.stringify(c) === JSON.stringify(resume.draft.customer))
      setDraft({ ...resume.draft, customer })
      if (resume.pending) {
        const file = { ...resume.pending, pdf: new Blob([new Uint8Array(resume.pending.pdf)], { type: 'application/pdf' }) }
        if (book.receipts.get(file.reservation.number)?.has(file.reservation.request)) setIssued(file)
        else if (!customer || book.next !== file.reservation.number ||
            JSON.stringify(book.target) !== JSON.stringify(file.reservation.target) ||
            JSON.stringify(book.sender) !== JSON.stringify(resume.pending.sender))
          setError('Daten in Google Sheets haben sich geändert. Bitte Rechnung und Nummer vor dem Download prüfen.')
        else setPending(file)
      }
      clearRedirect()
    }).finally(() => setRestoring(false))
  }, [config])
  useEffect(() => {
    if (error) errorBox.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  useEffect(() => {
    document.title = book ? 'Invoicing – Neue Rechnung' : 'Invoicing – Anmelden'
  }, [book])

  function handleError(e: unknown) {
    if (e instanceof ApiError && e.status === 401 && connection) {
      forgetSession()
      setConnection({ ...connection, session: { ...connection.session, expires: 0 } })
    }
    return e instanceof Error && !(e instanceof TypeError || e instanceof DOMException)
      ? e.message : 'Verbindung fehlgeschlagen. Bitte erneut versuchen.'
  }

  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (e) {
      setError(handleError(e))
    } finally {
      setBusy(false)
    }
  }

  function prefill(useSaved = true) {
    if (!config) return
    const previous = useSaved && !connection ? loadSources() : undefined
    setLink(previous?.link ?? config.spreadsheetId ?? '')
    setSources(book?.sources ?? previous?.sources ?? configuredSources(config))
    setStored(previous?.sources)
    setScan(undefined)
    edits.current = {}
    setConnectError('')
    return previous
  }

  async function signIn() {
    if (!config) return
    return startRedirect(config)
  }

  async function signedIn(auth: Access) {
    setAccess(auth)
    const previous = prefill()
    if (previous) return connect(previous.link, previous.sources, auth)
    setDialog('connect')
  }

  function closeSources() {
    setDialog(null)
    setAccess(undefined)
    setScan(undefined)
    setConnectError('')
    setLink('')
  }

  function disconnect(forget: boolean) {
    forgetSession()
    clearRedirect()
    closeSources()
    setConnection(undefined)
    setStored(undefined)
    setSources(defaultSources)
    setDraft(newDraft())
    setError('')
    setMobilePreview(false)
    if (forget) {
      try { forgetSources() }
      catch { setError('Abgemeldet. Die gespeicherten Datenquellen konnten nicht gelöscht werden.') }
    }
  }

  function remember(session: Session, mapping: Sources) {
    try {
      saveSources(session.id, mapping)
      saveSession(config!, session)
    } catch {
      forgetSession()
      setError('Verbunden. Der Browser konnte die Datenquellen nicht speichern.')
    }
  }

  function saveLocally() {
    try {
      if (saved) {
        forgetSources()
        prefill(false)
        return
      }
      const id = spreadsheetId(link)
      if (!id) throw new Error('Bitte den Tabellenlink oder die ID eintragen.')
      setConnectError('')
      saveSources(id, sources)
      setStored(sources)
    } catch (e) {
      setConnectError(e instanceof Error && !(e instanceof DOMException)
        ? e.message : 'Der Browser konnte die gespeicherten Datenquellen nicht ändern.')
    }
  }

  function sourceError(e: unknown) {
    if (!connection && e instanceof ApiError && e.status === 401) {
      closeSources()
      setError(handleError(e))
      return
    }
    setConnectError(handleError(e))
    setDialog('connect')
  }

  async function recognize() {
    if (!config) return
    setConnectError('')
    try {
      const read = async (session: Session) => ({
        session, found: await detectSources(session.id, session.token, sources, edits.current),
      })
      const session = connection ? await sessionFor(connection) : scan?.session
      if (connection && !session) return
      // The native dialog would otherwise sit above Google's file picker.
      const active = session && session.expires > Date.now()
      if (!active) setDialog(null)
      const result = active ? await read(session) : await withSheet(config, link, read, access)
      setDialog('connect')
      if (!result) return
      setScan(result)
      if (!connection) setLink(`https://docs.google.com/spreadsheets/d/${result.session.id}/edit`)
      setSources(suggestSources(sources, result.found, edits.current, !book && !stored))
    } catch (e) {
      sourceError(e)
    }
  }

  async function openSheet(selected: Connection) {
    setConnection({ ...selected, logo: await loadLogo(selected.book.sender.logoUrl) })
    remember(selected.session, selected.book.sources)
    setLink('')
    setDraft(newDraft())
    setMobilePreview(false)
  }

  async function reloadSheet(current: LoadedConnection, mapping = current.book.sources) {
    const session = await sessionFor(current)
    if (!session) return
    const updated = await openWorkbook(session.id, session.token, mapping)
    await refresh(updated, session)
    remember(session, updated.sources)
  }

  async function connect(target = link, input = sources, auth = access) {
    if (!config) return
    setConnectError('')
    try {
      const mapping = validateSources(input)
      if (connection) {
        await reloadSheet(connection, mapping)
        closeSources()
        return
      }
      setDialog(null)
      const session = scan?.session
      const selected = session && session.expires > Date.now()
        ? { session, book: await openWorkbook(session.id, session.token, mapping) }
        : await connectSheet(config, target, mapping, auth)
      if (!selected) return setDialog('connect')
      await openSheet(selected)
      closeSources()
    } catch (e) {
      sourceError(e)
    }
  }

  async function sessionFor(current: LoadedConnection) {
    if (current.session.expires > Date.now()) return current.session
    forgetSession()
    await startRedirect(config!, {
      id: current.session.id, sources: current.book.sources, draft,
      pending: pending && { ...pending, sender: current.book.sender, pdf: Array.from(new Uint8Array(await pending.pdf.arrayBuffer())) },
    })
  }

  async function refresh(book: Workbook, session: Session) {
    const logo = await loadLogo(book.sender.logoUrl)
    const customer = book.customers.find(c => JSON.stringify(c) === JSON.stringify(draft.customer))
    setDraft({ ...draft, customer })
    setConnection({ book, session, logo })
  }

  function finish(result: FileResult) {
    setPending(undefined)
    setIssued(result)
    download(result)
  }

  async function reviewChanges(latest: Workbook, session: Session) {
    setPending(undefined)
    await refresh(latest, session)
    setError(!projectTargets(latest, projectCompletion(draft))
      ? 'Ein gewähltes Projekt ist nicht mehr offen oder nicht eindeutig. Bitte das Projekt neu auswählen oder die Verknüpfung lösen.'
      : 'Daten in Google Sheets haben sich geändert. Bitte die aktualisierte Vorschau prüfen und noch einmal bestätigen.')
  }

  async function submit() {
    if (!connection || !invoice || !plan) return
    const issue = validate(invoice) || plan.error
    if (issue) throw new Error(issue)
    const session = await sessionFor(connection)
    if (!session) return
    const name = filename(invoice)

    // Generate the PDF first so the final read locates projects just before writing.
    const pdf = pending?.pdf ?? await (await import('./pdf.ts')).makePDF(plan.pages, name, connection.logo)
    const live = await readWorkbook(session.id, session.token, book!.sources)
    if (pending && live.receipts.get(pending.reservation.number)?.has(pending.reservation.request))
      return finish(pending)
    if (live.next !== invoice.number || live.target.sheetId !== book!.target.sheetId ||
        live.target.receiptColumn !== book!.target.receiptColumn ||
        JSON.stringify(live.sender) !== JSON.stringify(invoice.sender) ||
        !live.customers.some(c => JSON.stringify(c) === JSON.stringify(invoice.customer)))
      return reviewChanges(live, session)

    const result = pending ?? {
      name, pdf,
      reservation: { number: live.next, request: crypto.randomUUID(), target: live.target, completion: projectCompletion(draft) },
    }
    let changed
    try {
      changed = await reserve(session.id, session.token, result.reservation, live)
    } catch (e) {
      if (e instanceof ApiError && e.status < 500 && e.status !== 408) {
        setPending(undefined)
        throw e
      }
      setPending(result)
      throw new Error('Google hat die Nummer noch nicht bestätigt. Bitte erneut prüfen, ohne die Seite zu schließen.')
    }
    if (changed) return reviewChanges(changed, session)
    finish(result)
  }

  function nextInvoice() {
    const { number, completion } = issued!.reservation
    const projects = book!.projects.filter(project => !completion?.projects.some(ref => matchesProject(project, ref)))
    setConnection({ ...connection!, book: { ...book!, projects, next: Math.max(book!.next, number + 1) } })
    setDraft(newDraft())
    setIssued(undefined)
    setMobilePreview(false)
    document.querySelector('.editor')?.scrollTo(0, 0)
  }

  const brand = <div class="brand"><img src="/invoicing.svg" width="33" height="33" alt="" />Invoicing</div>
  const workspace = connection && book && invoice && plan && <>
    <header>
      {brand}
      <div class="account">
        <a href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(connection.session.id)}/edit`} target="_blank" rel="noopener noreferrer">
          <Sheet size={18}/><span>{connection.book.title}</span>
        </a>
        <button title="Datenquellen" class="edit-sources" disabled={busy || !!pending} onClick={() => {
          prefill()
          setDialog('connect')
        }}><SlidersHorizontal size={17}/><span>Datenquellen</span></button>
        <button title="Tabelle neu laden" disabled={busy || !!pending} onClick={() => run(() => reloadSheet(connection))}>
          <RefreshCw size={17} />
        </button>
        <button title="Verbindung trennen" disabled={busy || !!pending} onClick={() => setDialog('disconnect')}><LogOut size={17}/></button>
      </div>
    </header>
    <nav>
      <button class={!mobilePreview ? 'selected' : ''} onClick={() => setMobilePreview(false)}><PencilLine size={16}/> Bearbeiten</button>
      <button class={mobilePreview ? 'selected' : ''} onClick={() => setMobilePreview(true)}><Eye size={16}/> Vorschau</button>
    </nav>
    <main class={mobilePreview ? 'show-preview' : ''}>
      <section class="editor">
        <div class="content">
          <div class="title"><h1>Neue Rechnung</h1><span>#{invoiceNumber(invoice.number)}</span></div>
          <fieldset disabled={busy || !!pending}>
            <Editor draft={draft} customers={book.customers} projects={book.projects}
              change={patch => { setError(''); setDraft({ ...draft, ...patch }) }}/>
          </fieldset>
          <div class="actions">
            {error && <div class="error" ref={errorBox} role="alert"><AlertCircle size={18} />{error}</div>}
            <button class="primary" disabled={busy || !fontsReady} onClick={() => run(submit)}>
              {busy ? <LoaderCircle class="spin" /> : <Download />}
              {busy ? 'Bitte warten …' : pending ? 'Nummer prüfen und erneut versuchen' : 'PDF herunterladen'}
            </button>
            <small>Beim Download wird in „{book.sources.invoiceSheet}“ eine neue Zeile 2 eingefügt und die Nummer in {book.sources.invoiceColumn}2 eingetragen.</small>
          </div>
        </div>
      </section>
      <Preview pages={plan.pages} image={connection.logo} />
    </main>
  </>

  return <>
    {workspace ?? <main class="signin">
      <section aria-labelledby="signin-title">
        {brand}
        <h1 id="signin-title">Bei Invoicing anmelden</h1>
        {config === null ? <p>Hinterlege im <a href="https://console.cloud.google.com/auth/clients">Google-Webclient</a> die
          Weiterleitungs-URI <strong>{location.origin}</strong> und ergänze die Google-Zugangsdaten in <code>.env</code>.</p>
          : <p>Verwende das Google-Konto, mit dem du deine Rechnungstabelle bearbeiten kannst.</p>}
        {(loginError || error) && <div class="error" role="alert"><AlertCircle size={18}/>{loginError || error}</div>}
        {loginError || config === null ? <button class="primary" onClick={() => location.reload()}>Erneut versuchen</button>
          : <button class="primary" disabled={restoring || busy || !config} onClick={() => run(signIn)} aria-live="polite">
            {restoring || busy ? <LoaderCircle class="spin"/> : <GoogleMark/>}
            {restoring ? 'Tabelle wird geladen …' : busy ? 'Verbindung wird hergestellt …'
              : 'Mit Google anmelden'}
          </button>}
        <small>Invoicing liest und bearbeitet nur die Google-Tabelle, die du auswählst.</small>
      </section>
    </main>}
    {dialog === 'connect' && <Dialog close={busy ? undefined : closeSources}>
      <h2 id="modal-heading">{book ? 'Datenquellen' : 'Google Sheets verbinden'}</h2>
      <form noValidate={scanFirst} onSubmit={event => { event.preventDefault(); run(scanFirst ? recognize : connect) }}>
        <fieldset disabled={busy}>
          {!book && <label class="link-field">Tabellenlink oder ID <small>Leer lassen für Google Drive</small>
            <input id="sheet-link" class="control" placeholder="https://docs.google.com/spreadsheets/d/…"
              autoComplete="off" spellcheck={false} inputMode="url" value={link}
              onInput={e => {
                if (scan || stored) setSources({ ...configuredSources(config!), ...edits.current })
                setLink(e.currentTarget.value); setConnectError(''); setStored(undefined); setScan(undefined)
              }} />
          </label>}
          <div class="source-tools">
            <p class="source-help" role="status">{scan
              ? Object.keys(scan.found).length
                ? 'Markierte Felder wurden erkannt. Bitte prüfe die Zuordnung und ergänze fehlende Spalten.'
                : 'Keine passenden Blätter gefunden. Trage die Blattnamen ein und starte die Erkennung erneut.'
              : scanFirst ? 'Invoicing erkennt Blattnamen und Spalten anhand der Überschriften in Zeile 1.'
                : 'Du kannst die Spalten aus Zeile 1 erkennen lassen oder die Buchstaben selbst eintragen.'}</p>
            <button type="button" onClick={() => run(scanFirst ? connect : recognize)}>
              {scanFirst ? <><PencilLine size={15}/>Manuell verbinden</> : <><ScanSearch size={16}/>Spalten erkennen</>}
            </button>
          </div>
          <SourceFields sources={sources} found={scan?.found} change={(key, value) => {
            if (value || optionalColumn(key) || key === 'projectSheet') edits.current[key] = value
            else delete edits.current[key]
            setSources({ ...sources, [key]: value })
            setConnectError('')
          }}/>
        </fieldset>
        <div class="source-actions">
          {!book && <div class="source-memory">
            <span>{saved ? 'In diesem Browser gespeichert' : 'Beim Verbinden lokal gespeichert'}</span>
            <button type="button" onClick={saveLocally} disabled={busy || (!saved && !link.trim())}>
              {saved ? 'Vergessen' : 'Jetzt speichern'}
            </button>
          </div>}
          {connectError && <p class="error" role="alert">{connectError}</p>}
          <button class="primary" type="submit" disabled={busy}>
            {busy ? <LoaderCircle class="spin"/> : scanFirst ? <ScanSearch size={18}/> : <Sheet size={18}/>}
            {busy ? 'Daten werden geladen …' : book ? 'Datenquellen übernehmen'
              : !link.trim() ? 'In Google Drive auswählen' : scanFirst ? 'Spalten erkennen' : 'Tabelle verbinden'}
          </button>
        </div>
      </form>
    </Dialog>}
    {dialog === 'disconnect' && <Dialog close={() => setDialog(null)}>
      <h2 id="modal-heading">Verbindung trennen?</h2>
      <p>Der aktuelle Entwurf und der lokale Zugriff auf deine Tabelle werden verworfen.</p>
      <button class="primary" onClick={() => disconnect(false)}>Verbindung trennen</button>
      <button class="again" onClick={() => disconnect(true)}>Trennen und gespeicherte Tabelle vergessen</button>
    </Dialog>}
    {issued && <Dialog>
      <div class="success"><Check /></div>
      <h2 id="modal-heading">Rechnung {invoiceNumber(issued.reservation.number)} erstellt</h2>
      <p>{issued.reservation.completion ? 'Rechnungsnummer und Abschlussdatum sind in Google Sheets eingetragen.' : 'Die Nummer ist in Google Sheets eingetragen.'} Du kannst dieselbe PDF hier erneut herunterladen.</p>
      <button class="primary" onClick={nextInvoice}><FilePlus2 />Neue Rechnung</button>
      <button class="again" onClick={() => download(issued)}><Download size={17} />Erneut herunterladen</button>
    </Dialog>}
  </>
}

render(<App />, document.getElementById('app')!)
