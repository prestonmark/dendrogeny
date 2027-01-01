import { JPEG, PDF } from '@dendrogeny/domain/made-up-files'
import { expect, test, type Page } from '@playwright/test'
import { emptyTree, expectAccessible, heading, importSample, signInAs, TREE } from './fixtures.ts'

// The page of one photo or document (#239), against the real API and storage. Made-up files.

const SILAS = 'Silas Quillfeather'
const ABEL = 'Abel Quillfeather'
let ids: Map<string, string>
const pageOf = (name: string) => `/trees/${TREE.treeId}/people/${ids.get(name) ?? ''}`

test.beforeEach(async ({ request, page }) => {
  await emptyTree(request)
  ids = await importSample(request)
  await signInAs(page, 'editor')
  await page.goto(`${pageOf(SILAS)}/photos/new`)
  const file = (name: string, bytes: Uint8Array) => ({
    name,
    mimeType: name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
    buffer: Buffer.from(bytes),
  })
  await page
    .getByLabel('Choose photos or PDFs')
    .setInputFiles([file('mill.jpg', JPEG), file('fair.jpg', JPEG), file('letter.pdf', PDF)])
  for (const [name, title] of [
    ['mill.jpg', 'Outside the mill'],
    ['fair.jpg', 'At the fair'],
    ['letter.pdf', 'Letter from the mill'],
  ] as const) {
    await page.getByRole('group', { name }).getByLabel('Title').fill(title)
  }
  await page.getByRole('button', { name: 'Add 3 files' }).click()
  await expect(page.getByText('2 photos and 1 document added.')).toBeVisible()
})

const isShown = (page: Page) =>
  expect
    .poll(() =>
      page
        .getByRole('img', { name: /^Photo of/ })
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0)

test('a member looks through the photos of a person and downloads one', async ({ page }) => {
  await page.getByRole('link', { name: /Outside the mill/ }).click()
  await expect(heading(page, 'Outside the mill')).toBeVisible()
  await isShown(page)
  await expect(page.getByText('1 of 2')).toBeVisible()
  await expectAccessible(page)

  await test.step('by button and by key', async () => {
    await page.getByRole('button', { name: 'Next photo' }).click()
    await expect(heading(page, 'At the fair')).toBeVisible()
    await isShown(page)
    await page.keyboard.press('ArrowLeft')
    await expect(heading(page, 'Outside the mill')).toBeVisible()
  })

  await test.step('the original downloads under its title', async () => {
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download' }).click()
    expect((await download).suggestedFilename()).toBe('Outside the mill.jpg')
  })

  await test.step('it fits a 360 pixel wide screen', async () => {
    await page.setViewportSize({ width: 360, height: 780 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  })

  await test.step('Back goes to the person', async () => {
    await page.goBack()
    await expect(heading(page, SILAS)).toBeVisible()
  })
})

test('an editor corrects a photo, links someone else, deletes it and undoes that', async ({
  page,
}) => {
  await page.getByRole('link', { name: /Outside the mill/ }).click()

  await test.step('editing', async () => {
    await page.getByRole('link', { name: 'Edit', exact: true }).click()
    await page.getByLabel('Title').fill('By the old mill')
    await page.getByLabel('Who else is in it?').fill('Abel')
    await page.getByRole('option', { name: /^Abel Quillfeather/ }).click()
    await expectAccessible(page)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(heading(page, 'By the old mill')).toBeVisible()
    await expect(page.getByText('Your changes are saved.')).toBeVisible()
    await expect(page.getByRole('list', { name: 'In this photo' })).toContainText(ABEL)
  })

  await test.step('deleting', async () => {
    await page.getByRole('button', { name: 'Delete' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete this photo?' })
    await expect(dialog).toContainText(ABEL)
    await expectAccessible(page)
    await dialog.getByRole('button', { name: 'Delete the photo' }).click()
    await expect(heading(page, SILAS)).toBeVisible()
    await expect(page.getByText('The photo is deleted.')).toBeVisible()
    await expect(page.getByRole('link', { name: /By the old mill/ })).toHaveCount(0)
  })

  await test.step('and putting it back', async () => {
    await page.getByRole('link', { name: 'See what changed, or undo it' }).click()
    await page.getByRole('button', { name: 'Undo this change' }).click()
    await page
      .getByRole('dialog', { name: 'Undo this change?' })
      .getByRole('button', { name: 'Undo this change' })
      .click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.goto(pageOf(ABEL))
    await page.getByRole('link', { name: /By the old mill/ }).click()
    await isShown(page)
  })
})

test('a document has a page with its details', async ({ page }) => {
  await page.getByRole('link', { name: 'Details of Letter from the mill' }).click()
  await expect(heading(page, 'Letter from the mill')).toBeVisible()
  await expectAccessible(page)
  const opened = page.waitForEvent('popup')
  await page.getByRole('button', { name: /^Open the document/ }).click()
  await opened
})
