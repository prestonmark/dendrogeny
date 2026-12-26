import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      'apps/web/vite.config.ts',
      {
        test: {
          name: 'api',
          root: 'apps/api',
          environment: 'node',
          // Integration tests need DynamoDB Local: `pnpm test:integration`.
          exclude: [...configDefaults.exclude, '**/*.integration.test.ts'],
        },
      },
      { test: { name: 'domain', root: 'packages/domain', environment: 'node' } },
      { test: { name: 'gedcom', root: 'packages/gedcom', environment: 'node' } },
      { test: { name: 'scripts', root: 'scripts', environment: 'node' } },
      { test: { name: 'infra', root: 'infra', environment: 'node' } },
    ],
  },
})
