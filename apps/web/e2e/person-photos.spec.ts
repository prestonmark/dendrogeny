import { JPEG, PDF } from '@dendrogeny/domain/made-up-files'
import { expect, test, type Page } from '@playwright/test'
import { emptyTree, expectAccessible, heading, importSample, signInAs, TREE } from './fixtures.ts'

// Photos and documents on the person page (#238), against the real API and storage. Made-up files.

const SILAS = 'Silas Quillfeather'
const ABEL = 'Abel Quillfeather'

let ids: Map<string, string>
const pageOf = (name: string) => `/trees/${TREE.treeId}/people/${ids.get(name) ?? ''}`

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  ids = await importSample(request)
})

const section = (page: Page) => page.getByRole('region', { name: 'Photos and documents' })
const file = (name: string, bytes: Uint8Array) => ({
  name,
  mimeType: name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
  buffer: Buffer.from(bytes),
})

async function fits(page: Page, width: number) {
  const scrolls = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(scrolls).toBeLessThanOrEqual(width)
}

test('an editor adds a photo and a document, and other members see them', async ({
  page,
  browser,
}) => {
  await signInAs(page, 'editor')

  await test.step('from the person page, which has none yet', async () => {
    await page.goto(pageOf(SILAS))
    await section(page).getByRole('link', { name: 'Add photos or documents' }).click()
    await expect(heading(page, 'Add photos or documents')).toBeVisible()
    await expectAccessible(page)
  })

  const mill = page.getByRole('group', { name: 'mill.jpg' })
  await test.step('choosing files and saying what they are', async () => {
    await page
      .getByLabel('Choose photos or PDFs')
      .setInputFiles([file('mill.jpg', JPEG), file('letter.pdf', PDF)])
    await mill.getByLabel('Title').fill('Outside the mill')
    await mill.getByRole('button', { name: 'Today' }).click()
    await mill.getByLabel('Who else is in it?').fill('Abel')
    await page.getByRole('option', { name: /^Abel Quillfeather/ }).click()
    await expect(mill.getByRole('button', { name: 'Unlink Abel Quillfeather' })).toBeVisible()
    await page
      .getByRole('group', { name: 'letter.pdf' })
      .getByLabel('Title')
      .fill('Letter from the mill')
    await expectAccessible(page)
    await page.setViewportSize({ width: 360, height: 780 })
    await fits(page, 360)
  })

  await test.step('adding them goes back to the person, with both there', async () => {
    await page.getByRole('button', { name: 'Add 2 files' }).click()
    await expect(heading(page, SILAS)).toBeVisible()
    await expect(page.getByText('1 photo and 1 document added.')).toBeVisible()
    await expect(section(page)).toContainText('Outside the mill')
    await expect(section(page)).toContainText('Letter from the mill')
  })

  await test.step('a viewer sees the photo on the other person linked to it', async () => {
    const context = await browser.newContext()
    const viewer = await context.newPage()
    await signInAs(viewer, 'viewer')
    await viewer.goto(pageOf(ABEL))
    const picture = section(viewer).getByRole('img')
    await picture.scrollIntoViewIfNeeded()
    await expect(picture).toHaveAccessibleName(`Photo of ${ABEL} and ${SILAS}`)
    await expect
      .poll(() => picture.evaluate((image) => (image as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0)
    await expect(section(viewer).getByRole('link', { name: /^Add/ })).toHaveCount(0)
    await expectAccessible(viewer)
    await viewer.setViewportSize({ width: 360, height: 780 })
    await fits(viewer, 360)
    await context.close()
  })

  await test.step('the document opens in a new tab', async () => {
    const opened = page.waitForEvent('popup')
    // A browser without its own PDF viewer downloads it, so what matters is what was asked for.
    const asked = page
      .context()
      .waitForEvent('request', (request) => /original/.test(request.url()))
    await section(page)
      .getByRole('button', { name: /^Letter from the mill/ })
      .click()
    await opened
    expect((await (await asked).response())?.status()).toBe(200)
  })
})

test('a file that fails to be sent can be tried again', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto(`${pageOf(SILAS)}/photos/new`)
  await page.getByLabel('Choose photos or PDFs').setInputFiles([file('letter.pdf', PDF)])

  let refuse = true
  await page.route('**/api/trees/*/files', (route) =>
    refuse ? route.abort('connectionfailed') : route.continue(),
  )
  await page.getByRole('button', { name: 'Add 1 file' }).click()
  const letter = page.getByRole('group', { name: 'letter.pdf' })
  await expect(letter.getByRole('alert')).toContainText('Check your connection')
  await expectAccessible(page)

  refuse = false
  await page.getByRole('button', { name: 'Try 1 file again' }).click()
  await expect(page.getByText('1 document added.')).toBeVisible()
})
