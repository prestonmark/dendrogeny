import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeApi } from '../testing/fake-api.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// What the public pages say about photos and documents (#244, ADR 0015). The phrases are those a
// member needs to find; the rest of the words can change freely.

beforeEach(stubBrowser)
afterEach(cleanup)

/** The words of one section of a page, on one line. */
async function wordsUnder(path: string, title: string) {
  renderApp(path, fakeApi())
  const heading = await screen.findByRole('heading', { level: 2, name: title })
  const section = heading.closest('section')
  if (!section) throw new Error(`No section called ${title}`)
  within(section).getByText(title)
  return section.textContent.replace(/\s+/g, ' ')
}

describe('help with photos and documents', () => {
  it.each([
    ['adding them, and who can', /Editors and owners.*Add photos or documents/],
    ['what can be added', /photos and PDFs.*25 MB/i],
    ['who else is in one', /Who else is in it\?/],
    ['linking a family or source', /Link a family or source/],
    ['choosing a main photo', /Choose a main photo/],
    ['seeing them all', /Tree at the top, then Photos and documents/],
    ['deleting one, and for how long it can be put back', /Delete.*30 days/],
    ['a photo losing its location', /where it was taken.*removed/],
    ['what a PDF may hold', /PDF.*hidden details.*author/],
    ['keeping the originals', /keep your originals/i],
  ])('explains %s', async (_what, words) => {
    expect(await wordsUnder('/help', 'Photos and documents')).toMatch(words)
  })

  it("says a download doesn't hold the photos themselves", async () => {
    expect(await wordsUnder('/help', 'Downloading a copy')).toMatch(
      /names the tree's photos and documents.*doesn't hold/,
    )
  })

  it('says an imported file adds no photos', async () => {
    expect(await wordsUnder('/help', 'Looking after a tree')).toMatch(/doesn't add.*photos/)
  })
})

describe('the privacy policy on photos and documents', () => {
  it('says what is kept: the files, what members write about them, and main photos', async () => {
    const words = await wordsUnder('/privacy', 'What we keep')
    expect(words).toMatch(/Photos and PDFs.*titles, dates, places and notes/)
    expect(words).toMatch(/main photo/)
    expect(words).toMatch(/where it was taken.*removed before it's sent/)
    expect(words).toMatch(/PDF is kept as it is/)
  })

  it('says every member can see and download them, and no one else', async () => {
    const words = await wordsUnder('/privacy', 'Who can see it')
    expect(words).toMatch(/Only invited members/)
    expect(words).toMatch(/Every member can see and download.*photos and documents/)
    expect(words).toMatch(/GEDCOM file.*names the photos and documents but doesn't hold them/)
  })

  it('says how long a deleted one stays, and how to remove it sooner', async () => {
    const words = await wordsUnder('/privacy', 'Changing or removing details')
    expect(words).toMatch(/deleted.*put back.*30 days/)
    expect(words).toMatch(/backups for up to 35 (more )?days/)
    expect(words).toMatch(/owner.*history.*(at once|straight away)/)
  })
})
