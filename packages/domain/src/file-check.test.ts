import { describe, expect, it } from 'vitest'
import { checkFile } from './file-check.ts'
import {
  EXIF_CAMERA,
  EXIF_HEADER,
  EXIF_LOCATION,
  JPEG,
  JPEG_WITH_LOCATION,
  PDF,
  PNG,
  WEBP,
  XMP_LOCATION,
  ascii,
  join,
  jpegSegment,
  jpegWith,
  pngChunk,
  pngWith,
  webpChunk,
  webpOf,
  webpWith,
} from './made-up-files.test-data.ts'
import { writePhotoDetails } from './photo-details.ts'

// What an uploaded file really is, and whether it holds anything a photo may not (ADR 0015).

const details = writePhotoDetails({ orientation: 6, taken: '1987:06:05 14:03:02' })
const NOT_SUPPORTED = { ok: false, problem: 'not_supported' }
const HIDDEN_DETAILS = { ok: false, problem: 'hidden_details' }

/** One picture in an animated WebP: where it goes, then its own parts. */
const frame = (...chunks: Uint8Array[]) => webpChunk('ANMF', join(new Uint8Array(16), ...chunks))
/** The parts of the made-up WebP that hold its picture. */
const WEBP_PICTURE = WEBP.subarray(WEBP.length - 70)
const WEBP_SIZE = WEBP.subarray(12, 30)

