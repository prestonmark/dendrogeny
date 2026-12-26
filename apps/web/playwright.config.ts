import { defineConfig, devices } from '@playwright/test'

// `pnpm test:e2e` (#82): the web app's end-to-end build, served by `vite preview`, against the
// local API on DynamoDB Local (`pnpm dynamodb:start`). Nothing here reaches AWS.
//
// - The e2e build (`vite build --mode e2e`) signs in with a user the test names instead of
//   Cognito (src/testing/e2e-sign-in.ts). The production build refuses to contain it.
// - The API uses its own table, so tests never touch the table `pnpm api:local` uses.
// - Upload and download links name the preview server, which passes them on to the API.

const API_PORT = 3101
const WEB_PORT = 4174
const WEB_URL = `http://127.0.0.1:${String(WEB_PORT)}`

export default defineConfig({
  testDir: 'e2e',
  // Every test uses the one sample tree, so they run one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], colorScheme: 'light' } },
    // Phone-first (ADR 0010), and in dark mode so both colour schemes get checked by axe.
    { name: 'phone', use: { ...devices['Pixel 7'], colorScheme: 'dark' } },
  ],
  webServer: [
    {
      command: 'node ../api/src/local/main.ts',
      url: `http://127.0.0.1:${String(API_PORT)}/api/health`,
      env: {
        PORT: String(API_PORT),
        TABLE_NAME: 'dendrogeny-e2e-main',
        LOCAL_TRANSFERS_URL: WEB_URL,
      },
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: `vite build --mode e2e --outDir dist-e2e && vite preview --mode e2e --outDir dist-e2e --host 127.0.0.1 --port ${String(WEB_PORT)} --strictPort`,
      url: WEB_URL,
      env: { API_PROXY: `http://127.0.0.1:${String(API_PORT)}` },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
})
