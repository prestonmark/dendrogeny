import { checkFile, parseDate, writePhotoDetails } from '@dendrogeny/domain'
import {
  EXIF_HEADER,
  JPEG,
  JPEG_WITH_LOCATION,
  PDF,
  PNG,
  ascii,
  heicWith,
  join,
  jpegSegment,
  jpegWith,
  phoneExif,
} from '@dendrogeny/domain/made-up-files'
import { describe, expect, it, vi } from 'vitest'
import {
  FILE_ACCEPT,
  fitWithin,
  prepareCrop,
  prepareFile,
  type OpenPicture,
  type Picture,
} from './prepare.ts'

// Getting a file ready before it leaves the device (ADR 0015, #237). jsdom draws no pictures, so
// a fake stands in for the browser's here; e2e/photos.spec.ts uses a real browser's.

const TAKEN = '1987:06:05 14:03:02'
const exif = (details: Uint8Array) => jpegSegment(0xe1, join(EXIF_HEADER, details))
const PHONE_JPEG = jpegWith(exif(phoneExif({ orientation: 6, taken: TAKEN })))
const HEIC = heicWith(phoneExif({ orientation: 6, taken: TAKEN }))

const fileOf = (bytes: Uint8Array<ArrayBuffer>, name = 'The mill, May.jpg') =>
  new File([bytes], name)
const bytesOf = async (blob: Blob | undefined) => blob && new Uint8Array(await blob.arrayBuffer())

/** A browser that opens anything, and draws the made-up JPEG at every size. */
function fakeBrowser(details: Partial<Picture> = {}) {
  const picture = {
    width: 3000,
    height: 4000,
    draw: () => Promise.resolve(new Blob([JPEG])),
    close: vi.fn<Picture['close']>(),
    ...details,
  }
  const open = vi.fn<OpenPicture>(() => Promise.resolve(picture))
  return { open, picture }
}
const opensNothing: OpenPicture = () => Promise.resolve(undefined)

async function prepared(file: Blob, open: OpenPicture = fakeBrowser().open) {
  const result = await prepareFile(file, open)
  if (!result.ok) throw new Error(`Not prepared: ${result.reason}`)
  return result
}

describe('a photo', () => {
  it('loses its hidden details, and keeps its picture, which way up and date', async () => {
    const { versions, ...about } = await prepared(fileOf(PHONE_JPEG))
    expect(about).toEqual({
      ok: true,
      format: 'jpeg',
      width: 3000,
      height: 4000,
      // Offered as the photo's date.
      date: parseDate('5 JUN 1987').date,
    })
    expect(await bytesOf(versions.original)).toEqual(
      jpegWith(exif(writePhotoDetails({ orientation: 6, taken: TAKEN }))),
    )
    expect(versions.original.type).toBe('image/jpeg')
  })

  it('has no date when the file gives none', async () => {
    expect(await prepared(fileOf(JPEG_WITH_LOCATION))).not.toHaveProperty('date')
  })

  it("isn't sent with its file's name, which can say who is in it", async () => {
    for (const bytes of [JPEG, PDF]) {
      const { versions } = await prepared(fileOf(bytes))
      expect(versions.original).not.toBeInstanceOf(File)
    }
  })

  it('has a preview and a small version drawn, from the cleaned file', async () => {
    const draw = vi.fn<Picture['draw']>(() => Promise.resolve(new Blob([JPEG])))
    const { open, picture } = fakeBrowser({ draw })
    const { versions } = await prepared(fileOf(PNG), open)
    expect(draw.mock.calls.map(([pixels]) => pixels)).toEqual([2048, 400])
    expect(versions.preview?.type).toBe('image/jpeg')
    expect(versions.small?.type).toBe('image/jpeg')
    expect(await bytesOf(open.mock.calls[0]?.[0])).toEqual(await bytesOf(versions.original))
    expect(picture.close).toHaveBeenCalledTimes(1)
  })

  it('has smaller versions with no hidden details, even if the browser writes some', async () => {
    const { open } = fakeBrowser({ draw: () => Promise.resolve(new Blob([JPEG_WITH_LOCATION])) })
    const { versions } = await prepared(fileOf(JPEG), open)
    expect(await bytesOf(versions.preview)).toEqual(JPEG)
    expect(await bytesOf(versions.small)).toEqual(JPEG)
  })

  it('has a preview drawn again more plainly when it is too large to send', async () => {
    /** The made-up JPEG, made larger by a part it may hold. */
    const large = jpegWith(
      ...Array.from({ length: 80 }, () =>
        jpegSegment(0xe2, join(ascii('ICC_PROFILE\0'), new Uint8Array(65_000))),
      ),
    )
    const qualities: number[] = []
    const draw: Picture['draw'] = (_, quality) => {
      qualities.push(quality)
      return Promise.resolve(new Blob([qualities.length === 1 ? large : JPEG]))
    }
    const { versions } = await prepared(fileOf(JPEG), fakeBrowser({ draw }).open)
    expect(versions.preview?.size).toBe(JPEG.length)
    expect(qualities[1]).toBeLessThan(qualities[0] ?? 0)
  })
})

