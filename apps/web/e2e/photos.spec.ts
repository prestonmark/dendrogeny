import { checkFile, fileLinksResponseSchema } from '@dendrogeny/domain'
import {
  EXIF_HEADER,
  JPEG,
  PDF,
  heicWith,
  join,
  jpegSegment,
  phoneExif,
} from '@dendrogeny/domain/made-up-files'
import { expect, test, type Page } from '@playwright/test'
import { API_URL, signInAs, TREE, USERS } from './fixtures.ts'

// Photos made ready in a real browser, then uploaded (ADR 0015, #237). Until the upload form
// (#238), they go through a page that only this build has: src/testing/photo-check.ts. Made-up
// pictures, whose location is no one's: 1° north, 2° east.

const TAKEN = '1987:06:05 14:03:02'

/** A made-up photo as a phone saves it: on its side, with where it was taken. */
async function phonePhoto(page: Page, width: number, height: number) {
  const base64 = await page.evaluate(
    async ([w, h]) => {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const context = canvas.getContext('2d')
      if (!context) throw new Error('No canvas')
      context.fillStyle = 'rgb(0, 0, 255)'
      context.fillRect(0, 0, w, h)
      // Red in the bottom left as stored, which is the top left once it's turned.
      context.fillStyle = 'rgb(255, 0, 0)'
      context.fillRect(0, h / 2, w / 2, h / 2)
      const blob = await new Promise<Blob | null>((done) => {
        canvas.toBlob(done, 'image/jpeg', 0.9)
      })
      if (!blob) throw new Error('Not drawn')
      return btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())))
    },
    [width, height] as const,
  )
  const drawn = Uint8Array.from(Buffer.from(base64, 'base64'))
  const exif = join(EXIF_HEADER, phoneExif({ orientation: 6, taken: TAKEN }))
  return join(drawn.subarray(0, 2), jpegSegment(0xe1, exif), drawn.subarray(2))
}

async function choose(page: Page, name: string, bytes: Uint8Array) {
  await page
    .getByLabel('Choose photos or PDFs')
    .setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) })
  const result = page.getByRole('listitem').filter({ hasText: name })
  await expect(result).toHaveAttribute('data-photo-check', 'done')
  return result
}

/** One prepared version: its size in pixels, and the colors of its four quarters. */
function look(page: Page, version: string) {
  return page.locator(`a[data-version="${version}"]`).evaluate(async (link) => {
    const blob = await (await fetch((link as HTMLAnchorElement).href)).blob()
    const picture = await createImageBitmap(blob)
    const canvas = document.createElement('canvas')
    const { width, height } = picture
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No canvas')
    context.drawImage(picture, 0, 0)
    const colorAt = (x: number, y: number) => {
      const [red = 0, green = 0, blue = 0] = context.getImageData(x * width, y * height, 1, 1).data
      if (red > 200 && green > 200 && blue > 200) return 'white'
      return red > blue ? 'red' : 'blue'
    }
    return {
      width,
      height,
      quarters: [
        colorAt(0.25, 0.25),
        colorAt(0.75, 0.25),
        colorAt(0.25, 0.75),
        colorAt(0.75, 0.75),
      ],
    }
  })
}

test.beforeEach(async ({ page }) => {
  await signInAs(page, 'editor')
  await page.goto(`/photo-check.html?tree=${TREE.treeId}`)
})

