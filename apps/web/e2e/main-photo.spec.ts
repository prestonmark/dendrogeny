import { Buffer } from 'node:buffer'
import { expect, test, type Page } from '@playwright/test'
import { emptyTree, expectAccessible, heading, importSample, signInAs, TREE } from './fixtures.ts'

// Choosing a person's main photo (#240), against the real API and storage. Made-up pictures.

const SILAS = 'Silas Quillfeather'
let ids: Map<string, string>
const pageOf = (name: string) => `/trees/${TREE.treeId}/people/${ids.get(name) ?? ''}`

/** A wide photo, blue but for a red square at its right edge, drawn by this browser. */
async function groupPhoto(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 3000
    canvas.height = 2000
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No canvas')
    context.fillStyle = '#0000ff'
    context.fillRect(0, 0, 3000, 2000)
    context.fillStyle = '#ff0000'
    context.fillRect(2000, 500, 1000, 1000)
    return canvas.toDataURL('image/jpeg').split(',')[1] ?? ''
  })
  return Buffer.from(base64, 'base64')
}

test.beforeEach(async ({ request, page }) => {
  await emptyTree(request)
  ids = await importSample(request)
  await signInAs(page, 'editor')
  await page.goto(`${pageOf(SILAS)}/photos/new`)
  await page
    .getByLabel('Choose photos or PDFs')
    .setInputFiles({ name: 'fair.jpg', mimeType: 'image/jpeg', buffer: await groupPhoto(page) })
  await page.getByRole('group', { name: 'fair.jpg' }).getByLabel('Title').fill('At the fair')
  await page.getByRole('button', { name: 'Add 1 file' }).click()
  await expect(page.getByText('1 photo added.')).toBeVisible()
})

const mainPhoto = (page: Page) => page.getByRole('img', { name: `Main photo of ${SILAS}` })

/** The size of the main photo shown, and whether its middle is the red square, once it has loaded. */
const look = (page: Page) =>
  mainPhoto(page).evaluate(async (image) => {
    const { src, naturalWidth } = image as HTMLImageElement
    if (naturalWidth === 0) return undefined
    const picture = await createImageBitmap(await (await fetch(src)).blob())
    const canvas = document.createElement('canvas')
    canvas.width = picture.width
    canvas.height = picture.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No canvas')
    context.drawImage(picture, 0, 0)
    const middle = context.getImageData(picture.width / 2, picture.height / 2, 1, 1).data
    return { width: picture.width, height: picture.height, red: (middle[0] ?? 0) > 200 }
  })

async function fits(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
}

test('an editor crops a face by keyboard, and everyone sees it', async ({ page, browser }) => {
  await page.getByRole('link', { name: 'Choose a main photo' }).click()
  await expect(heading(page, 'Main photo')).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('list', { name: 'Their photos' }).getByRole('link').click()

  const square = page.getByRole('application', { name: 'The part to use' })
  await test.step('the square moves and changes size', async () => {
    await expect(square).toBeVisible()
    await expectAccessible(page)
    await square.focus()
    for (let times = 0; times < 20; times += 1) await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('-')
    const [frame, photo] = [await square.boundingBox(), await square.locator('..').boundingBox()]
    if (!frame || !photo) throw new Error('Nothing to measure')
    expect(frame.x + frame.width).toBeLessThanOrEqual(photo.x + photo.width + 1)
    expect(frame.x).toBeGreaterThan(photo.x + photo.width / 2)
  })

  await test.step('it fits a 360 pixel wide screen', async () => {
    const before = page.viewportSize()
    await page.setViewportSize({ width: 360, height: 780 })
    await fits(page, 360)
    if (before) await page.setViewportSize(before)
  })

  await test.step('saving shows what was in the square', async () => {
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(heading(page, SILAS)).toBeVisible()
    await expect(page.getByText('The main photo is saved.')).toBeVisible()
    await expect.poll(() => look(page)).toEqual({ width: 400, height: 400, red: true })
    await expectAccessible(page)
  })

  await test.step('a viewer sees it in search, and on the page', async () => {
    const context = await browser.newContext()
    const viewer = await context.newPage()
    await signInAs(viewer, 'viewer')
    await viewer.goto(`/trees/${TREE.treeId}`)
    await viewer.getByRole('combobox', { name: 'Search people' }).fill('Silas')
    const match = viewer.getByRole('option', { name: new RegExp(`^${SILAS}`) }).first()
    await expect
      .poll(() =>
        match.locator('img').evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBe(400)
    await expectAccessible(viewer)
    await match.click()
    await expect(mainPhoto(viewer)).toBeVisible()
    await expect(viewer.getByRole('link', { name: /main photo/ })).toHaveCount(0)
    await viewer.setViewportSize({ width: 360, height: 780 })
    await fits(viewer, 360)
    await context.close()
  })
})

test('it can be dragged, outlives the photo it came from, and can be removed', async ({ page }) => {
  await test.step('from the photo’s own page, dragging the square', async () => {
    await page.getByRole('link', { name: /At the fair/ }).click()
    await page.getByRole('link', { name: `Use as main photo of ${SILAS}` }).click()
    const square = page.getByRole('application', { name: 'The part to use' })
    await square.scrollIntoViewIfNeeded()
    const [frame, photo] = [await square.boundingBox(), await square.locator('..').boundingBox()]
    if (!frame || !photo) throw new Error('Nothing to measure')
    await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2)
    await page.mouse.down()
    await page.mouse.move(photo.x + photo.width, frame.y + frame.height / 2, { steps: 5 })
    await page.mouse.up()
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('The main photo is saved.')).toBeVisible()
    await expect.poll(() => look(page)).toMatchObject({ red: true })
  })

  await test.step('deleting that photo says it stays, and it does', async () => {
    await page.getByRole('link', { name: /At the fair/ }).click()
    await page.getByRole('button', { name: 'Delete' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete this photo?' })
    await expect(dialog).toContainText(`The main photo of ${SILAS} stays.`)
    await dialog.getByRole('button', { name: 'Delete the photo' }).click()
    await expect(page.getByText('The photo is deleted.')).toBeVisible()
    await expect(mainPhoto(page)).toBeVisible()
  })

  await test.step('removing it', async () => {
    await page.getByRole('link', { name: 'Change or remove the main photo' }).click()
    await page.getByRole('button', { name: 'Remove the main photo' }).click()
    const dialog = page.getByRole('dialog', { name: 'Remove the main photo?' })
    await expectAccessible(page)
    await dialog.getByRole('button', { name: 'Remove the main photo' }).click()
    await expect(page.getByText('The main photo is removed.')).toBeVisible()
    await expect(mainPhoto(page)).toHaveCount(0)
  })
})
