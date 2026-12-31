import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'

// /api goes to the local API server (`pnpm api:local`, port 3001), or to a deployed
// environment when API_PROXY is set, such as API_PROXY=https://dev.<domain>. So does
// /local-transfers/ and /local-media/, where the local server stands in for the buckets, for the
// end-to-end tests' links (playwright.config.ts).
const target = process.env.API_PROXY ?? 'http://127.0.0.1:3001'
const proxy = {
  '/api': { target, changeOrigin: true },
  '/local-transfers': { target, changeOrigin: true },
  '/local-media': { target, changeOrigin: true },
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  server: { proxy },
  preview: { proxy },
  build: {
    // The end-to-end build has a page for trying photos too (src/testing/photo-check.ts). No
    // other build may (scripts/check-bundle.ts).
    ...(mode === 'e2e' && { rolldownOptions: { input: ['index.html', 'photo-check.html'] } }),
  },
  test: {
    name: 'web',
    environment: 'jsdom',
    // Playwright runs e2e/ (`pnpm test:e2e`).
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
}))
