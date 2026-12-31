import { bytesOf, joinBytes, textAt } from './bytes.ts'
import { isAllowedDetails } from './photo-details.ts'
import type { MediaFormat } from './records.ts'

/*
 * The parts of a photo's file (ADR 0015): which of them it may hold, for the API's check
 * (file-check.ts) and for the browser to leave the rest out (photo-cleaning.ts). It goes by a list
 * of what's allowed: a phone can record a location in several places, some of them its maker's
 * own.
 *
 * It follows the parts from start to end but doesn't draw the picture, so a photo that's read
 * whole can still have a damaged picture.
 */

export interface PhotoParts {
  format: Exclude<MediaFormat, 'pdf'>
  /** In pixels as stored, before it's turned the right way up. */
  width: number
  height: number
  /** Whether it holds anything it may not. */
  hidden: boolean
  /** The parts it may hold, in order, apart from its EXIF details. */
  allowed: Uint8Array[]
  /** Its EXIF details, whatever they hold, without what a JPEG puts before them. */
  details?: Uint8Array | undefined
}

type Read = Omit<PhotoParts, 'format'> | undefined

/** A photo's parts, or undefined when it isn't a whole JPEG, PNG or WebP. */
export function readPhotoParts(bytes: Uint8Array): PhotoParts | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const reader = photoReader(bytes)
  const photo = reader?.read(bytes, view)
  if (!reader || !photo || photo.width === 0 || photo.height === 0) return undefined
  return { format: reader.format, ...photo }
}

/** Whether a file starts as a JPEG, PNG or WebP does. */
export const startsAsPhoto = (bytes: Uint8Array): boolean => photoReader(bytes) !== undefined

function photoReader(bytes: Uint8Array) {
  if (textAt(bytes, 0, 3) === '\xff\xd8\xff') return { format: 'jpeg', read: readJpeg } as const
  if (textAt(bytes, 0, 8) === PNG_SIGNATURE) return { format: 'png', read: readPng } as const
  if (textAt(bytes, 0, 4) === 'RIFF' && textAt(bytes, 8, 4) === 'WEBP') {
    return { format: 'webp', read: readWebp } as const
  }
  return undefined
}

// JPEG: segments, each a marker (FF and a number) and its length, with the picture's own data
// after each "start of scan".

/** What comes before EXIF details in a JPEG, and before some programs' in a WebP. */
export const EXIF_START = 'Exif\0\0'

const START_OF_SCAN = 0xda
const END_OF_IMAGE = 0xd9
const DEFINE_HUFFMAN = 0xc4
const DEFINE_ARITHMETIC = 0xcc
const RESERVED = 0xc8
/** The JFIF header, and how long it is without a small picture. */
const HEADER = 0xe0
const HEADER_LENGTH = 14

/** Quantization tables and the restart interval, which the picture is drawn with. */
const DRAWN_WITH = new Set([DEFINE_HUFFMAN, DEFINE_ARITHMETIC, 0xdb, 0xdd])

/** Whether the marker starts a picture and gives its size. */
const isFrame = (marker: number) =>
  marker >= 0xc0 &&
  marker <= 0xcf &&
  marker !== DEFINE_HUFFMAN &&
  marker !== DEFINE_ARITHMETIC &&
  marker !== RESERVED

function readJpeg(bytes: Uint8Array, view: DataView): Read {
  let size: { width: number; height: number } | undefined
  let scanned = false
  let hidden = false
  const allowed = [bytes.subarray(0, 2)]
  let details: Uint8Array | undefined
  let at = 2
  for (;;) {
    if (bytes[at] !== 0xff) return undefined
    // Any number of FF bytes may come before a marker.
    while (bytes[at + 1] === 0xff) at += 1
    const marker = bytes[at + 1]
    if (marker === undefined) return undefined
    at += 2
    if (marker === END_OF_IMAGE) {
      if (!size || !scanned) return undefined
      allowed.push(bytes.subarray(at - 2, at))
      return { ...size, hidden: hidden || at < bytes.length, allowed, details }
    }
    if (at + 2 > bytes.length) return undefined
    const end = at + view.getUint16(at)
    if (end < at + 2 || end > bytes.length) return undefined
    const payload = bytes.subarray(at + 2, end)
    let part = bytes.subarray(at - 2, end)
    if (isFrame(marker)) {
      if (payload.length < 5) return undefined
      size = { height: view.getUint16(at + 3), width: view.getUint16(at + 5) }
    }
    if (marker === START_OF_SCAN) {
      scanned = true
      at = endOfScan(bytes, end)
      part = bytes.subarray(part.byteOffset - bytes.byteOffset, at)
    } else {
      at = end
    }

    if (marker === 0xe1 && textAt(payload, 0, EXIF_START.length) === EXIF_START) {
      const own = payload.subarray(EXIF_START.length)
      // A second set isn't one the app writes.
      if (details || !isAllowedDetails(own)) hidden = true
      details ??= own
    } else if (isFrame(marker) || marker === START_OF_SCAN || isAllowedSegment(marker, payload)) {
      allowed.push(part)
    } else {
      hidden = true
      if (isHeaderWithPicture(marker, payload)) allowed.push(withoutPicture(payload))
    }
  }
}

