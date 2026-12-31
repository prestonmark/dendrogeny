// Run after `vite build` (ADR 0010, #82): fails when the production build contains the
// end-to-end test sign-in (src/testing/e2e-sign-in.ts), which lets anyone act as anyone
// against a local server, or the page that tries photos (src/testing/photo-check.ts). `node scripts/check-bundle.ts [folder]`, dist by default.
import { readdir, readFile } from 'node:fs/promises'
import path, { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Text only test code contains: the local server's header, the test sign-in's session key, and
 * how the photo page marks what it tried.
 */
export const TEST_CODE_MARKERS = ['x-test-user', 'dendrogeny:e2e-user', 'data-photo-check'] as const

export interface BuiltFile {
  name: string
  text: string
}

/** The names of the files that contain test code. */
export function findTestCode(files: readonly BuiltFile[]): string[] {
  return files
    .filter(({ text }) => TEST_CODE_MARKERS.some((marker) => text.includes(marker)))
    .map(({ name }) => name)
}

async function readBuild(folder: string): Promise<BuiltFile[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  return Promise.all(
    entries
      .filter((entry) => entry.isFile() && /\.(js|mjs|html|css|map)$/.test(entry.name))
      .map(async (entry) => {
        const file = join(entry.parentPath, entry.name)
        return { name: relative(folder, file), text: await readFile(file, 'utf8') }
      }),
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2] ?? 'dist'
  const files = await readBuild(folder)
  const found = findTestCode(files)
  if (files.length === 0) {
    console.error(`No built files in ${folder}`)
    process.exitCode = 1
  } else if (found.length > 0) {
    console.error(`The build contains end-to-end test code: ${found.join(', ')}`)
    process.exitCode = 1
  } else {
    console.log(`No test code in ${String(files.length)} built files`)
  }
}
