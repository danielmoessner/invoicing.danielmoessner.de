import { defineConfig, loadEnv } from 'vite'
import { routes } from './server/routes.ts'

export default defineConfig(({ mode }) => {
  const handler = routes(loadEnv(mode, process.cwd(), 'GOOGLE_'))
  return {
    plugins: [{
      name: 'invoicing-server',
      configureServer(server) { server.middlewares.use(handler) },
      configurePreviewServer(server) { server.middlewares.use(handler) },
    }],
    server: {
      host: 'localhost', port: 5173, strictPort: true,
      headers: { 'Referrer-Policy': 'strict-origin' },
      fs: {
        deny: ['.env', '.env.*', '**/*.{crt,pem,xlsx,pdf}', '**/.git/**', '**/tmp/**', '**/outputs/**'],
      },
    },
    preview: { host: 'localhost', port: 5173, strictPort: true },
  }
})
