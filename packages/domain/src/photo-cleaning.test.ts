import { describe, expect, it } from 'vitest'
import { checkFile } from './file-check.ts'
import {
  EXIF_HEADER,
  EXIF_LOCATION,
  JPEG,
  JPEG_WITH_LOCATION,
  PDF,
  PNG,
  WEBP,
  XMP_LOCATION,
  ascii,
  heicWith,
  join,
  jpegSegment,
  jpegWith,
  phoneExif,
  pngChunk,
  pngWith,
  webpChunk,
  webpOf,
  webpSaying,
  webpWith,
} from './made-up-files.test-data.ts'
import { cleanPhoto } from './photo-cleaning.ts'
import { writePhotoDetails } from './photo-details.ts'

// Removing a photo's hidden details without touching its picture (ADR 0015, #237). Each cleaned
// file is compared whole with the made-up one its picture came from, so the pixels are the same.

const TAKEN = '1987:06:05 14:03:02'
const KEPT = writePhotoDetails({ orientation: 6, taken: TAKEN })
const NOT_SUPPORTED = { ok: false, problem: 'not_supported' }

const jpegExif = (details: Uint8Array) => jpegSegment(0xe1, join(EXIF_HEADER, details))
const xmp = jpegSegment(0xe1, join(ascii('http://ns.adobe.com/xap/1.0/\0'), XMP_LOCATION))
const iptc = jpegSegment(0xed, ascii('Photoshop 3.0\x008BIM\x04\x04'))
const beforeEnd = JPEG.length - 2

/** One picture in a moving WebP: where it goes, then its own parts. */
const frame = (...chunks: Uint8Array[]) => webpChunk('ANMF', join(new Uint8Array(16), ...chunks))
const WEBP_PICTURE = WEBP.subarray(WEBP.length - 70)
const WEBP_SIZE = WEBP.subarray(12, 30)

/** The cleaned file, which must also pass the check the API makes. */
function cleaned(bytes: Uint8Array, taken?: string) {
  const result = cleanPhoto(bytes, taken)
  if (!result.ok) throw new Error(`Not cleaned: ${result.problem}`)
  expect(checkFile(result.bytes)).toMatchObject({ ok: true, format: result.format })
  return result
}

describe('a photo with nothing to remove', () => {
  it.each([
    ['jpeg', JPEG],
    ['png', PNG],
    ['webp', WEBP],
  ])('is the same file: %s', (format, bytes) => {
    expect(cleaned(bytes)).toEqual({ ok: true, format, bytes })
  })

  it.each([
    ['JPEG', jpegWith(jpegExif(KEPT))],
    ['PNG', pngWith(pngChunk('eXIf', KEPT))],
    ['WebP', webpSaying(0x38, webpChunk('EXIF', KEPT))],
  ])('is the same file when cleaned again: %s', (_, bytes) => {
    expect(cleaned(bytes)).toMatchObject({ bytes, taken: TAKEN })
  })
})

describe('what is removed', () => {
  it.each([
    ['a location in EXIF', JPEG_WITH_LOCATION],
    ['a location in XMP', jpegWith(xmp)],
    ['IPTC details', jpegWith(iptc)],
    ['a comment', jpegWith(jpegSegment(0xfe, ascii('Near the mill')))],
    ["a maker's own notes", jpegWith(jpegSegment(0xe5, ascii('Example')))],
    ['a list of other pictures', jpegWith(jpegSegment(0xe2, ascii('MPF\0')))],
    ['several of these', jpegWith(jpegExif(phoneExif()), xmp, iptc)],
    [
      'a location after the picture, before the end',
      join(JPEG.subarray(0, beforeEnd), jpegExif(EXIF_LOCATION), JPEG.subarray(beforeEnd)),
    ],
    ["a phone's motion clip after the end", join(JPEG, ascii('\0\0\0\x18ftypmp42'), EXIF_LOCATION)],
    ['a second picture after the end', join(JPEG, JPEG_WITH_LOCATION)],
  ])('from a JPEG: %s', (_, bytes) => {
    expect(cleaned(bytes)).toEqual({ ok: true, format: 'jpeg', bytes: JPEG })
  })

  it('from a JPEG: the small picture its header can hold, keeping the rest of the header', () => {
    // The made-up JPEG starts with a header of 18 bytes, whose last two say how big that is.
    const withSmall = join(
      JPEG.subarray(0, 2),
      jpegSegment(0xe0, join(JPEG.subarray(6, 18), [1, 1, 9, 9, 9])),
      JPEG.subarray(20),
    )
    expect(cleaned(withSmall).bytes).toEqual(JPEG)
  })

  it.each([
    ['a location in EXIF', pngWith(pngChunk('eXIf', EXIF_LOCATION))],
    [
      'a location in XMP',
      pngWith(pngChunk('iTXt', join(ascii('XML:com.adobe.xmp\0\0\0\0\0'), XMP_LOCATION))),
    ],
    ['text', pngWith(pngChunk('tEXt', ascii('Comment\0Near the mill')))],
    ['the time it was changed', pngWith(pngChunk('tIME', new Uint8Array(7)))],
    ["a program's own notes", pngWith(pngChunk('exMp', ascii('Example')))],
    ['anything after the end', join(PNG, ascii('1,0N 2,0E'))],
    ['anything inside its end', join(PNG.subarray(0, -12), pngChunk('IEND', ascii('1,0N 2,0E')))],
  ])('from a PNG: %s', (_, bytes) => {
    expect(cleaned(bytes)).toEqual({ ok: true, format: 'png', bytes: PNG })
  })

  it.each([
    ['a location in EXIF', webpSaying(0x38, webpChunk('EXIF', EXIF_LOCATION))],
    ['a location in XMP', webpSaying(0x34, webpChunk('XMP ', XMP_LOCATION))],
    ["a program's own notes", webpWith(webpChunk('NOTE', ascii('Example')))],
    ['anything after the end', join(WEBP, ascii('1,0N 2,0E'))],
  ])('from a WebP: %s', (_, bytes) => {
    // It no longer says that it holds such details, either.
    expect(cleaned(bytes)).toEqual({ ok: true, format: 'webp', bytes: WEBP })
  })

  it("from a moving WebP: a program's own notes in one of its pictures", () => {
    const bytes = webpOf(WEBP_SIZE, frame(WEBP_PICTURE, webpChunk('NOTE', ascii('Example'))))
    expect(cleaned(bytes).bytes).toEqual(webpOf(WEBP_SIZE, frame(WEBP_PICTURE)))
  })
})

