import {
  FILE_VERSION_LIMITS,
  MAX_FILE_BYTES,
  checkFile,
  cleanPhoto,
  dateTaken,
  isHeic,
  readHeicDetails,
  type FileVersion,
  type GenealogicalDate,
  type MediaFormat,
} from '@dendrogeny/domain'
import type { Crop, PhotoSize } from './crop.ts'

/*
 * Getting a photo or PDF ready to upload (ADR 0015, #237), in the browser, so that a photo's
 * location never leaves the device: its hidden details are left out, and a preview and a small
 * version are drawn from it.
 */

/**
 * What a file picker offers. HEIC is among them even where the browser can't open one, so that
 * it can be chosen and the page can say what to do. By their endings too, as Windows doesn't know
 * the type.
 */
export const FILE_ACCEPT =
  'image/jpeg,image/png,image/webp,application/pdf,image/heic,image/heif,.heic,.heif'

/**
 * Why a file can't be added. heic: this browser can't open a HEIC photo. damaged: it's a photo,
 * but the browser can't open or draw it.
 */
export const PREPARE_PROBLEMS = ['not_supported', 'heic', 'damaged', 'too_large'] as const
export type PrepareProblem = (typeof PREPARE_PROBLEMS)[number]

export interface FileVersions {
  original: Blob
  preview?: Blob
  small?: Blob
}

export type PreparedFile = { ok: true; versions: FileVersions } & (
  | { format: 'pdf' }
  | {
      format: Exclude<MediaFormat, 'pdf'>
      /** In pixels, the right way up. */
      width: number
      height: number
      /** When it was taken, to offer as the photo's date. */
      date?: GenealogicalDate
    }
)
export type Preparation = PreparedFile | { ok: false; reason: PrepareProblem }

/** A photo the browser has opened, the right way up. */
export interface Picture {
  width: number
  height: number
  /**
   * Draws it as a JPEG at most this many pixels across and down, or at its own size. Undefined
   * if the browser can't, as when it has too many pixels. Given a square of it, only that.
   */
  draw(maxPixels: number | undefined, quality: number, square?: Crop): Promise<Blob | undefined>
  /** Frees the memory it takes, which can be hundreds of megabytes. */
  close(): void
}

/** Opens a photo, or gives undefined if the browser can't. */
export type OpenPicture = (file: Blob) => Promise<Picture | undefined>

/** A photo's motion clip can be larger than the photo, and isn't sent. Past this, it's not read. */
const MAX_READ_BYTES = 200_000_000

/** How closely a drawn JPEG keeps to the photo, from 1. Lower is smaller. */
const CONVERTED_QUALITY = 0.95
const DRAWN_QUALITIES = [0.85, 0.7, 0.5, 0.3]

/** Reads a file and makes what's uploaded of it. One at a time, as a photo takes a lot of memory. */
export async function prepareFile(
  file: Blob,
  openPicture: OpenPicture = openInBrowser,
): Promise<Preparation> {
  if (file.size > MAX_READ_BYTES) return refused('too_large')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (isHeic(bytes)) return prepareHeic(file, bytes, openPicture)

  const checked = checkFile(bytes)
  if (checked.ok && checked.format === 'pdf') {
    if (bytes.length > MAX_FILE_BYTES) return refused('too_large')
    return { ok: true, format: 'pdf', versions: { original: blobOf(bytes, 'application/pdf') } }
  }

  const photo = cleanPhoto(bytes)
  if (!photo.ok) return refused('not_supported')
  const picture = await openPicture(blobOf(photo.bytes, `image/${photo.format}`))
  if (!picture) return refused('damaged')
  try {
    return await withSmaller(photo, picture)
  } finally {
    picture.close()
  }
}

/** Makes a JPEG of a HEIC photo, if the browser can open it. */
async function prepareHeic(
  file: Blob,
  bytes: Uint8Array,
  openPicture: OpenPicture,
): Promise<Preparation> {
  const picture = await openPicture(file)
  if (!picture) return refused('heic')
  try {
    const drawn = await picture.draw(undefined, CONVERTED_QUALITY)
    // It's drawn the right way up, so only when it was taken is still to be said.
    const photo = drawn && (await cleanBlob(drawn, readHeicDetails(bytes).taken))
    return photo ? await withSmaller(photo, picture) : refused('heic')
  } finally {
    picture.close()
  }
}

/**
 * Cuts a square out of a photo already in the tree, for a main photo (#240). `version` is the
 * photo or its preview, and `photo` the size the square was chosen at. It's small enough to be
 * every version of itself. Undefined if the browser can't open or draw it.
 */
