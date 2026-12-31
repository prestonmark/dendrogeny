/*
 * TEST ONLY. Made-up photos and PDFs for the file tests (ADR 0015), and hidden details to put in
 * them. Each picture is 3 by 2 pixels of plain color, as Chrome's canvas saves it, so they are
 * what a real browser sends. No location here is anyone's: they are all 1° north, 2° east.
 */

type Bytes = Uint8Array<ArrayBuffer>

/** In every browser and in Node, though this package's own types name neither. */
declare const atob: (text: string) => string

const fromBase64 = (text: string): Bytes =>
  Uint8Array.from(atob(text), (character) => character.charCodeAt(0))

/** With a color profile, as a camera's photos have. */
export const JPEG = fromBase64(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAaEAEAAQUAAAAAAAAAAAAAAAAAAQMFNYGx/8QAFQEBAQAAAAAAAAAAAAAAAAAAAgP/xAAaEQACAgMAAAAAAAAAAAAAAAAAAQIDMTNx/9oADAMBAAIRAxEAPwCLu+Sq65AAxwil2yXWf//Z',
)
export const PNG = fromBase64(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAFUlEQVR4AWI6Y2z8H4QZgIAJiOEIAAAA//8bVOYDAAAABklEQVQDAF4KBGcnnafWAAAAAElFTkSuQmCC',
)
/** With a color profile and a transparent part. */
export const WEBP = fromBase64(
  'UklGRiwCAABXRUJQVlA4WAoAAAAwAAAAAgAAAQAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZBTFBIBwAAAAD//wD//wAAVlA4IC4AAABwAQCdASoDAAIAAsBMJZACdAFAAAD+6NZxEs49Ped1eZ49P/wTD7bvfH/4AAAA',
)

/** Text as bytes, one a character. */
export const ascii = (text: string): Bytes =>
  Uint8Array.from(text, (character) => character.charCodeAt(0))

export const PDF = ascii('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n')

export function join(...parts: (Uint8Array | number[])[]): Bytes {
  return Uint8Array.from(parts.flatMap((part) => [...part]))
}

const bigEndian = (value: number, size: number) =>
  Array.from({ length: size }, (_, index) => (value >>> (8 * (size - 1 - index))) & 0xff)
const littleEndian = (value: number, size: number) => bigEndian(value, size).reverse()

/** One part of a JPEG file: its marker, its length and what it holds. */
export const jpegSegment = (marker: number, payload: Uint8Array): Bytes =>
  join([0xff, marker], bigEndian(payload.length + 2, 2), payload)

/** The made-up JPEG with more parts at its start. */
export const jpegWith = (...segments: Uint8Array[]): Bytes =>
  join(JPEG.subarray(0, 2), ...segments, JPEG.subarray(2))

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return ~crc >>> 0
}

/** One part of a PNG file: its length, its name, what it holds and its checksum. */
export function pngChunk(name: string, payload: Uint8Array): Bytes {
  const named = join(ascii(name), payload)
  return join(bigEndian(payload.length, 4), named, bigEndian(crc32(named), 4))
}

/** Where the made-up PNG's first part, its size, ends. */
const PNG_HEADER_END = 33

/** The made-up PNG with more parts after its size. */
export const pngWith = (...chunks: Uint8Array[]): Bytes =>
  join(PNG.subarray(0, PNG_HEADER_END), ...chunks, PNG.subarray(PNG_HEADER_END))

/** One part of a WebP file, filled to an even length. */
export const webpChunk = (name: string, payload: Uint8Array): Bytes =>
  join(ascii(name), littleEndian(payload.length, 4), payload, payload.length % 2 ? [0] : [])

/** A WebP file of these parts. */
export function webpOf(...chunks: Uint8Array[]): Bytes {
  const body = join(ascii('WEBP'), ...chunks)
  return join(ascii('RIFF'), littleEndian(body.length, 4), body)
}

/** The made-up WebP with more parts at its end. */
export const webpWith = (...chunks: Uint8Array[]): Bytes => webpOf(WEBP.subarray(12), ...chunks)

/** What comes before the EXIF details in a JPEG file. */
export const EXIF_HEADER = ascii('Exif\0\0')