describe('what is kept', () => {
  it.each([
    ['big-endian', false],
    ['little-endian', true],
  ])('which way up it is and when it was taken, from %s details', (_, littleEndian) => {
    const exif = phoneExif({ orientation: 6, taken: TAKEN, littleEndian })
    expect(cleaned(jpegWith(jpegExif(exif), xmp))).toEqual({
      ok: true,
      format: 'jpeg',
      bytes: jpegWith(jpegExif(KEPT)),
      taken: TAKEN,
    })
    expect(cleaned(pngWith(pngChunk('eXIf', exif))).bytes).toEqual(pngWith(pngChunk('eXIf', KEPT)))
    const saying = (details: Uint8Array) => webpSaying(0x38, webpChunk('EXIF', details))
    expect(cleaned(saying(exif)).bytes).toEqual(saying(KEPT))
    // Some programs write them in a WebP as a JPEG does.
    expect(cleaned(saying(join(EXIF_HEADER, exif))).bytes).toEqual(saying(KEPT))
  })

  it('which way up it is, when no date was written', () => {
    const { bytes, taken } = cleaned(jpegWith(jpegExif(phoneExif({ orientation: 8 }))))
    expect(bytes).toEqual(jpegWith(jpegExif(writePhotoDetails({ orientation: 8 }))))
    expect(taken).toBeUndefined()
  })

  it('nothing in place of details that say only that it is the right way up', () => {
    expect(cleaned(jpegWith(jpegExif(phoneExif({ orientation: 1 })))).bytes).toEqual(JPEG)
  })

  it('a date known from elsewhere, as for a HEIC the browser made a JPEG of', () => {
    const { bytes, taken } = cleaned(JPEG, TAKEN)
    expect(bytes).toEqual(jpegWith(jpegExif(writePhotoDetails({ orientation: 1, taken: TAKEN }))))
    expect(taken).toBe(TAKEN)
    // The photo's own comes first.
    expect(cleaned(jpegWith(jpegExif(KEPT)), '2020:01:01 00:00:00').taken).toBe(TAKEN)
  })

  it('the color profile, and how the colors are stored', () => {
    const adobe = jpegSegment(0xee, join(ascii('Adobe'), [0, 100, 0, 0, 0, 0, 1]))
    expect(cleaned(jpegWith(adobe, xmp)).bytes).toEqual(jpegWith(adobe))
    const profile = pngChunk('iCCP', ascii('sRGB\0\0'))
    const text = pngChunk('tEXt', ascii('Comment\0Near the mill'))
    expect(cleaned(pngWith(profile, text)).bytes).toEqual(pngWith(profile))
  })
})

describe('a file that is not a whole photo', () => {
  it.each([
    ['a PDF, which is kept as it is', PDF],
    ['an iPhone HEIC', heicWith(phoneExif())],
    ['nothing', new Uint8Array()],
    ['a JPEG cut short', JPEG.subarray(0, -10)],
    ['a PNG cut short', PNG.subarray(0, -13)],
    ['a WebP cut short', WEBP.subarray(0, -4)],
  ])('is refused: %s', (_, bytes) => {
    expect(cleanPhoto(bytes)).toEqual(NOT_SUPPORTED)
  })

  it.each([
    ['JPEG', jpegWith(jpegExif(phoneExif({ orientation: 6, taken: TAKEN })))],
    ['PNG', pngWith(pngChunk('eXIf', phoneExif({ taken: TAKEN })))],
    ['WebP', webpSaying(0x38, webpChunk('EXIF', phoneExif({ taken: TAKEN })))],
  ])('is refused, never half cleaned, wherever a %s is cut', (_, bytes) => {
    for (let length = 0; length < bytes.length; length += 1) {
      expect(cleanPhoto(bytes.subarray(0, length))).toEqual(NOT_SUPPORTED)
    }
  })
})