describe('a HEIC photo', () => {
  it('can be chosen everywhere, so a browser that cannot open it can say what to do', () => {
    expect(FILE_ACCEPT.split(',')).toEqual(expect.arrayContaining(['image/heic', '.heic']))
  })

  it("becomes a JPEG of the same size where the browser can open it, keeping when it's from", async () => {
    // Safari writes details of its own when it draws one.
    const draw = vi.fn<Picture['draw']>(() =>
      Promise.resolve(new Blob([jpegWith(exif(phoneExif({ orientation: 1 })))])),
    )
    const { open } = fakeBrowser({ draw })
    const { versions, ...about } = await prepared(fileOf(HEIC, 'IMG_0001.HEIC'), open)
    expect(about).toMatchObject({ format: 'jpeg', date: parseDate('5 JUN 1987').date })
    expect(draw.mock.calls[0]?.[0]).toBeUndefined()
    // It's drawn the right way up, so it no longer needs turning.
    expect(await bytesOf(versions.original)).toEqual(
      jpegWith(exif(writePhotoDetails({ orientation: 1, taken: TAKEN }))),
    )
  })

  it('is refused where the browser cannot open it', async () => {
    expect(await prepareFile(fileOf(HEIC), opensNothing)).toEqual({ ok: false, reason: 'heic' })
  })

  it('is refused where the browser cannot draw it, as when it has too many pixels', async () => {
    const { open, picture } = fakeBrowser({ draw: () => Promise.resolve(undefined) })
    expect(await prepareFile(fileOf(HEIC), open)).toEqual({ ok: false, reason: 'heic' })
    expect(picture.close).toHaveBeenCalledTimes(1)
  })
})

describe('a PDF', () => {
  it('is sent as it is, with no smaller versions', async () => {
    const { open } = fakeBrowser()
    const { versions, ...about } = await prepared(fileOf(PDF), open)
    expect(about).toEqual({ ok: true, format: 'pdf' })
    expect(Object.keys(versions)).toEqual(['original'])
    expect(versions.original.type).toBe('application/pdf')
    expect(await bytesOf(versions.original)).toEqual(PDF)
    expect(open).not.toHaveBeenCalled()
  })
})

