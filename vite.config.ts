import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    fs: {
      deny: ['.env', '.env.*', '**/*.{crt,pem,xlsx,pdf}', '**/.git/**', '**/tmp/**', '**/outputs/**'],
    },
  },
})
