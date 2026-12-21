// Fails when a family tree file is in the repository outside a fixtures/synthetic/ folder.
// The repository is public, so real family data must never be committed.
// Run with: node scripts/check-family-data.ts
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const FAMILY_DATA_EXTENSIONS = new Set(['.ged', '.gedcom', '.gdz', '.gramps', '.gpkg'])
const FIXTURE_EXTENSIONS = new Set(['.ged', '.gedcom'])
const SYNTHETIC_FIXTURES = /(^|\/)fixtures\/synthetic\//

export function findFamilyDataFiles(paths: readonly string[]): string[] {
  return paths.filter((file) => {
    const extension = path.extname(file).toLowerCase()
    if (!FAMILY_DATA_EXTENSIONS.has(extension)) return false
    return !(FIXTURE_EXTENSIONS.has(extension) && SYNTHETIC_FIXTURES.test(file))
  })
}

/** Files git tracks or would add: staged, committed and untracked, but not ignored. */
function repositoryFiles(): string[] {
  const output = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8' },
  )
  return output.split('\0').filter(Boolean)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = findFamilyDataFiles(repositoryFiles())
  if (found.length > 0) {
    console.error('Family tree files must not be committed to this public repository:')
    for (const file of found) console.error(`  ${file}`)
    console.error(
      'Move them out of the repository. Synthetic test files go in fixtures/synthetic/.',
    )
    process.exit(1)
  }
  console.log('No family tree files found.')
}