describe('what is refused', () => {
  it.each([
    ['text', ascii('Near the mill')],
    ['nothing', new Uint8Array()],
    ['a photo cut short', JPEG.subarray(0, -10)],
  ])('%s', async (_, bytes) => {
    expect(await prepareFile(fileOf(bytes), fakeBrowser().open)).toEqual({
      ok: false,
      reason: 'not_supported',
    })
  })

  it('a photo the browser cannot open or draw', async () => {
    const damaged = { ok: false, reason: 'damaged' }
    expect(await prepareFile(fileOf(JPEG), opensNothing)).toEqual(damaged)
    const { open, picture } = fakeBrowser({ draw: () => Promise.resolve(undefined) })
    expect(await prepareFile(fileOf(JPEG), open)).toEqual(damaged)
    expect(picture.close).toHaveBeenCalledTimes(1)
  })

  it('a file over 25 MB, once its hidden details have gone', async () => {
    const clip = new Uint8Array(25_000_000)
    const { versions } = await prepared(fileOf(join(JPEG, clip.subarray(0, 0))))
    expect(versions.original.size).toBe(JPEG.length)
    // A motion clip after a photo doesn't count, as it isn't sent.
    const withClip = new File([JPEG, clip], 'moving.jpg')
    expect((await prepared(withClip)).versions.original.size).toBe(JPEG.length)
    expect(await prepareFile(new File([PDF, clip], 'book.pdf'), opensNothing)).toEqual({
      ok: false,
      reason: 'too_large',
    })
  })

  it('a file far too large to read, without reading it', async () => {
    const file = fileOf(JPEG)
    Object.defineProperty(file, 'size', { value: 200_000_001 })
    const read = vi.spyOn(file, 'arrayBuffer')
    expect(await prepareFile(file, opensNothing)).toEqual({ ok: false, reason: 'too_large' })
    expect(read).not.toHaveBeenCalled()
  })
})

describe('fitWithin', () => {
  it.each([
    ['a wide one', [4000, 3000], [2048, 1536]],
    ['a tall one', [3000, 4000], [1536, 2048]],
    ['a very thin one, to at least a pixel', [10_000, 1], [2048, 1]],
    ['one already small enough, as it is', [640, 480], [640, 480]],
  ])('makes %s', (_, [width = 0, height = 0], [fitWidth, fitHeight]) => {
    expect(fitWithin({ width, height }, 2048)).toEqual({ width: fitWidth, height: fitHeight })
  })
})

it('gives versions the API accepts', async () => {
  const { versions } = await prepared(fileOf(PHONE_JPEG))
  for (const version of [versions.original, versions.preview, versions.small]) {
    expect(checkFile((await bytesOf(version)) ?? new Uint8Array())).toMatchObject({ ok: true })
  }
})

// Cutting a main photo from one already in the tree (#240).
describe('prepareCrop', () => {
  const PHOTO = { width: 3000, height: 4000 }
  const crop = { x: 600, y: 300, size: 900 }
  const draw = () => vi.fn<Picture['draw']>(() => Promise.resolve(new Blob([JPEG_WITH_LOCATION])))

  it('draws the square at most 400 pixels across, as one small picture for every version', async () => {
    const { open, picture } = fakeBrowser({ draw: draw() })
    const made = await prepareCrop(new Blob([JPEG]), crop, PHOTO, open)
    if (!made) throw new Error('Nothing was made')
    expect(picture.draw).toHaveBeenCalledExactlyOnceWith(400, expect.any(Number), crop)
    // Without what a browser may write in it.
    expect(await bytesOf(made.versions.original)).toEqual(JPEG)
    expect(made.versions.preview).toBe(made.versions.original)
    expect(made.versions.small).toBe(made.versions.original)
    expect(made.format).toBe('jpeg')
    expect(picture.close).toHaveBeenCalledTimes(1)
  })

  it('finds the same square in a smaller version of the photo', async () => {
    const { open, picture } = fakeBrowser({ width: 1500, height: 2000, draw: draw() })
    await prepareCrop(new Blob([JPEG]), crop, PHOTO, open)
    expect(picture.draw).toHaveBeenCalledWith(400, expect.any(Number), {
      x: 300,
      y: 150,
      size: 450,
    })
  })

  it('gives nothing when the browser cannot open or draw it', async () => {
    expect(await prepareCrop(new Blob([JPEG]), crop, PHOTO, opensNothing)).toBeUndefined()
    const { open } = fakeBrowser({ draw: () => Promise.resolve(undefined) })
    expect(await prepareCrop(new Blob([JPEG]), crop, PHOTO, open)).toBeUndefined()
  })
})
