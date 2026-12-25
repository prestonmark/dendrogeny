// Bundles each Lambda entry point into dist/<function>/index.mjs, ready to zip.
import { build } from 'esbuild'
import { rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

const entryPoints = {
  'api/index': 'src/lambda.ts',
  'pre-sign-up/index': 'src/triggers/pre-sign-up-lambda.ts',
}

await rm(new URL('../dist', import.meta.url), { recursive: true, force: true })

await build({
  absWorkingDir: root,
  entryPoints,
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  minify: true,
  keepNames: true,
  sourcemap: true,
  legalComments: 'none',
  // Some CommonJS dependencies call require(); give ESM bundles a working one.
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'info',
})