test('a photo is uploaded without its location, and its picture is unchanged', async ({
  page,
  request,
}) => {
  const photo = await phonePhoto(page, 3000, 2000)
  expect(checkFile(photo)).toEqual({ ok: false, problem: 'hidden_details' })
  const result = await choose(page, 'mill.jpg', photo)
  await expect(result).toContainText('5 June 1987')

  await test.step('the smaller versions are drawn the right way up', async () => {
    const quarters = ['red', 'blue', 'blue', 'blue']
    expect(await look(page, 'original')).toEqual({ width: 2000, height: 3000, quarters })
    expect(await look(page, 'preview')).toEqual({ width: 1365, height: 2048, quarters })
    expect(await look(page, 'small')).toEqual({ width: 267, height: 400, quarters })
  })

  await result.getByRole('button', { name: 'Upload' }).click()
  const uploaded = result.locator('[data-file-id]')
  await expect(uploaded).toBeVisible()
  const fileId = (await uploaded.getAttribute('data-file-id')) ?? ''

  await test.step('another member gets it without the location', async () => {
    const answer = await request.post(`${API_URL}/api/trees/${TREE.treeId}/file-links`, {
      headers: { 'x-test-user': USERS.viewer },
      data: { files: [{ fileId, version: 'original' }] },
    })
    expect(answer.status()).toBe(200)
    const { links } = fileLinksResponseSchema.parse(await answer.json())
    const stored = new Uint8Array(await (await request.get(links[0]?.url ?? '')).body())
    expect(checkFile(stored)).toEqual({ ok: true, format: 'jpeg', width: 3000, height: 2000 })
    // All that follows the details is the picture, byte for byte. The last header is its own:
    // the details have a small picture in them, with one too.
    const picture = (bytes: Uint8Array) =>
      Buffer.from(bytes.subarray(Buffer.from(bytes).lastIndexOf(Buffer.from('JFIF\0'))))
    expect(picture(stored).length).toBeGreaterThan(10_000)
    expect(picture(stored).equals(picture(photo))).toBe(true)
  })
})

test('a small photo is never made larger, and its clear parts become white', async ({ page }) => {
  await choose(page, 'plain.jpg', JPEG)
  expect(await look(page, 'preview')).toMatchObject({ width: 3, height: 2 })

  await page.reload()
  const clear = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 40
    canvas.height = 20
    return canvas.toDataURL('image/png').split(',')[1] ?? ''
  })
  await choose(page, 'clear.png', Buffer.from(clear, 'base64'))
  const quarters = ['white', 'white', 'white', 'white']
  expect(await look(page, 'small')).toEqual({ width: 40, height: 20, quarters })
})

test("a photo keeps a phone's bright colors in its smaller versions", async ({ page }) => {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1000
    canvas.height = 1000
    const context = canvas.getContext('2d', { colorSpace: 'display-p3' })
    if (!context) throw new Error('No canvas')
    context.fillStyle = 'color(display-p3 1 0 0)'
    context.fillRect(0, 0, 1000, 1000)
    return canvas.toDataURL('image/jpeg').split(',')[1] ?? ''
  })
  await choose(page, 'red.jpg', Buffer.from(base64, 'base64'))
  const color = await page.locator('a[data-version="small"]').evaluate(async (link) => {
    const blob = await (await fetch((link as HTMLAnchorElement).href)).blob()
    const context = document.createElement('canvas').getContext('2d', { colorSpace: 'display-p3' })
    context?.drawImage(await createImageBitmap(blob), 0, 0)
    return [...(context?.getImageData(100, 100, 1, 1).data ?? [])]
  })
  // Drawn in a web page's usual colors, this red becomes about 234, 51, 35.
  expect(color[0]).toBeGreaterThan(250)
  expect(color[1]).toBeLessThan(10)
  expect(color[2]).toBeLessThan(10)
})

test('a HEIC photo this browser cannot open is refused, saying what to do', async ({ page }) => {
  const result = await choose(page, 'IMG_0001.HEIC', heicWith(phoneExif({ taken: TAKEN })))
  await expect(result).toContainText('JPEG')
  await expect(result.getByRole('button', { name: 'Upload' })).toHaveCount(0)
})

test('a PDF is uploaded as it is', async ({ page }) => {
  const result = await choose(page, 'letter.pdf', PDF)
  await result.getByRole('button', { name: 'Upload' }).click()
  await expect(result.locator('[data-file-id]')).toBeVisible()
})
