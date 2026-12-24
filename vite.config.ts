import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    proxy: {
      '^/invoice-logo[.]svg$': {
        target: 'https://tortuga-webdesign.de',
        changeOrigin: true,
        rewrite: () => '/logos/tortuga.svg',
        configure(proxy) {
          proxy.on('proxyReq', request => {
            for (const header of request.getHeaderNames()) {
              if (header !== 'host') request.removeHeader(header)
            }
          })
          proxy.on('proxyRes', response => {
            delete response.headers['set-cookie']
            response.headers['content-security-policy'] = "sandbox; default-src 'none'"
          })
        },
      },
    },
    fs: {
      deny: ['.env', '.env.*', '**/*.{crt,pem,xlsx,pdf}', '**/.git/**', '**/tmp/**', '**/outputs/**'],
    },
  },
})
