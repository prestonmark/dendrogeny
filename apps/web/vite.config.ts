import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // /api goes to the local API server (a later milestone) on port 8787, or to a deployed
    // environment when API_PROXY is set, such as API_PROXY=https://dev.<domain>.
    proxy: {
      '/api': { target: process.env.API_PROXY ?? 'http://localhost:8787', changeOrigin: true },
    },
  },
  test: {
    name: 'web',
    environment: 'jsdom',
  },
})
