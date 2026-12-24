import { logo } from './layout.ts'

const tortuga = 'https://tortuga-webdesign.de/logos/tortuga.svg'

export function logoUrl(value: string) {
  if (!value.trim()) return undefined
  const url = URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password)
    throw new Error('Bitte eine öffentliche HTTPS-Adresse als „Logo-URL“ eintragen.')
  return url.href
}

// Decode as an image, never insert remote SVG markup into the document.
// One raster at print resolution keeps every preview and PDF page identical.
export async function loadLogo(url?: string) {
  if (!url) return
  try {
    const response = await fetch(url === tortuga ? '/invoice-logo.svg' : url, {
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
      signal: AbortSignal.timeout(12000), cache: 'no-cache',
    })
    if (!response.ok) throw new Error()
    const blob = await response.blob()
    if (!['image/svg+xml', 'image/png', 'image/jpeg'].includes(blob.type.split(';')[0])) throw new Error()
    const image = new Image()
    const objectUrl = URL.createObjectURL(blob)
    try {
      image.src = objectUrl
      await image.decode()
      return renderLogo(image, url === tortuga)
    } finally {
      URL.revokeObjectURL(objectUrl)
    }
  } catch {
    throw new Error('Logo konnte nicht geladen werden. „Logo-URL“ und Freigabe prüfen oder das Feld für eine Rechnung ohne Logo leeren.')
  }
}

function renderLogo(image: HTMLImageElement, isTortuga: boolean) {
  const { naturalWidth: w, naturalHeight: h } = image
  // The linked mark sits inside the middle of a square 813.31 mm artboard.
  const unit = w / 813.31
  const [x, y, width, height] = isTortuga && w === h
    ? [148 * unit, 325 * unit, 518 * unit, 163 * unit]
    : [0, 0, w, h]
  const canvas = document.createElement('canvas')
  canvas.width = logo.width * 6
  canvas.height = logo.height * 6
  const scale = Math.min(canvas.width / width, canvas.height / height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, x, y, width, height, 0, (canvas.height - height * scale) / 2, width * scale, height * scale)
  return canvas.toDataURL('image/png')
}
