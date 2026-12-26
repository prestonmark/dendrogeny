import { defineConfig } from 'vitest/config'

// Tests against DynamoDB Local (`pnpm dynamodb:start`), kept out of `pnpm test` so it runs
// without Docker. CI runs them with DynamoDB Local as a service container.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'api-integration',
          root: 'apps/api',
          environment: 'node',
          include: ['src/**/*.integration.test.ts'],
          globalSetup: ['src/testing/global-setup.ts'],
          testTimeout: 20_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
})
