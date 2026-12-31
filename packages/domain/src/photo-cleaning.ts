import { bytesOf, joinBytes, textAt } from './bytes.ts'
import { readPhotoDetails, writePhotoDetails } from './photo-details.ts'
import { EXIF_START, readPhotoParts, webpChunk, type PhotoParts } from './photo-parts.ts'

/*
 * Leaving a photo's hidden details out of its file (ADR 0015, #237), before it leaves the
 * device. The parts a photo may hold are copied as they are, so the picture isn't compressed
 * again. What it said of which way up it is and when it was taken is written afresh.
 */

export type CleanedPhoto =
  | {
      ok: true
      format: PhotoParts['format']
      /** The file, which passes `checkFile`. */
      bytes: Uint8Array
      /** When it was taken, as EXIF writes it. */
      taken?: string
    }
  | { ok: false; problem: 'not_supported' }

/** `knownTaken` is when it was taken, if the file doesn't say. */
export function cleanPhoto(bytes: Uint8Array, knownTaken?: string): CleanedPhoto {
  const photo = readPhotoParts(bytes)
  if (!photo) return { ok: false, problem: 'not_supported' }
  const { format, hidden, allowed } = photo
  const own = photo.details && readPhotoDetails(photo.details)
  const taken = own?.taken ?? knownTaken
  const result = { ok: true, format, ...(taken !== undefined && { taken }) } as const
  if (!hidden && taken === own?.taken) return { ...result, bytes }

  const orientation = own?.orientation ?? 1
  // A photo is taken to be the right way up, so there's no need to say it.
  const details =
    orientation === 1 && taken === undefined
      ? undefined
      : writePhotoDetails({ orientation, ...(taken !== undefined && { taken }) })
  return { ...result, bytes: WRITERS[format](allowed, details) }
}

type Write = (allowed: readonly Uint8Array[], details?: Uint8Array) => Uint8Array

const WRITERS: Record<PhotoParts['format'], Write> = {
  jpeg([start, ...rest], details) {
    return joinBytes([start ?? EMPTY, ...(details ? [jpegDetails(details)] : []), ...rest])
  },

  png([signature, size, ...rest], details) {
    return joinBytes([
      signature ?? EMPTY,
      size ?? EMPTY,
      ...(details ? [pngChunk('eXIf', details)] : []),
      ...rest,
    ])
  },

  webp([, first, ...rest], details) {
    // Only a file whose first part says what it holds can hold details.
    const says = first !== undefined && textAt(first, 0, 4) === 'VP8X'
    const kept = says ? details : undefined
    const chunks = [
      says ? saying(first, kept !== undefined) : (first ?? EMPTY),
      ...rest,
      ...(kept ? [webpChunk('EXIF', kept)] : []),
    ]
    return webpChunk('RIFF', joinBytes([bytesOf('WEBP'), ...chunks]))
  },
}

const EMPTY = new Uint8Array()

function jpegDetails(details: Uint8Array): Uint8Array {
  const part = joinBytes([Uint8Array.of(0xff, 0xe1, 0, 0), bytesOf(EXIF_START), details])
  // The length counts itself, but not the marker before it.
  new DataView(part.buffer).setUint16(2, part.length - 2)
  return part
}

function pngChunk(name: string, payload: Uint8Array): Uint8Array {
  const chunk = joinBytes([new Uint8Array(4), bytesOf(name), payload, new Uint8Array(4)])
  const view = new DataView(chunk.buffer)
  view.setUint32(0, payload.length)
  view.setUint32(chunk.length - 4, crc32(chunk.subarray(4, -4)))
  return chunk
}

/** The checksum PNG uses. */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return ~crc >>> 0
}

/** Where a WebP's first part says which others follow, and how it says EXIF or XMP does. */
const FLAGS_AT = 8
const HAS_EXIF = 0x08
const HAS_XMP = 0x04

/** A WebP's first part, saying whether EXIF details follow, and that XMP doesn't. */
function saying(first: Uint8Array, details: boolean): Uint8Array {
  const flags = (first[FLAGS_AT] ?? 0) & ~(HAS_EXIF | HAS_XMP)
  return first.with(FLAGS_AT, details ? flags | HAS_EXIF : flags)
}
