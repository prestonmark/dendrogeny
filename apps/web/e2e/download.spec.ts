import { readFile } from 'node:fs/promises'
import { JPEG } from '@dendrogeny/domain/made-up-files'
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

let ids: Map<string, string>

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  ids = await importSample(request)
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

test('a download names a photo just added, and imported again changes nothing (#244)', async ({
  page,
}) => {
  await signInAs(page, 'owner')
  let path = ''

  await test.step('adding a photo', async () => {
    const silas = ids.get('Silas Quillfeather') ?? ''
    await page.goto(`/trees/${TREE.treeId}/people/${silas}/photos/new`)
    await page
      .getByLabel('Choose photos or PDFs')
      .setInputFiles([{ name: 'mill.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(JPEG) }])
    await page.getByRole('group', { name: 'mill.jpg' }).getByLabel('Title').fill('Outside the mill')
    await page.getByRole('button', { name: 'Add 1 file' }).click()
    await expect(page.getByText('1 photo added.')).toBeVisible()
  })

  await test.step('downloading says the photo itself is not in the file', async () => {
    await page.goto(`/trees/${TREE.treeId}/download`)
    await expect(page.getByText(/doesn't hold the files themselves/)).toBeVisible()
    await expectAccessible(page)
    const downloading = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download GEDCOM' }).click()
    path = await (await downloading).path()
    const text = await readFile(path, 'utf8')
    expect(text).toMatch(/^1 FILE media\/[0-9a-f-]{36}\.jpg\n2 FORM jpg\n2 TITL Outside the mill$/m)
  })

  await test.step('importing it again adds and changes nothing', async () => {
    await page.goto(`/trees/${TREE.treeId}/manage`)
    await page.getByLabel('GEDCOM file', { exact: true }).setInputFiles(path)
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(heading(page, 'Review import')).toBeVisible()
    await page
      .getByRole('region', { name: 'Almost certainly in the tree' })
      .getByRole('button', { name: 'Accept all of these' })
      .click()
    await page.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(heading(page, 'Import finished')).toBeVisible()
    const changed = page.getByRole('table', { name: 'What changed in the tree' })
    await expect(changed.getByRole('row', { name: 'New people 0' })).toBeVisible()
    await page.goto(`/trees/${TREE.treeId}/media`)
    await expect(
      page.getByRole('list', { name: 'Photos and documents' }).getByRole('listitem'),
    ).toHaveCount(1)
  })
})
