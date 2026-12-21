import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // The local API server (added in a later milestone) listens on this port.
    proxy: { '/api': 'http://localhost:8787' },
  },
  test: {
    name: 'web',
    environment: 'jsdom',
  },
})
