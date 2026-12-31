import { describe, expect, it } from 'vitest'
import { isAllowedDetails, writePhotoDetails } from './photo-details.ts'
import { EXIF_CAMERA, EXIF_LOCATION, ascii, join } from './made-up-files.test-data.ts'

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
