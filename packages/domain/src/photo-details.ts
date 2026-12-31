/**
 * The hidden details a photo keeps (ADR 0015), apart from its color profile. A phone writes a
 * lot more, a location among it, in a format with many places to hide things. So the app writes
 * these two in one fixed layout, and allows a photo to hold only exactly that.
 */
export interface PhotoDetails {
  /** Which way up the photo is, from 1 to 8 as EXIF numbers them. */
  orientation: number
  /** When it was taken, as EXIF writes it: `YYYY:MM:DD HH:MM:SS`. */
  taken?: string
}

const ORIENTATION_TAG = 0x0112
const EXIF_LIST_TAG = 0x8769
const DATE_TAKEN_TAG = 0x9003

const SHORT = 3
const LONG = 4
const TEXT = 2

/** Where each part starts, when there's a date. */
const MAIN_LIST = 8
const EXIF_LIST = 38
const DATE_TEXT = 56
const WITH_DATE = 76
const WITHOUT_DATE = 26

const DATE_TAKEN = /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/

/** The details as an EXIF block, without the header a JPEG puts before one. */
export function writePhotoDetails({ orientation, taken }: PhotoDetails): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(orientation) || orientation < 1 || orientation > 8) {
    throw new RangeError('An orientation is from 1 to 8')
  }
  if (taken !== undefined && !DATE_TAKEN.test(taken)) {
    throw new RangeError('A date taken is written YYYY:MM:DD HH:MM:SS')
  }
  const bytes = new Uint8Array(taken === undefined ? WITHOUT_DATE : WITH_DATE)
  const view = new DataView(bytes.buffer)
  /** One entry of a list: what it is, its type, how many, and its value or where that is. */
  const entry = (at: number, tag: number, type: number, count: number) => {
    view.setUint16(at, tag)
    view.setUint16(at + 2, type)
    view.setUint32(at + 4, count)
  }

  // "MM" says the numbers are big-endian, and 42 that this is such a block.
  view.setUint16(0, 0x4d4d)
  view.setUint16(2, 42)
  view.setUint32(4, MAIN_LIST)
  view.setUint16(MAIN_LIST, taken === undefined ? 1 : 2)
  entry(MAIN_LIST + 2, ORIENTATION_TAG, SHORT, 1)
  view.setUint16(MAIN_LIST + 10, orientation)
  if (taken === undefined) return bytes

  entry(MAIN_LIST + 14, EXIF_LIST_TAG, LONG, 1)
  view.setUint32(MAIN_LIST + 22, EXIF_LIST)
  view.setUint16(EXIF_LIST, 1)
  // The text ends with a zero, which is counted.
  entry(EXIF_LIST + 2, DATE_TAKEN_TAG, TEXT, taken.length + 1)
  view.setUint32(EXIF_LIST + 10, DATE_TEXT)
  for (let index = 0; index < taken.length; index += 1) {
    bytes[DATE_TEXT + index] = taken.charCodeAt(index)
  }
  return bytes
}

/**
 * Whether an EXIF block is exactly what `writePhotoDetails` writes: it holds the orientation, or
 * that and the date taken, with nothing beside, between or after them.
 */
export function isAllowedDetails(bytes: Uint8Array): boolean {
  if (bytes.length !== WITH_DATE && bytes.length !== WITHOUT_DATE) return false
  const details: PhotoDetails = { orientation: bytes[MAIN_LIST + 11] ?? 0 }
  if (bytes.length === WITH_DATE) {
    details.taken = String.fromCharCode(...bytes.subarray(DATE_TEXT, WITH_DATE - 1))
  }
  let expected: Uint8Array
  try {
    expected = writePhotoDetails(details)
  } catch {
    return false
  }
  return expected.every((byte, index) => byte === bytes[index])
}
