import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import {
  emptyTree,
  expectAccessible,
  heading,
  importSample,
  openMenu,
  signInAs,
  TREE,
} from './fixtures.ts'

// Downloading the tree (#193): any member, from the Tree menu, using the real download link:
// the local API stands in for the transfers bucket.

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  await importSample(request)
})

test('a viewer downloads the tree as a GEDCOM file from the Tree menu', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  await expect(heading(page, 'Family tree')).toBeVisible()

  await test.step('the Tree menu opens the download page', async () => {
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Download as GEDCOM' }).click()
    await expect(heading(page, 'Download as GEDCOM')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/trees/${TREE.treeId}/download$`))
    await expect(page.getByText(/It holds living relatives' names, dates and places/)).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('the file has everyone in the tree', async () => {
    const downloading = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download GEDCOM' }).click()
    const download = await downloading

    expect(download.suggestedFilename()).toMatch(/^Sample tree \d{4}-\d{2}-\d{2}\.ged$/)
    const text = await readFile(await download.path(), 'utf8')
    expect(text.startsWith('0 HEAD')).toBe(true)
    expect(text.match(/^0 @[^@]+@ INDI\b/gm)).toHaveLength(40)
  })

  await test.step('the page stays put, offering the link in case the download didn’t start', async () => {
    await expect(heading(page, 'Download as GEDCOM')).toBeVisible()
    await expect(page.getByRole('link', { name: /^Sample tree .*\.ged$/ })).toBeVisible()
    await expectAccessible(page)
  })
})
