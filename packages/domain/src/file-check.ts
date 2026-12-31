import type { FileProblem } from './files.ts'
import { isAllowedDetails } from './photo-details.ts'
import type { MediaFormat } from './records.ts'

/*
 * What a file really is, by what it holds rather than its name, and whether a photo holds
 * anything but its picture and the details it may keep (ADR 0015). It goes by a list of what's
 * allowed: a phone can record a location in several places, some of them its maker's own.
 *
 * It follows a file's parts from start to end but doesn't draw the picture, so a photo that
 * passes can still have a damaged picture. A PDF is only recognized: it's kept as it is.
 */

export type CheckedFile =
  | {
      ok: true
      format: Exclude<MediaFormat, 'pdf'>
      /** In pixels as stored, before it's turned the right way up. */
      width: number
      height: number
    }
  | { ok: true; format: 'pdf' }
  | { ok: false; problem: Extract<FileProblem, 'not_supported' | 'hidden_details'> }

/** A photo's size, and whether it holds anything it may not. */
interface Photo {
  width: number
  height: number
  hidden: boolean
}

/** PDF readers look for the start of the file this far in. */
const PDF_START = 1024

const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n'

export function checkFile(bytes: Uint8Array): CheckedFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const reader = photoReader(bytes)
  if (!reader) {
    return textAt(bytes, 0, PDF_START).includes('%PDF-')
      ? { ok: true, format: 'pdf' }
      : { ok: false, problem: 'not_supported' }
  }
  const photo = reader.read(bytes, view)
  if (!photo || photo.width === 0 || photo.height === 0) {
    return { ok: false, problem: 'not_supported' }
  }
  if (photo.hidden) return { ok: false, problem: 'hidden_details' }
  return { ok: true, format: reader.format, width: photo.width, height: photo.height }
}

function photoReader(bytes: Uint8Array) {
  if (textAt(bytes, 0, 3) === '\xff\xd8\xff') return { format: 'jpeg', read: readJpeg } as const
  if (textAt(bytes, 0, 8) === PNG_SIGNATURE) return { format: 'png', read: readPng } as const
  if (textAt(bytes, 0, 4) === 'RIFF' && textAt(bytes, 8, 4) === 'WEBP') {
    return { format: 'webp', read: readWebp } as const
  }
  return undefined
}

/** Bytes as text, one character a byte, or as many as there are. */
function textAt(bytes: Uint8Array, at: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + length))
}

// JPEG: segments, each a marker (FF and a number) and its length, with the picture's own data
// after each "start of scan".

const START_OF_SCAN = 0xda
const END_OF_IMAGE = 0xd9
const DEFINE_HUFFMAN = 0xc4
const DEFINE_ARITHMETIC = 0xcc
const RESERVED = 0xc8

/** Quantization tables and the restart interval, which the picture is drawn with. */
const DRAWN_WITH = new Set([DEFINE_HUFFMAN, DEFINE_ARITHMETIC, 0xdb, 0xdd])

/** Whether the marker starts a picture and gives its size. */
const isFrame = (marker: number) =>
  marker >= 0xc0 &&
  marker <= 0xcf &&
  marker !== DEFINE_HUFFMAN &&
  marker !== DEFINE_ARITHMETIC &&
  marker !== RESERVED

function readJpeg(bytes: Uint8Array, view: DataView): Photo | undefined {
  let size: { width: number; height: number } | undefined
  let scanned = false
  let hidden = false
  let at = 2
  for (;;) {
    if (bytes[at] !== 0xff) return undefined
    // Any number of FF bytes may come before a marker.
    while (bytes[at + 1] === 0xff) at += 1
    const marker = bytes[at + 1]
    if (marker === undefined) return undefined
    at += 2
    if (marker === END_OF_IMAGE) {
      return size && scanned ? { ...size, hidden: hidden || at < bytes.length } : undefined
    }
    if (at + 2 > bytes.length) return undefined
    const end = at + view.getUint16(at)
    if (end < at + 2 || end > bytes.length) return undefined
    const payload = bytes.subarray(at + 2, end)
    if (isFrame(marker)) {
      if (payload.length < 5) return undefined
      size = { height: view.getUint16(at + 3), width: view.getUint16(at + 5) }
    } else if (marker !== START_OF_SCAN && !isAllowedSegment(marker, payload)) {
      hidden = true
    }
    at = end
    if (marker === START_OF_SCAN) {
      scanned = true
      at = endOfScan(bytes, at)
    }
  }
}

