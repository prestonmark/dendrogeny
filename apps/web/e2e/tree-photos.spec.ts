import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  emptyTree,
  expectAccessible,
  importSample,
  signInAs,
  TREE,
  treeAtRest,
} from './fixtures.ts'

// Main photos in the tree's boxes, in print and in the saved image (#241), against the real API
// and storage. Made-up pictures.

const SILAS = 'Silas Quillfeather'
let ids: Map<string, string>

/** A plain red photo, drawn by this browser. */
async function redPhoto(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 600
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No canvas')
    context.fillStyle = '#ff0000'
    context.fillRect(0, 0, 900, 600)
    return canvas.toDataURL('image/jpeg').split(',')[1] ?? ''
  })
  return Buffer.from(base64, 'base64')
}

test.beforeEach(async ({ request, page }) => {
  await emptyTree(request)
  ids = await importSample(request)
  await signInAs(page, 'editor')
  await page.goto(`/trees/${TREE.treeId}/people/${ids.get(SILAS) ?? ''}/photos/new`)
  await page
    .getByLabel('Choose photos or PDFs')
    .setInputFiles({ name: 'fair.jpg', mimeType: 'image/jpeg', buffer: await redPhoto(page) })
  await page.getByRole('button', { name: 'Add 1 file' }).click()
  await expect(page.getByText('1 photo added.')).toBeVisible()
  await page.getByRole('link', { name: 'Choose a main photo' }).click()
  await page.getByRole('list', { name: 'Their photos' }).getByRole('link').click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('The main photo is saved.')).toBeVisible()
  await page.goto(`/trees/${TREE.treeId}?person=${ids.get(SILAS) ?? ''}`)
})

/** Whether what the page draws in the middle of something is red. */
async function isRed(page: Page, what: Locator) {
  const shot = (await what.screenshot()).toString('base64')
  return page.evaluate(async (png) => {
    const bytes = Uint8Array.from(atob(png), (each) => each.charCodeAt(0))
    const picture = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = picture.width
    canvas.height = picture.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No canvas')
    context.drawImage(picture, 0, 0)
    const [r = 0, g = 0, b = 0] = context.getImageData(
      picture.width / 2,
      picture.height / 2,
      1,
      1,
    ).data
    return r > 200 && g < 60 && b < 60
  }, shot)
}

test('the tree shows main photos on screen, in print and in the saved image (#241)', async ({
  page,
}, testInfo) => {
  const tree = page.getByRole('group', { name: `Family tree centered on ${SILAS}` })
  const silas = tree.getByRole('button', { name: new RegExp(`^${SILAS}`) }).first()
  const printed = page.locator('[data-print-tree] svg')
  const panel = page.getByRole('group', { name: 'Tree options' })

  await test.step('in his box, and in no one else’s', async () => {
    await treeAtRest(page)
    await expect(silas.locator('image')).toBeVisible()
    await expect.poll(() => isRed(page, silas.locator('image'))).toBe(true)
    // He married his cousin, so he's shown twice.
    await expect(tree.locator('image')).toHaveCount(2)
    await expect(tree.getByRole('button', { name: new RegExp(`^${SILAS}`) })).toHaveCount(2)
    await page.getByRole('button', { name: 'Options' }).click()
    await expectAccessible(page)
  })

  await test.step('in print, drawn on the page', async () => {
    await page.emulateMedia({ media: 'print' })
    await expect(printed.locator('image').first()).toBeVisible()
    await expect.poll(() => isRed(page, printed.locator('image').first())).toBe(true)
    expect((await page.pdf()).toString('latin1')).toMatch(/\/Subtype\s*\/Image/)
    await page.emulateMedia({ media: 'screen' })
  })

  await test.step('in the saved image, which opens on its own, offline', async () => {
    const downloading = page.waitForEvent('download')
    await panel.getByRole('button', { name: 'Save as image' }).click()
    const file = testInfo.outputPath('family-tree.svg')
    await (await downloading).saveAs(file)
    expect(await readFile(file, 'utf8')).not.toContain('X-Amz-Signature')

    const image = await page.context().newPage()
    await page.context().setOffline(true)
    await image.goto(pathToFileURL(file).href)
    await expect.poll(() => isRed(page, image.locator('image').first())).toBe(true)
    await page.context().setOffline(false)
    await image.close()
  })

  await test.step('until they are turned off, which is remembered', async () => {
    const show = panel.getByRole('checkbox', { name: 'Show photos' })
    await expect(show).toBeChecked()
    await show.uncheck()
    await expect(page.locator('svg image')).toHaveCount(0)
    await page.reload()
    await expect(silas).toBeVisible()
    await page.getByRole('button', { name: 'Options' }).click()
    await expect(show).not.toBeChecked()
    await expect(page.locator('svg image')).toHaveCount(0)
    await show.check()
    await expect(silas.locator('image')).toBeVisible()
  })

  await test.step('the page still fits a 360 pixel wide screen', async () => {
    await page.setViewportSize({ width: 360, height: 780 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  })
})
