// Bundles each Lambda entry point into dist/<function>/index.mjs, for build.ts and its test.
import { build, type BuildResult, type Metafile } from 'esbuild'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

export const ENTRY_POINTS = {
  'api/index': 'src/lambda.ts',
  'clear/index': 'src/clear/clear-lambda.ts',
  'history/index': 'src/history/history-lambda.ts',
  'import/index': 'src/imports/import-lambda.ts',
  'pre-sign-up/index': 'src/triggers/pre-sign-up-lambda.ts',
}

/**
 * Code that must never be deployed: the local server and its test sign-in, which lets anyone
 * act as anyone, test helpers and tests.
 */
const LOCAL_ONLY = /(^|\/)src\/(local|testing)\/|\.test\.ts$|\.test-data\.ts$|test-helpers\.ts$/

type Bundle<Write extends boolean> = BuildResult<{ metafile: true; write: Write }>

export function bundleFunctions(options: { write: false }): Promise<Bundle<false>>
export function bundleFunctions(options: { write: true }): Promise<Bundle<true>>
export function bundleFunctions({ write }: { write: boolean }): Promise<Bundle<boolean>> {
  return build({
    absWorkingDir: root,
    entryPoints: ENTRY_POINTS,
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
    metafile: true,
    write,
    logLevel: write ? 'info' : 'silent',
  })
}

/** Each bundle's local-only source files, which must be none. */
export function findLocalInputs(
  metafile: Pick<Metafile, 'outputs'>,
): { output: string; input: string }[] {
  return Object.entries(metafile.outputs).flatMap(([output, { inputs }]) =>
    Object.keys(inputs)
      .filter((input) => LOCAL_ONLY.test(input))
      .map((input) => ({ output, input })),
  )
}