function isAllowedSegment(marker: number, payload: Uint8Array): boolean {
  if (DRAWN_WITH.has(marker)) return true
  switch (marker) {
    // The JFIF header, unless it holds a small picture too.
    case HEADER:
      return payload.length === HEADER_LENGTH && textAt(payload, 0, 5) === 'JFIF\0'
    case 0xe2:
      return textAt(payload, 0, 12) === 'ICC_PROFILE\0'
    // How the colors are stored.
    case 0xee:
      return payload.length === 12 && textAt(payload, 0, 5) === 'Adobe'
    default:
      return false
  }
}

const isHeaderWithPicture = (marker: number, payload: Uint8Array) =>
  marker === HEADER && payload.length > HEADER_LENGTH && textAt(payload, 0, 5) === 'JFIF\0'

/** The JFIF header alone, saying that no small picture follows. */
function withoutPicture(payload: Uint8Array): Uint8Array {
  const part = new Uint8Array(4 + HEADER_LENGTH)
  part.set([0xff, HEADER, 0, 2 + HEADER_LENGTH])
  // Its last two bytes are the small picture's width and height.
  part.set(payload.subarray(0, HEADER_LENGTH - 2), 4)
  return part
}

/** Where the picture's data from `at` ends: at the next marker that isn't part of it. */
function endOfScan(bytes: Uint8Array, at: number): number {
  for (;;) {
    at = bytes.indexOf(0xff, at)
    if (at === -1) return bytes.length
    const next = bytes[at + 1]
    // FF 00 stands for the byte FF, and D0 to D7 are restart points.
    if (next !== 0 && !(next !== undefined && next >= 0xd0 && next <= 0xd7)) return at
    at += 2
  }
}

const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n'

// PNG: chunks, each a length, a name of four letters, what it holds and a checksum.

/** The picture, its colors and, for a moving one, its other pictures. */
const PNG_CHUNKS = new Set(
  'IHDR PLTE IDAT IEND tRNS cHRM gAMA iCCP sBIT sRGB cICP mDCV cLLI acTL fcTL fdAT'.split(' '),
)

/** The last chunk, whose length is 0, with its checksum. */
const PNG_END = Uint8Array.of(0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82)

function readPng(bytes: Uint8Array, view: DataView): Read {
  if (textAt(bytes, 12, 4) !== 'IHDR' || bytes.length < 33) return undefined
  const size = { width: view.getUint32(16), height: view.getUint32(20) }
  let drawn = false
  let hidden = false
  const allowed = [bytes.subarray(0, PNG_SIGNATURE.length)]
  let details: Uint8Array | undefined
  let at = PNG_SIGNATURE.length
  while (at + 12 <= bytes.length) {
    const length = view.getUint32(at)
    const name = textAt(bytes, at + 4, 4)
    const end = at + 12 + length
    if (end > bytes.length) return undefined
    if (name === 'IDAT') drawn = true
    if (name === 'IEND') {
      if (!drawn) return undefined
      // Its end holds nothing.
      allowed.push(length > 0 ? PNG_END : bytes.subarray(at, end))
      return { ...size, hidden: hidden || length > 0 || end < bytes.length, allowed, details }
    }
    if (name === 'eXIf') {
      const own = bytes.subarray(at + 8, end - 4)
      if (details || !isAllowedDetails(own)) hidden = true
      details ??= own
    } else if (PNG_CHUNKS.has(name)) {
      allowed.push(bytes.subarray(at, end))
    } else {
      hidden = true
    }
    at = end
  }
  return undefined
}

// WebP: a header with the file's length, then chunks: a name of four letters, a length and what
// it holds, filled to an even length.