export async function prepareCrop(
  version: Blob,
  crop: Crop,
  photo: PhotoSize,
  openPicture: OpenPicture = openInBrowser,
): Promise<PreparedFile | undefined> {
  const picture = await openPicture(version)
  if (!picture) return undefined
  try {
    const scale = picture.width / photo.width
    const square = { x: crop.x * scale, y: crop.y * scale, size: crop.size * scale }
    const drawn = await drawSmaller(picture, 'small', square)
    if (!drawn) return undefined
    const side = Math.min(FILE_VERSION_LIMITS.small.pixels, Math.max(1, Math.round(square.size)))
    return {
      ok: true,
      format: 'jpeg',
      width: side,
      height: side,
      versions: { original: drawn, preview: drawn, small: drawn },
    }
  } finally {
    picture.close()
  }
}

type Photo = Extract<ReturnType<typeof cleanPhoto>, { ok: true }>

async function withSmaller(photo: Photo, picture: Picture): Promise<Preparation> {
  if (photo.bytes.length > MAX_FILE_BYTES) return refused('too_large')
  const preview = await drawSmaller(picture, 'preview')
  const small = preview && (await drawSmaller(picture, 'small'))
  if (!small) return refused('damaged')
  const { format, taken } = photo
  const date = taken === undefined ? undefined : dateTaken(taken)
  return {
    ok: true,
    format,
    width: picture.width,
    height: picture.height,
    ...(date && { date }),
    versions: { original: blobOf(photo.bytes, `image/${format}`), preview, small },
  }
}

/** A smaller version, drawn more plainly if it would be too large to send. */
async function drawSmaller(
  picture: Picture,
  version: Exclude<FileVersion, 'original'>,
  square?: Crop,
): Promise<Blob | undefined> {
  const limit = FILE_VERSION_LIMITS[version]
  for (const quality of DRAWN_QUALITIES) {
    const drawn = await (square
      ? picture.draw(limit.pixels, quality, square)
      : picture.draw(limit.pixels, quality))
    // Safari writes details of its own in what it draws.
    const cleaned = drawn && (await cleanBlob(drawn))
    if (!cleaned) return undefined
    if (cleaned.bytes.length <= limit.bytes) return blobOf(cleaned.bytes, 'image/jpeg')
  }
  return undefined
}

async function cleanBlob(blob: Blob, taken?: string): Promise<Photo | undefined> {
  const cleaned = cleanPhoto(new Uint8Array(await blob.arrayBuffer()), taken)
  return cleaned.ok ? cleaned : undefined
}

const refused = (reason: PrepareProblem) => ({ ok: false, reason }) as const

/** Bytes to send, without the file's name, which can say who is in a photo. */
const blobOf = (bytes: Uint8Array, type: string) =>
  // They're never in memory shared with another thread, which is all this type rules out.
  new Blob([bytes as Uint8Array<ArrayBuffer>], { type })

/** The largest size no more than this many pixels across or down, never larger than it is. */
export function fitWithin(
  { width, height }: { width: number; height: number },
  maxPixels: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxPixels / Math.max(width, height))
  const fit = (side: number) => Math.max(1, Math.round(side * scale))
  return { width: fit(width), height: fit(height) }
}

const openInBrowser: OpenPicture = async (file) => {
  let bitmap: ImageBitmap
  try {
    // It's turned the right way up as it's opened.
    bitmap = await createImageBitmap(file)
  } catch {
    return undefined
  }
  const { width, height } = bitmap
  return {
    width,
    height,
    async draw(maxPixels, quality, square) {
      const from = square
        ? { x: square.x, y: square.y, width: square.size, height: square.size }
        : { x: 0, y: 0, width, height }
      const size = maxPixels === undefined ? from : fitWithin(from, maxPixels)
      // In the wider range of colors that phones take photos in, or bright ones turn dull.
      const canvas = document.createElement('canvas')
      canvas.width = size.width
      canvas.height = size.height
      const context = canvas.getContext('2d', { colorSpace: 'display-p3' })
      if (!context) return undefined
      // A JPEG has no clear parts, which would turn black.
      context.fillStyle = '#fff'
      context.fillRect(0, 0, size.width, size.height)
      context.imageSmoothingQuality = 'high'
      context.drawImage(
        bitmap,
        from.x,
        from.y,
        from.width,
        from.height,
        0,
        0,
        size.width,
        size.height,
      )
      const drawn = await new Promise<Blob | null>((done) => {
        canvas.toBlob(done, 'image/jpeg', quality)
      })
      // Safari keeps a canvas's memory for a while, unless it's emptied.
      canvas.width = 0
      return drawn ?? undefined
    },
    close() {
      bitmap.close()
    },
  }
}
