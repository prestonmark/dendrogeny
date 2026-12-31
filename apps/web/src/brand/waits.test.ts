// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Every wait shows a loader (#178): the rocking acorn for an ordinary wait, and the acorn
// growing into an oak for the big jobs that can take a minute or two.

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const sources = (readdirSync(new URL('..', import.meta.url), { recursive: true }) as string[])
  .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
  .sort()

describe('waiting', () => {
  it('finds the components to check', () => {
    expect(sources.length).toBeGreaterThan(10)
  })

  it.each(sources)('%s shows each wait with a loader, not a bare status', (path) => {
    // A status that ends "…" is a wait; "Your changes are saved." is not.
    expect(read(path).match(/<Status>[^<]*…[^<]*<\/Status>/g) ?? []).toEqual([])
  })

  it.each([
    ['manage/ImportSection.tsx', ['Uploading the file…', 'Importing… A large file']],
    ['manage/ClearSection.tsx', ['Clearing… A large tree']],
    ['manage/DeleteSection.tsx', ['Deleting… A large tree']],
    ['download/ExportSection.tsx', ['Preparing the file…']],
    ['trees/ClonePage.tsx', ['Copying… A large tree']],
  ])('%s shows its big job with the long loader', (path, words) => {
    const text = read(path)
    for (const each of words) {
      expect(text).toMatch(new RegExp(`<LongWait>\\s*${each}`))
    }
  })

  it('keeps the long loader for those big jobs', () => {
    const users = sources.filter((path) => /<LongWait>/.test(read(path)))
    expect(users).toEqual([
      'download/ExportSection.tsx',
      'imports/ReviewImportPage.tsx',
      'manage/ClearSection.tsx',
      'manage/DeleteSection.tsx',
      'manage/ImportSection.tsx',
      'trees/ClonePage.tsx',
    ])
  })
})