describe('recognizing a file by what it holds', () => {
  it.each([
    ['JPEG', JPEG, 'jpeg'],
    ['PNG', PNG, 'png'],
    ['WebP', WEBP, 'webp'],
  ])("knows a browser's %s, and its size in pixels", (_, bytes, format) => {
    expect(checkFile(bytes)).toEqual({ ok: true, format, width: 3, height: 2 })
  })

  it('knows a PDF, which has no size in pixels', () => {
    expect(checkFile(PDF)).toEqual({ ok: true, format: 'pdf' })
  })

  it('knows a PDF with a little before its start, as PDF readers do', () => {
    expect(checkFile(join(ascii('\r\n'), PDF))).toEqual({ ok: true, format: 'pdf' })
    expect(checkFile(join(new Uint8Array(1024), PDF))).toEqual(NOT_SUPPORTED)
  })

  it.each([
    ['nothing', new Uint8Array()],
    ['text', ascii('Photo of the mill.jpeg')],
    ['a web page', ascii('<!doctype html><script>alert(1)</script>')],
    ['an SVG', ascii('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a GIF', ascii('GIF89a\x01\0\x01\0\0\0\0;')],
    ['an iPhone HEIC', join([0, 0, 0, 24], ascii('ftypheic\0\0\0\0mif1heic'))],
    ['a sound file, which starts as WebP does', join(ascii('RIFF\x04\0\0\0WAVE'))],
    ['a JPEG that is only its first bytes', JPEG.subarray(0, 3)],
    ['a JPEG cut short', JPEG.subarray(0, -10)],
    ['a JPEG with no picture', join(JPEG.subarray(0, 2), JPEG.subarray(-2))],
    ['a PNG cut short', PNG.subarray(0, -13)],
    ['a PNG with no size', join(PNG.subarray(0, 8), PNG.subarray(33))],
    ['a WebP cut short', WEBP.subarray(0, -4)],
    ['a WebP with no picture', webpOf(WEBP_SIZE)],
  ])('refuses %s', (_, bytes) => {
    expect(checkFile(bytes)).toEqual(NOT_SUPPORTED)
  })
})

describe('what a photo may hold', () => {
  it.each([
    ['JPEG', jpegWith(jpegSegment(0xe1, join(EXIF_HEADER, details)))],
    ['PNG', pngWith(pngChunk('eXIf', details))],
    ['WebP', webpWith(webpChunk('EXIF', details))],
  ])('allows which way up it is and when it was taken, in a %s', (_, bytes) => {
    expect(checkFile(bytes)).toMatchObject({ ok: true, width: 3, height: 2 })
  })

  it('allows the color profile and settings the picture is drawn with', () => {
    // How the colors are stored, which some JPEG files need to look right.
    const adobe = jpegSegment(0xee, join(ascii('Adobe'), [0, 100, 0, 0, 0, 0, 1]))
    expect(checkFile(jpegWith(adobe))).toMatchObject({ ok: true })
    const profile = pngChunk('iCCP', ascii('sRGB\0\0'))
    expect(checkFile(pngWith(profile, pngChunk('gAMA', new Uint8Array(4))))).toMatchObject({
      ok: true,
    })
  })

  it('allows a WebP with several pictures', () => {
    expect(checkFile(webpOf(WEBP_SIZE, frame(WEBP_PICTURE)))).toMatchObject({
      ok: true,
      width: 3,
    })
  })
})

describe('what a photo may not hold', () => {
  const xmpHeader = ascii('http://ns.adobe.com/xap/1.0/\0')
  const beforeEnd = JPEG.length - 2

  it.each([
    ['a location in EXIF', JPEG_WITH_LOCATION],
    ['a camera in EXIF', jpegWith(jpegSegment(0xe1, join(EXIF_HEADER, EXIF_CAMERA)))],
    ['a location in XMP', jpegWith(jpegSegment(0xe1, join(xmpHeader, XMP_LOCATION)))],
    [
      'the rest of a long XMP packet',
      jpegWith(
        jpegSegment(0xe1, join(ascii('http://ns.adobe.com/xmp/extension/\0'), XMP_LOCATION)),
      ),
    ],
    ['IPTC details', jpegWith(jpegSegment(0xed, ascii('Photoshop 3.0\x008BIM\x04\x04')))],
    ['a comment', jpegWith(jpegSegment(0xfe, ascii('Near the mill')))],
    ['a list of other pictures', jpegWith(jpegSegment(0xe2, ascii('MPF\0')))],
    [
      'a small picture beside it',
      jpegWith(jpegSegment(0xe0, join(ascii('JFIF\0'), [1, 1, 0, 0, 1, 0, 1, 1, 1, 9, 9, 9]))),
    ],
    ['another small picture beside it', jpegWith(jpegSegment(0xe0, ascii('JFXX\0\x10')))],
    ["a maker's own notes", jpegWith(jpegSegment(0xe5, ascii('Example')))],
    [
      'a location after the picture, before the end',
      join(
        JPEG.subarray(0, beforeEnd),
        jpegSegment(0xe1, join(EXIF_HEADER, EXIF_LOCATION)),
        JPEG.subarray(beforeEnd),
      ),
    ],
    ["a phone's motion clip after the end", join(JPEG, ascii('\0\0\0\x18ftypmp42'))],
    ['a second picture after the end', join(JPEG, JPEG)],
  ])('refuses a JPEG with %s', (_, bytes) => {
    expect(checkFile(bytes)).toEqual(HIDDEN_DETAILS)
  })

  it.each([
    ['a location in EXIF', pngWith(pngChunk('eXIf', EXIF_LOCATION))],
    [
      'a location in XMP',
      pngWith(pngChunk('iTXt', join(ascii('XML:com.adobe.xmp\0\0\0\0\0'), XMP_LOCATION))),
    ],
    ['text', pngWith(pngChunk('tEXt', ascii('Comment\0Near the mill')))],
    ['compressed text', pngWith(pngChunk('zTXt', ascii('Comment\0\0')))],
    ['the time it was changed', pngWith(pngChunk('tIME', new Uint8Array(7)))],
    ["a program's own notes", pngWith(pngChunk('exMp', ascii('Example')))],
    ['anything after the end', join(PNG, ascii('1,0N 2,0E'))],
  ])('refuses a PNG with %s', (_, bytes) => {
    expect(checkFile(bytes)).toEqual(HIDDEN_DETAILS)
  })

  it.each([
    ['a location in EXIF', webpWith(webpChunk('EXIF', EXIF_LOCATION))],
    [
      'a location in EXIF written as JPEG does',
      webpWith(webpChunk('EXIF', join(EXIF_HEADER, EXIF_LOCATION))),
    ],
    ['a location in XMP', webpWith(webpChunk('XMP ', XMP_LOCATION))],
    ["a program's own notes", webpWith(webpChunk('NOTE', ascii('Example')))],
    [
      "a program's own notes in one of its pictures",
      webpOf(WEBP_SIZE, frame(WEBP_PICTURE, webpChunk('NOTE', ascii('Example')))),
    ],
    ['anything after the end', join(WEBP, ascii('1,0N 2,0E'))],
  ])('refuses a WebP with %s', (_, bytes) => {
    expect(checkFile(bytes)).toEqual(HIDDEN_DETAILS)
  })

  it("doesn't look for hidden details in a PDF, which is kept as it is", () => {
    const withAuthor = join(PDF, ascii('<< /Author (Example) >>\n%%EOF\n'))
    expect(checkFile(withAuthor)).toEqual({ ok: true, format: 'pdf' })
  })
})
