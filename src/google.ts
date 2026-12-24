import { ApiError, readWorkbook, type Workbook } from './sheets.ts'
import { defaultSources, optionalColumn, sourceGroups, validateSources, type Sources } from './sources.ts'

const scope = 'https://www.googleapis.com/auth/drive.file'
const mime = 'application/vnd.google-apps.spreadsheet'

type Config = { clientId: string, apiKey: string, projectNumber: string, spreadsheetId?: string } & Partial<Sources>
export type Access = { token: string, expires: number }
export type Session = Access & { id: string }
export type Connection = { session: Session, book: Workbook }

export function configuredSources(config: Config): Sources {
  const sources = { ...defaultSources }
  for (const { sheet, fields } of sourceGroups) {
    sources[sheet] = config[sheet] || defaultSources[sheet]
    for (const [key] of fields) {
      const value = config[key]
      if (value || (optionalColumn(key) && value === '')) sources[key] = value
    }
  }
  return sources
}

export function spreadsheetId(link: string) {
  const url = link.trim()
  if (!url) return
  if (/^[A-Za-z0-9_-]{20,}$/.test(url)) return url
  const match = /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)(?:[/?#]|$)/.exec(url)
  if (!match || match[1] === 'e') throw new Error('Bitte den Link oder die ID der Google-Tabelle einfügen.')
  return match[1]
}

const savedSourceKey = 'faktura.sources.v1'
const sessionKey = 'invoicing.session.v1'

// Keep only the file ID and the validated fields. A connection also contains
// the access token and workbook data and must never be serialized.
export function saveSources(id: string, sources: Sources) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Ungültige Tabellen-ID.')
  const data = { id, sources: validateSources(sources) }
  localStorage.setItem(savedSourceKey, JSON.stringify(data))
}

export function loadSources() {
  try {
    const saved = localStorage.getItem(savedSourceKey)
    if (!saved) return
    const { id, sources } = JSON.parse(saved)
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) return
    return { link: `https://docs.google.com/spreadsheets/d/${id}/edit`, sources: validateSources(sources) }
  } catch {
    // Missing, corrupt or blocked browser storage should never prevent sign-in.
    return
  }
}

export function forgetSources() {
  forgetSession()
  localStorage.removeItem(savedSourceKey)
}

// Never persist credentials in the long-lived mapping or serialize a workbook.
export function forgetSession() {
  try { sessionStorage.removeItem(sessionKey) } catch { /* Storage may be disabled. */ }
}

export function saveSession({ clientId }: Config, { id, token, expires }: Session) {
  try {
    sessionStorage.setItem(sessionKey, JSON.stringify({ clientId, id, token, expires }))
  } catch {
    forgetSession()
  }
}

export function savedSession(): (Session & { clientId: string }) | undefined {
  try {
    const raw = sessionStorage.getItem(sessionKey)
    if (!raw) return
    const { clientId, id, token, expires } = JSON.parse(raw)
    if (typeof clientId === 'string' && typeof id === 'string' && typeof token === 'string' && token &&
        Number.isFinite(expires) && expires > Date.now()) return { clientId, id, token, expires }
  } catch { /* Ignore corrupt or unavailable storage. */ }
  forgetSession()
}

export async function restoreConnection(config: Config): Promise<Connection | undefined> {
  const session = savedSession()
  if (!session) return
  const saved = loadSources()
  if (session.clientId !== config.clientId || !saved || spreadsheetId(saved.link) !== session.id) {
    forgetSession()
    return
  }
  try {
    const book = await readWorkbook(session.id, session.token, saved.sources)
    return { session, book }
  } catch (error) {
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) forgetSession()
    throw error
  }
}

function loadScript(url: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = url
    const fail = () => {
      clearTimeout(timer)
      reject(new Error('Google konnte nicht geladen werden. Bitte Netzwerk und Browser-Einstellungen prüfen.'))
    }
    const timer = setTimeout(fail, 15000)
    script.onload = () => { clearTimeout(timer); resolve() }
    script.onerror = fail
    document.head.append(script)
  })
}

export async function prepareGoogle(): Promise<Config | null> {
  const response = await fetch('/config.json', { cache: 'no-store' })
  if (!response.ok) throw new Error('config.json fehlt.')
  const config: Config = await response.json()
  if (!config.clientId || !config.apiKey || !config.projectNumber) return null
  await loadScript('https://accounts.google.com/gsi/client')
  if (typeof google === 'undefined' || !google.accounts?.oauth2?.initTokenClient)
    throw new Error('Die Google-Anmeldung wurde vom Browser blockiert.')
  return config
}

