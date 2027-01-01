import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { TREE } from '../testing/fake-api.ts'
import { photosApi } from '../testing/photos.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// Downloading the tree (#193): what the page says before someone does.

beforeEach(stubBrowser)
afterEach(cleanup)

it("says the file doesn't hold the photos, and to keep the originals (#244)", async () => {
  renderApp(`/trees/${TREE}/download`, photosApi())
  const page = await screen.findByRole('region', { name: 'Download' })
  const words = page.textContent.replace(/\s+/g, ' ')
  expect(words).toMatch(/names the tree's photos and documents.*doesn't hold the files themselves/)
  expect(words).toMatch(/keep your originals/i)
  // As before.
  expect(words).toMatch(/share it only with people you trust/)
  expect(screen.getByRole('button', { name: 'Download GEDCOM' })).toBeDefined()
})
