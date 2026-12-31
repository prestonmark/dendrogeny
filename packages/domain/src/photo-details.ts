import { textAt } from './bytes.ts'
import { parseDate, type GenealogicalDate } from './dates.ts'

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

/** How long each entry of a list is, and a date taken, without the zero after it. */
const ENTRY_LENGTH = 12
const DATE_TAKEN_LENGTH = 19

const MONTHS = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ')

/** Where each part starts, when there's a date. */
const MAIN_LIST = 8
const EXIF_LIST = 38
const DATE_TEXT = 56
const WITH_DATE = 76
const WITHOUT_DATE = 26

const DATE_TAKEN = /^(\d{4}):(\d{2}):(\d{2}) \d{2}:\d{2}:\d{2}$/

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

/**
 * What a photo's EXIF details say of which way up it is and when it was taken, from any camera
 * or program. Anything missing, damaged or impossible is left out, and it never fails.
 */
export function readPhotoDetails(bytes: Uint8Array): PhotoDetails {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const order = textAt(bytes, 0, 2)
  if (bytes.length < MAIN_LIST || (order !== 'II' && order !== 'MM')) return { orientation: 1 }
  const little = order === 'II'

  /** Where an entry's value is, in the list at `list`, if it has the entry with that type. */
  const valueOf = (list: number, tag: number, type: number): number | undefined => {
    if (list + 2 > bytes.length) return undefined
    const count = view.getUint16(list, little)
    for (let index = 0; index < count; index += 1) {
      const at = list + 2 + index * ENTRY_LENGTH
      if (at + ENTRY_LENGTH > bytes.length) return undefined
      if (view.getUint16(at, little) === tag && view.getUint16(at + 2, little) === type) {
        return at + 8
      }
    }
    return undefined
  }

  const main = view.getUint32(4, little)
  const orientationAt = valueOf(main, ORIENTATION_TAG, SHORT)
  const orientation = orientationAt === undefined ? 1 : view.getUint16(orientationAt, little)
  const exifAt = valueOf(main, EXIF_LIST_TAG, LONG)
  const takenAt =
    exifAt === undefined ? undefined : valueOf(view.getUint32(exifAt, little), DATE_TAKEN_TAG, TEXT)
  const taken =
    takenAt === undefined ? '' : textAt(bytes, view.getUint32(takenAt, little), DATE_TAKEN_LENGTH)
  return {
    orientation: orientation >= 1 && orientation <= 8 ? orientation : 1,
    ...(dateTaken(taken) && { taken }),
  }
}

/** The day a photo was taken, as a record's date, or undefined if there was no such day. */
export function dateTaken(taken: string): GenealogicalDate | undefined {
  const [, year, month, day] = DATE_TAKEN.exec(taken) ?? []
  const code = MONTHS[Number(month) - 1]
  if (day === undefined || code === undefined) return undefined
  const { date, warning } = parseDate(`${String(Number(day))} ${code} ${String(Number(year))}`)
  return warning === undefined && date.kind === 'date' ? date : undefined
}

/** How HEIC files, and others of the same format, name their kind. */
const HEIC_KINDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'])

/** Whether a file is a HEIC photo, as iPhones save, which most browsers can't open. */
export const isHeic = (bytes: Uint8Array): boolean =>
  textAt(bytes, 4, 4) === 'ftyp' && HEIC_KINDS.has(textAt(bytes, 8, 4))

/**
 * What a HEIC photo says of when it was taken. Its details are found by how they start, rather
 * than by following the file, as only the date is used, for the JPEG a browser makes of it.
 */
export function readHeicDetails(bytes: Uint8Array): PhotoDetails {
  const letter = 0x45
  for (let at = bytes.indexOf(letter); at !== -1; at = bytes.indexOf(letter, at + 1)) {
    if (/^Exif\0\0(II|MM)$/.test(textAt(bytes, at, 8))) {
      return readPhotoDetails(bytes.subarray(at + 6))
    }
  }
  return { orientation: 1 }
}