async function loadPicker() {
  if (google.picker?.PickerBuilder) return
  if (typeof gapi === 'undefined') await loadScript('https://apis.google.com/js/api.js')
  await new Promise<void>((resolve, reject) => {
    const fail = () => reject(new Error('Google Picker konnte nicht geladen werden. Bitte den Tabellenlink verwenden.'))
    gapi.load('picker', { callback: resolve, onerror: fail, timeout: 15000, ontimeout: fail })
  })
}

export function authorize(config: Config) {
  return new Promise<Access>((resolve, reject) => {
    google.accounts.oauth2.initTokenClient({
      client_id: config.clientId,
      scope, include_granted_scopes: false, prompt: '',
      callback(response) {
        if (response.error || !google.accounts.oauth2.hasGrantedAllScopes(response, scope))
          return reject(new Error('Der Zugriff auf die ausgewählte Tabelle ist erforderlich.'))
        resolve({ token: response.access_token, expires: Date.now() + Number(response.expires_in) * 1000 - 60000 })
      },
      error_callback: error => reject(new Error(error.type === 'popup_failed_to_open'
        ? 'Bitte Pop-ups für Invoicing zulassen und die Anmeldung erneut starten.'
        : 'Die Google-Anmeldung wurde abgebrochen.')),
    }).requestAccessToken()
  })
}

export async function connectSheet(config: Config, link = config.spreadsheetId ?? '', input = configuredSources(config), access?: Access): Promise<Connection | null> {
  const sources = validateSources(input)
  return withSheet(config, link, async session => ({
    session, book: await readWorkbook(session.id, session.token, sources),
  }), access)
}

// Use the same per-file authorization and picker flow for discovery and
// manual connections. Discovery must work before the mapping is valid.
export async function withSheet<T extends object>(config: Config, link: string, read: (session: Session) => Promise<T>, access?: Access): Promise<T | null> {
  const target = spreadsheetId(link)
  const auth = access && access.expires > Date.now() ? access : await authorize(config)
  const open = (id: string) => read({ ...auth, id })
  // A URL identifies a file but never grants access. A previous Picker
  // selection may have granted drive.file even if its callback was lost.
  async function tryTarget() {
    if (!target) return null
    try {
      return await open(target)
    } catch (error) {
      if (error instanceof ApiError && error.needsPicker) return null
      throw error
    }
  }
  const existing = await tryTarget()
  if (existing) return existing
  await loadPicker()
  return new Promise<T | null>((resolve, reject) => {
    const view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS)
      .setMimeTypes(mime).setMode(google.picker.DocsViewMode.LIST)
    if (target) view.setFileIds(target)
    const picker = new google.picker.PickerBuilder()
      .setAppId(config.projectNumber).setDeveloperKey(config.apiKey).setOAuthToken(auth.token)
      .setLocale('de').setTitle('Rechnungstabelle auswählen').setSelectableMimeTypes(mime)
      .addView(view)
      .setCallback(data => {
        if (data.action === 'cancel') return finish(null)
        if (data.action === 'error') return finish(new Error('Google Picker konnte die Tabelle nicht öffnen. Bitte den Tabellenlink verwenden.'))
        if (data.action !== 'picked') return
        const id = data.docs?.[0]?.id
        if (!id || (target && id !== target)) return finish(new Error('Die Auswahl passt nicht zum Tabellenlink.'))
        finish(open(id))
      })
      .build()

    // With third-party cookies blocked, Google can open a second window
    // that grants access but leaves the embedded picker on its login screen.
    let done = false
    let recheck: ReturnType<typeof setTimeout>
    const retry = () => {
      clearTimeout(recheck)
      recheck = setTimeout(() => {
        tryTarget().then(result => { if (result) finish(result) }).catch(finish)
      }, 500)
    }
    const timeout = setTimeout(() => finish(new Error(target
      ? 'Google hat die Freigabe nicht bestätigt. Bitte das Google-Konto und die Cookie-Einstellungen für diese Website prüfen.'
      : 'Keine Rückmeldung von Google. Bitte den Tabellenlink einfügen und erneut verbinden.'
    )), 60000)
    function finish(result: T | Promise<T> | Error | null) {
      if (done) return
      done = true
      clearTimeout(timeout)
      clearTimeout(recheck)
      window.removeEventListener('focus', retry)
      if (result instanceof Error) reject(result)
      else resolve(result)
      picker.dispose()
    }
    if (target) window.addEventListener('focus', retry)
    picker.setVisible(true)
  })
}
