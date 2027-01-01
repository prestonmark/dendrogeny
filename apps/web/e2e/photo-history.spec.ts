import { JPEG } from '@dendrogeny/domain/made-up-files'
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  emptyTree,
  expectAccessible,
  heading,
  importSample,
  openMenu,
  openMore,
  signInAs,
  TREE,
} from './fixtures.ts'

// Photos in the tree's history (#243), against the real API and storage: the local server saves
// copies and deletes files as the history function does, every second. A made-up photo.

const SILAS = 'Silas Quillfeather'
const TITLE = 'Outside the mill'
let personPage: string

test.beforeEach(async ({ request, page }) => {
  await emptyTree(request)
  const ids = await importSample(request)
  personPage = `/trees/${TREE.treeId}/people/${ids.get(SILAS) ?? ''}`
  await signInAs(page, 'owner')
  await page.goto(`${personPage}/photos/new`)
  await page
    .getByLabel('Choose photos or PDFs')
    .setInputFiles([{ name: 'mill.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(JPEG) }])
  await page.getByRole('group', { name: 'mill.jpg' }).getByLabel('Title').fill(TITLE)
  await page.getByRole('button', { name: 'Add 1 file' }).click()
  await expect(page.getByText('1 photo added.')).toBeVisible()
})

/** The one picture in part of a page has loaded. */
const isShownIn = (part: Locator) =>
  expect
    .poll(() => part.locator('img').evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0)

const latestChange = (page: Page) =>
  page.getByRole('list', { name: 'Recent changes' }).getByRole('listitem').first()

async function openRecentChanges(page: Page) {
  await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Recent changes' }).click()
  await expect(heading(page, 'Recent changes')).toBeVisible()
}

async function deletePhoto(page: Page) {
  await page.goto(personPage)
  await page.getByRole('link', { name: new RegExp(TITLE) }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete the photo' }).click()
  await expect(page.getByText('The photo is deleted.')).toBeVisible()
  await page.getByRole('link', { name: 'See what changed, or undo it' }).click()
  await expect(heading(page, 'Deleted a photo')).toBeVisible()
}

test('a photo shows in the history when it is added, deleted and put back', async ({ page }) => {
  await test.step('Recent changes says who it was added to, and shows it', async () => {
    await openRecentChanges(page)
    await expect(latestChange(page)).toContainText(`Added a photo to ${SILAS}`)
    await isShownIn(latestChange(page))
    await expectAccessible(page)
  })

  await test.step("so does the person's history", async () => {
    await page.goto(personPage)
    await (await openMore(page)).getByRole('link', { name: 'History' }).click()
    const change = page.getByRole('list', { name: 'Changes' }).locator(':scope > li').first()
    await expect(change).toContainText(`Added the photo “${TITLE}”`, { timeout: 10_000 })
    await isShownIn(change)
    await expectAccessible(page)
  })

  await test.step('a deleted photo is still shown by its change, which can be undone', async () => {
    await deletePhoto(page)
    const card = page.getByRole('region', { name: `${TITLE} (deleted)` })
    await isShownIn(card)
    await expect(page.getByRole('region', { name: SILAS })).toContainText(
      `Removed the photo “${TITLE}”`,
    )
    await expectAccessible(page)
    await page.getByRole('button', { name: 'Undo this change' }).click()
    await page
      .getByRole('dialog', { name: 'Undo this change?' })
      .getByRole('button', { name: 'Undo this change' })
      .click()
    await expect(heading(page, 'Undid deleting a photo')).toBeVisible()
    await page.getByRole('region', { name: TITLE }).getByRole('link', { name: TITLE }).click()
    await expect(heading(page, TITLE)).toBeVisible()
  })

  await test.step('it all fits a 360 pixel wide screen', async () => {
    await page.setViewportSize({ width: 360, height: 780 })
    await openRecentChanges(page)
    await isShownIn(latestChange(page))
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  })
})

test("an owner removes a deleted photo's history, and its file goes at once", async ({ page }) => {
  await deletePhoto(page)
  const card = page.getByRole('region', { name: `${TITLE} (deleted)` })
  await isShownIn(card)
  await card.getByRole('button', { name: /^Remove this history/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Remove this history?' })
  await expect(dialog).toContainText('Its file is deleted too, straight away.')
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Remove this history' }).click()
  await expect(page.getByText('These details were removed from the history.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Undo this change' })).toHaveCount(0)

  // The change is still listed, with nothing left to show.
  const links = page.waitForResponse((response) => response.url().endsWith('/file-links'))
  await page.reload()
  await openRecentChanges(page)
  await expect(latestChange(page)).toContainText('Removed the history of a photo or document')
  const deleted = page
    .getByRole('list', { name: 'Recent changes' })
    .getByRole('listitem')
    .filter({ hasText: 'Deleted a photo' })
    .first()
  await expect(deleted).toBeVisible()
  await links
  await expect(deleted.locator('img')).toHaveCount(0)
})