/** The picture's own parts, which may also be inside each picture of a moving one. */
const WEBP_PICTURE = new Set(['VP8 ', 'VP8L', 'ALPH'])
const WEBP_CHUNKS = new Set([...WEBP_PICTURE, 'VP8X', 'ANIM', 'ICCP'])
const WEBP_HEADER = 12
/** What comes before the parts of each picture in a moving one: where it goes and for how long. */
const FRAME_HEADER = 16

interface WebpChunk {
  name: string
  /** Where what it holds starts and ends. */
  start: number
  end: number
}

/** The chunks from `at` to `end`, or undefined if they don't fill it exactly. */
function webpChunks(
  bytes: Uint8Array,
  view: DataView,
  at: number,
  end: number,
): WebpChunk[] | undefined {
  const chunks: WebpChunk[] = []
  while (at < end) {
    if (at + 8 > end) return undefined
    const start = at + 8
    const length = view.getUint32(at + 4, true)
    chunks.push({ name: textAt(bytes, at, 4), start, end: start + length })
    at = start + length + (length % 2)
    if (at > end) return undefined
  }
  return chunks
}

function readWebp(bytes: Uint8Array, view: DataView): Read {
  const fileEnd = 8 + view.getUint32(4, true)
  if (fileEnd > bytes.length) return undefined
  const chunks = webpChunks(bytes, view, WEBP_HEADER, fileEnd)
  if (!chunks) return undefined

  let hidden = fileEnd < bytes.length
  const allowed = [bytes.subarray(0, WEBP_HEADER)]
  let details: Uint8Array | undefined
  const pictures: WebpChunk[] = []
  /** The whole chunk, filled to an even length. */
  const whole = ({ start, end }: WebpChunk) => bytes.subarray(start - 8, end + ((end - start) % 2))
  for (const chunk of chunks) {
    if (chunk.name === 'ANMF') {
      const parts = webpChunks(bytes, view, chunk.start + FRAME_HEADER, chunk.end)
      if (!parts) return undefined
      const own = parts.filter((part) => WEBP_PICTURE.has(part.name))
      pictures.push(...own)
      if (own.length === parts.length) {
        allowed.push(whole(chunk))
      } else {
        hidden = true
        const header = bytes.subarray(chunk.start, chunk.start + FRAME_HEADER)
        allowed.push(webpChunk('ANMF', joinBytes([header, ...own.map(whole)])))
      }
    } else if (chunk.name === 'EXIF') {
      const own = bytes.subarray(chunk.start, chunk.end)
      if (details || !isAllowedDetails(own)) hidden = true
      details ??= textAt(own, 0, 6) === EXIF_START ? own.subarray(EXIF_START.length) : own
    } else if (WEBP_CHUNKS.has(chunk.name)) {
      pictures.push(chunk)
      allowed.push(whole(chunk))
    } else {
      hidden = true
    }
  }

  const picture = pictures.find(({ name }) => name === 'VP8 ' || name === 'VP8L')
  // A file of several parts gives the whole picture's size first.
  const sized = chunks[0]?.name === 'VP8X' ? chunks[0] : picture
  const size = picture && sized && webpSize(bytes, view, sized)
  return size && { ...size, hidden, allowed, details }
}

/** One chunk, filled to an even length. */
export function webpChunk(name: string, payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const chunk = new Uint8Array(8 + payload.length + (payload.length % 2))
  chunk.set(bytesOf(name))
  new DataView(chunk.buffer).setUint32(4, payload.length, true)
  chunk.set(payload, 8)
  return chunk
}

function webpSize(bytes: Uint8Array, view: DataView, { name, start, end }: WebpChunk) {
  if (end - start < (name === 'VP8L' ? 5 : 10)) return undefined
  if (name === 'VP8X') {
    const threeBytes = (at: number) => view.getUint16(at, true) + (bytes[at + 2] ?? 0) * 0x10000
    return { width: threeBytes(start + 4) + 1, height: threeBytes(start + 7) + 1 }
  }
  if (name === 'VP8L') {
    if (bytes[start] !== 0x2f) return undefined
    const packed = view.getUint32(start + 1, true)
    return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 }
  }
  if (textAt(bytes, start + 3, 3) !== '\x9d\x01\x2a') return undefined
  return {
    width: view.getUint16(start + 6, true) & 0x3fff,
    height: view.getUint16(start + 8, true) & 0x3fff,
  }
}