/** EXIF details that say where a photo was taken, as a phone writes them. */
export const EXIF_LOCATION = join(
  ascii('II'),
  littleEndian(42, 2),
  littleEndian(8, 4),
  // The main list has one entry, which points to the location's own list.
  littleEndian(1, 2),
  join(littleEndian(0x8825, 2), littleEndian(4, 2), littleEndian(1, 4), littleEndian(26, 4)),
  littleEndian(0, 4),
  // North, and a latitude of 1 degree, 0 minutes and 0 seconds.
  littleEndian(2, 2),
  join(littleEndian(1, 2), littleEndian(2, 2), littleEndian(2, 4), ascii('N\0\0\0')),
  join(littleEndian(2, 2), littleEndian(5, 2), littleEndian(3, 4), littleEndian(56, 4)),
  littleEndian(0, 4),
  ...[1, 0, 0].flatMap((value) => [littleEndian(value, 4), littleEndian(1, 4)]),
)

/** EXIF details that name only a made-up camera. */
export const EXIF_CAMERA = join(
  ascii('MM'),
  bigEndian(42, 2),
  bigEndian(8, 4),
  bigEndian(1, 2),
  join(bigEndian(0x0110, 2), bigEndian(2, 2), bigEndian(4, 4), ascii('Box\0')),
  bigEndian(0, 4),
)

/** An XMP packet that says where a photo was taken. */
export const XMP_LOCATION = ascii(
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="1,0N" exif:GPSLongitude="2,0E"/></rdf:RDF></x:xmpmeta>',
)

/** The made-up JPEG as a phone saves it, with where it was taken. */
export const JPEG_WITH_LOCATION = jpegWith(jpegSegment(0xe1, join(EXIF_HEADER, EXIF_LOCATION)))

/** What a made-up phone writes about a photo, in whichever byte order. */
export interface PhoneDetails {
  orientation?: number
  /** As EXIF writes it: `YYYY:MM:DD HH:MM:SS`. */
  taken?: string
  littleEndian?: boolean
}

/**
 * EXIF details as a phone writes them: the camera, which way up, when it was changed and taken,
 * where, and a small picture after them.
 */
export function phoneExif({ orientation, taken, littleEndian: little }: PhoneDetails = {}): Bytes {
  const number = little ? littleEndian : bigEndian
  /** A list of entries, each a tag, a type, how many, and four bytes: a value or where it is. */
  const list = (entries: [number, number, number, number[]][]) =>
    join(
      number(entries.length, 2),
      ...entries.flatMap(([tag, type, count, value]) => [
        number(tag, 2),
        number(type, 2),
        number(count, 4),
        value,
      ]),
      number(0, 4),
    )
  const size = (entries: number) => 2 + 12 * entries + 4
  const mainAt = 8
  const exifAt = mainAt + size(orientation === undefined ? 4 : 5)
  const placeAt = exifAt + size(taken === undefined ? 1 : 2)
  const changedAt = placeAt + size(2)
  const takenAt = changedAt + 20
  const latitudeAt = takenAt + (taken === undefined ? 0 : 20)
  return join(
    ascii(little ? 'II' : 'MM'),
    number(42, 2),
    number(mainAt, 4),
    list([
      [0x0110, 2, 4, [...ascii('Box\0')]],
      ...(orientation === undefined
        ? []
        : [
            [0x0112, 3, 1, [...number(orientation, 2), 0, 0]] as [number, number, number, number[]],
          ]),
      [0x0132, 2, 20, number(changedAt, 4)],
      [0x8769, 4, 1, number(exifAt, 4)],
      [0x8825, 4, 1, number(placeAt, 4)],
    ]),
    list([
      [0x9000, 7, 4, [...ascii('0232')]],
      ...(taken === undefined
        ? []
        : [[0x9003, 2, 20, number(takenAt, 4)] as [number, number, number, number[]]]),
    ]),
    list([
      [1, 2, 2, [...ascii('N\0\0\0')]],
      [2, 5, 3, number(latitudeAt, 4)],
    ]),
    // When it was changed is not when it was taken.
    ascii('2020:01:01 00:00:00\0'),
    taken === undefined ? [] : ascii(`${taken}\0`),
    ...[1, 0, 0].flatMap((value) => [number(value, 4), number(1, 4)]),
    JPEG,
  )
}

/** The made-up WebP, saying in its first part which details it holds, as a real one does. */
export const webpSaying = (flags: number, ...chunks: Uint8Array[]): Bytes =>
  webpOf(join(WEBP.subarray(12, 20), [flags], WEBP.subarray(21)), ...chunks)

/** An iPhone's photo in name only: its kind, then its EXIF details as one keeps them. */
export const heicWith = (details: Uint8Array): Bytes =>
  join(
    bigEndian(24, 4),
    ascii('ftypheic\0\0\0\0mif1heic'),
    ascii('\0\0\0\x10metaExif\0\0\0\0'),
    bigEndian(6, 4),
    EXIF_HEADER,
    details,
    ascii('not a picture'),
  )
