import {
  formatDate,
  LONG_TEXT,
  mediaContentSchema,
  parseTypedDate,
  SHORT_TEXT,
  type Change,
  type CheckedFileDetails,
} from '@dendrogeny/domain'
import type { Api } from '../api.ts'
import { ApiError } from '../api.ts'
import { isConflict } from '../people/failures.ts'
import { IMPOSSIBLE_DATE } from '../people/person-form.ts'
import { fetchHolder, isLinked, linkChange, type Holder, type HolderApi } from './links.ts'
import type { PreparedFile } from './prepare.ts'

/* What a member says about a photo or document, and saving it with its links (#238). */

export type MediaContent = Extract<Change, { action: 'create'; type: 'media' }>['record']

export interface PhotoDetailsForm {
  title: string
  date: string
  place: string
  note: string
  /** The people linked besides the one whose page it's added from. */
  others: string[]
  families: string[]
  sources: string[]
}

/** The form's parts that say what it's linked to. */
export type LinkedPart = 'others' | 'families' | 'sources'
export type DetailsField = Exclude<keyof PhotoDetailsForm, LinkedPart>
export type DetailsErrors = Partial<Record<DetailsField, string>>

const takenOn = (prepared: PreparedFile) =>
  'date' in prepared && prepared.date ? formatDate(prepared.date) : ''

export const NO_DETAILS: PhotoDetailsForm = {
  title: '',
  date: '',
  place: '',
  note: '',
  others: [],
  families: [],
  sources: [],
}

/** The form for a file just chosen, with the date a photo was taken. */
export function blankDetails(prepared: PreparedFile): PhotoDetailsForm {
  return { ...NO_DETAILS, date: takenOn(prepared) }
}

/** Today, where the member is, as a date is typed. */
export function todayText(now = new Date()): string {
  return now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}

const TOO_LONG: Record<DetailsField, string> = {
  title: `This title is too long. Use at most ${String(SHORT_TEXT)} characters.`,
  date: 'This date is too long.',
  place: `This place is too long. Use at most ${String(SHORT_TEXT)} characters.`,
  note: `This note is too long. Use at most ${LONG_TEXT.toLocaleString('en')} characters.`,
}

/** The form's field for each part of the record. */
const FIELD_OF: Readonly<Record<string, DetailsField>> = {
  title: 'title',
  date: 'date',
  place: 'place',
  notes: 'note',
}

/** The record's own words for what the form says, which stay as they are if nothing was typed. */
export type Described = Pick<MediaContent, 'title' | 'date' | 'place' | 'notes'>

/** A record's notes as the form shows them, in one box. */
export const noteText = (notes: readonly string[] | undefined) => (notes ?? []).join('\n\n')

/** What the form says, and what's wrong with its date. What matches `known` is kept as it was. */
export function describedBy(
  form: PhotoDetailsForm,
  known: Described,
): { about: Described; errors: DetailsErrors } {
  const [title, date, place, note] = [form.title, form.date, form.place, form.note].map((text) =>
    text.trim(),
  )
  const errors: DetailsErrors = {}
  const about: Described = {}
  if (title) about.title = title
  if (date) {
    if (known.date && date === formatDate(known.date).trim()) about.date = known.date
    else {
      const typed = parseTypedDate(date)
      if (typed.warning === 'impossible-date') errors.date = IMPOSSIBLE_DATE
      about.date = typed.date
    }
  }
  if (place) about.place = known.place && place === known.place.name ? known.place : { name: place }
  if (note) about.notes = known.notes && note === noteText(known.notes) ? known.notes : [note]
  return { about, errors }
}

/** Adds to `errors` the fields of a record that are too long. */
export function checkLengths(record: MediaContent, errors: DetailsErrors): void {
  for (const { path } of mediaContentSchema.safeParse(record).error?.issues ?? []) {
    const field = FIELD_OF[String(path[0])]
    if (field) errors[field] ??= TOO_LONG[field]
  }
}

/** What's wrong with the form, or else how to make its record once the file has been checked. */
export function mediaFrom(
  form: PhotoDetailsForm,
  prepared: PreparedFile,
  mediaId: string,
): { errors: DetailsErrors } | { record: (file: CheckedFileDetails) => MediaContent } {
  const taken = 'date' in prepared ? prepared.date : undefined
  const { about, errors } = describedBy(form, taken ? { date: taken } : {})
  const pixels = prepared.format === 'pdf' ? {} : { width: prepared.width, height: prepared.height }
  const record = (file: CheckedFileDetails): MediaContent => ({
    id: mediaId,
    ...file,
    ...pixels,
    ...about,
  })
  checkLengths(record({ fileId: mediaId, format: prepared.format, size: 1 }), errors)
  return Object.keys(errors).length > 0 ? { errors } : { record }
}

/** The file is no longer kept, as when it wasn't used within a day, and has to be sent again. */
export class FileMissing extends Error {}

const MAX_TRIES = 3

/**
 * Saves a photo or document and links it to each person, family and source, last among theirs,
 * in one change. If someone else changes one of them meanwhile, it's added to their latest
 * version instead.
 */
export async function savePhoto(
  api: HolderApi & Pick<Api, 'saveChanges'>,
  accessToken: string,
  treeId: string,
  record: MediaContent,
  holders: readonly Holder[],
): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    const found = await Promise.all(
      holders.map((holder) => fetchHolder(api, accessToken, treeId, holder)),
    )
    // Saved by an earlier try whose answer was lost. It was one change, so all of it was.
    if (found.some((holder) => isLinked(holder, record.id))) return
    const links = found.map((holder) => linkChange(holder, record.id))
    try {
      await api.saveChanges(accessToken, treeId, [
        { action: 'create', type: 'media', record },
        ...links,
      ])
      return
    } catch (error) {
      if (!isConflict(error)) throw error
      const { conflicts } = error as ApiError
      if (conflicts.some(({ reason }) => reason === 'file_missing')) throw new FileMissing()
      // Its ID is its own, so one in the tree already was saved by an earlier try, as above.
      if (conflicts.some(({ id, reason }) => id === record.id && reason === 'exists')) return
      if (tries === MAX_TRIES) throw error
    }
  }
}