function isAllowedSegment(marker: number, payload: Uint8Array): boolean {
  if (DRAWN_WITH.has(marker)) return true
  switch (marker) {
    // The JFIF header, unless it holds a small picture too.
    case 0xe0:
      return payload.length === 14 && textAt(payload, 0, 5) === 'JFIF\0'
    case 0xe1:
      return textAt(payload, 0, 6) === 'Exif\0\0' && isAllowedDetails(payload.subarray(6))
    case 0xe2:
      return textAt(payload, 0, 12) === 'ICC_PROFILE\0'
    // How the colors are stored.
    case 0xee:
      return payload.length === 12 && textAt(payload, 0, 5) === 'Adobe'
    default:
      return false
  }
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

// PNG: chunks, each a length, a name of four letters, what it holds and a checksum.

/** The picture, its colors and, for a moving one, its other pictures. */
const PNG_CHUNKS = new Set(
  'IHDR PLTE IDAT IEND tRNS cHRM gAMA iCCP sBIT sRGB cICP mDCV cLLI acTL fcTL fdAT'.split(' '),
)

function readPng(bytes: Uint8Array, view: DataView): Photo | undefined {
  if (textAt(bytes, 12, 4) !== 'IHDR' || bytes.length < 33) return undefined
  const size = { width: view.getUint32(16), height: view.getUint32(20) }
  let drawn = false
  let hidden = false
  let at = PNG_SIGNATURE.length
  while (at + 12 <= bytes.length) {
    const length = view.getUint32(at)
    const name = textAt(bytes, at + 4, 4)
    const end = at + 12 + length
    if (end > bytes.length) return undefined
    if (name === 'IDAT') drawn = true
    if (name === 'eXIf') {
      if (!isAllowedDetails(bytes.subarray(at + 8, end - 4))) hidden = true
    } else if (!PNG_CHUNKS.has(name)) {
      hidden = true
    }
    at = end
    if (name === 'IEND') {
      // Its end holds nothing.
      return drawn ? { ...size, hidden: hidden || length > 0 || at < bytes.length } : undefined
    }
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

function readWebp(bytes: Uint8Array, view: DataView): Photo | undefined {
  const fileEnd = 8 + view.getUint32(4, true)
  if (fileEnd > bytes.length) return undefined
  const chunks = webpChunks(bytes, view, WEBP_HEADER, fileEnd)
  if (!chunks) return undefined

  let hidden = fileEnd < bytes.length
  const pictures: WebpChunk[] = []
  for (const chunk of chunks) {
    if (chunk.name === 'ANMF') {
      const parts = webpChunks(bytes, view, chunk.start + FRAME_HEADER, chunk.end)
      if (!parts) return undefined
      if (parts.some((part) => !WEBP_PICTURE.has(part.name))) hidden = true
      pictures.push(...parts)
    } else if (chunk.name === 'EXIF') {
      if (!isAllowedDetails(bytes.subarray(chunk.start, chunk.end))) hidden = true
    } else if (WEBP_CHUNKS.has(chunk.name)) {
      pictures.push(chunk)
    } else {
      hidden = true
    }
  }

  const picture = pictures.find(({ name }) => name === 'VP8 ' || name === 'VP8L')
  // A file of several parts gives the whole picture's size first.
  const sized = chunks[0]?.name === 'VP8X' ? chunks[0] : picture
  const size = picture && sized && webpSize(bytes, view, sized)
  return size && { ...size, hidden }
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
