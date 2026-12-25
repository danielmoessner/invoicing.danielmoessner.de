import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { createGzip } from 'node:zlib'
import { routes } from './routes.ts'

const handle = routes(process.env)

const types: Record<string, string> = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.txt': 'text/plain',
}

createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  // Keep the site origin for Google's restricted Picker key, never the return query.
  res.setHeader('Referrer-Policy', 'strict-origin')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
  handle(req, res, async () => {
    const path = req.url?.split('?')[0] || '/'
    const file = path === '/' ? '/index.html' : path
    const asset = /^\/assets\/[\w.-]+$/.test(file)
    const type = types[extname(file)]
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
    if (!type || (!asset && !['/index.html', '/invoicing.svg', '/Inter-LICENSE.txt', '/OpenSans-LICENSE.txt'].includes(file)))
      return res.writeHead(404).end()
    const content = await readFile('dist' + file).catch(() => undefined)
    if (!content) return res.writeHead(404).end()
    res.setHeader('Content-Type', type)
    res.setHeader('Cache-Control', asset ? 'public, max-age=31536000, immutable' : 'no-cache')
    res.setHeader('Vary', 'Accept-Encoding')
    if (req.method === 'HEAD') return res.end()
    if (type.startsWith('text/') && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
      res.setHeader('Content-Encoding', 'gzip')
      const gzip = createGzip()
      gzip.pipe(res)
      gzip.end(content)
    } else res.end(content)
  })
}).listen(8080)
