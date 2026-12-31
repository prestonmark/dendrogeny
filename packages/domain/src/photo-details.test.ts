import { describe, expect, it } from 'vitest'
import { parseDate } from './dates.ts'
import {
  dateTaken,
  isAllowedDetails,
  isHeic,
  readHeicDetails,
  readPhotoDetails,
  writePhotoDetails,
} from './photo-details.ts'
import {
  EXIF_CAMERA,
  EXIF_LOCATION,
  JPEG,
  PDF,
  PNG,
  ascii,
  heicWith,
  join,
  phoneExif,
} from './made-up-files.test-data.ts'

// The only hidden details a photo keeps, in EXIF's own layout (ADR 0015): which way up it is and
// when it was taken. The color profile is kept apart from these.

const TAKEN = '1987:06:05 14:03:02'

describe('writePhotoDetails', () => {
  it('writes which way up the photo is and when it was taken, and nothing else', () => {
    expect(writePhotoDetails({ orientation: 6, taken: TAKEN })).toEqual(
      join(
        // Big-endian, with the main list at byte 8: two entries.
        ascii('MM'),
        [0, 42, 0, 0, 0, 8, 0, 2],
        [0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0],
        // Where the second list is, which holds the date taken, as text at byte 56.
        [0x87, 0x69, 0, 4, 0, 0, 0, 1, 0, 0, 0, 38],
        [0, 0, 0, 0, 0, 1],
        [0x90, 0x03, 0, 2, 0, 0, 0, 20, 0, 0, 0, 56],
        [0, 0, 0, 0],
        ascii(`${TAKEN}\0`),
      ),
    )
  })

  it('leaves out a date that is not known', () => {
    expect(writePhotoDetails({ orientation: 1 })).toEqual(
      join(
        ascii('MM'),
        [0, 42, 0, 0, 0, 8, 0, 1],
        [0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 1, 0, 0],
        [0, 0, 0, 0],
      ),
    )
  })

  it.each([
    ['orientation 0', { orientation: 0 }],
    ['orientation 9', { orientation: 9 }],
    ['a date in words', { orientation: 1, taken: 'Summer at the mill!' }],
  ])('refuses %s', (_, details) => {
    expect(() => writePhotoDetails(details)).toThrow(RangeError)
  })
})

describe('isAllowedDetails', () => {
  const written = writePhotoDetails({ orientation: 6, taken: TAKEN })

  it('allows exactly what writePhotoDetails writes', () => {
    expect(isAllowedDetails(written)).toBe(true)
    expect(isAllowedDetails(writePhotoDetails({ orientation: 8 }))).toBe(true)
  })

  it.each([
    ['a location', EXIF_LOCATION],
    ["a camera's name", EXIF_CAMERA],
    ['nothing at all', new Uint8Array()],
    ['bytes after the details', join(written, ascii('1,0N 2,0E'))],
    ['a list cut short', written.subarray(0, 40)],
    ['text in place of the date', join(written.subarray(0, 56), ascii('1.0000N, 2.0000E   \0'))],
    ['another entry in place of the date', written.with(39, 0x04)],
    ['an impossible orientation', written.with(19, 9)],
    ['bytes hidden beside the orientation', written.with(21, 1)],
  ])('refuses %s', (_, details) => {
    expect(isAllowedDetails(details)).toBe(false)
  })
})

describe('readPhotoDetails', () => {
  it.each([
    ['big-endian', false],
    ['little-endian', true],
  ])('reads which way up and when from %s details', (_, littleEndian) => {
    const exif = phoneExif({ orientation: 6, taken: TAKEN, littleEndian })
    expect(readPhotoDetails(exif)).toEqual({ orientation: 6, taken: TAKEN })
  })

  it('reads what writePhotoDetails wrote', () => {
    for (const details of [{ orientation: 3, taken: TAKEN }, { orientation: 8 }]) {
      expect(readPhotoDetails(writePhotoDetails(details))).toEqual(details)
    }
  })

  it.each([
    ['only a location', EXIF_LOCATION],
    ['only a camera, and when the file was changed', phoneExif()],
    ['an orientation that means nothing', phoneExif({ orientation: 9 })],
    ['nothing', new Uint8Array()],
    ['something else', ascii('Near the mill')],
  ])('takes a photo to be the right way up, with no date, from %s', (_, bytes) => {
    expect(readPhotoDetails(bytes)).toEqual({ orientation: 1 })
  })

  it.each([
    '0000:00:00 00:00:00',
    '    :  :     :  :  ',
    '2019:02:30 10:00:00',
    'at the mill, May 19',
  ])('leaves out a date that is no date: %s', (taken) => {
    expect(readPhotoDetails(phoneExif({ orientation: 6, taken }))).toEqual({ orientation: 6 })
  })

  it('never fails, wherever the details are cut or damaged', () => {
    const exif = phoneExif({ orientation: 6, taken: TAKEN })
    for (let at = 0; at < exif.length; at += 1) {
      expect(() => readPhotoDetails(exif.subarray(0, at))).not.toThrow()
      expect(() => readPhotoDetails(exif.with(at, 0xff))).not.toThrow()
    }
  })
})

describe('dateTaken', () => {
  it("gives the day as a photo's date, without the time", () => {
    expect(dateTaken(TAKEN)).toEqual(parseDate('5 JUN 1987').date)
  })
})

describe("an iPhone's HEIC photo", () => {
  it('is known by what it holds', () => {
    expect(isHeic(heicWith(phoneExif()))).toBe(true)
    // Other kinds of the same format, as some Android phones write.
    for (const kind of ['heix', 'hevc', 'heim', 'mif1', 'msf1']) {
      expect(isHeic(join([0, 0, 0, 16], ascii(`ftyp${kind}\0\0\0\0`)))).toBe(true)
    }
    for (const other of [JPEG, PNG, PDF, new Uint8Array(), ascii('\0\0\0\x18ftypmp42')]) {
      expect(isHeic(other)).toBe(false)
    }
  })

  it('gives when it was taken, for the JPEG a browser makes of it', () => {
    const heic = heicWith(phoneExif({ orientation: 6, taken: TAKEN, littleEndian: true }))
    expect(readHeicDetails(heic)).toMatchObject({ taken: TAKEN })
    expect(readHeicDetails(heicWith(EXIF_LOCATION)).taken).toBeUndefined()
    expect(readHeicDetails(ascii('\0\0\0\x18ftypheic')).taken).toBeUndefined()
  })
})
