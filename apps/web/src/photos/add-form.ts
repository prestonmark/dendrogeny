import {
  formatDate,
  LONG_TEXT,
  MAX_MEDIA_PER_RECORD,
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
}

export type DetailsField = Exclude<keyof PhotoDetailsForm, 'others'>
export type DetailsErrors = Partial<Record<DetailsField, string>>

const takenOn = (prepared: PreparedFile) =>
  'date' in prepared && prepared.date ? formatDate(prepared.date) : ''

/** The form for a file just chosen, with the date a photo was taken. */
export function blankDetails(prepared: PreparedFile): PhotoDetailsForm {
  return { title: '', date: takenOn(prepared), place: '', note: '', others: [] }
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

/** What's wrong with the form, or else how to make its record once the file has been checked. */
export function mediaFrom(
  form: PhotoDetailsForm,
  prepared: PreparedFile,
  mediaId: string,
): { errors: DetailsErrors } | { record: (file: CheckedFileDetails) => MediaContent } {
  const [title, date, place, note] = [form.title, form.date, form.place, form.note].map((text) =>
    text.trim(),
  )
  const errors: DetailsErrors = {}
  const about: Partial<MediaContent> = {}
  if (prepared.format !== 'pdf') {
    about.width = prepared.width
    about.height = prepared.height
  }
  if (title) about.title = title
  if (date) {
    const typed = parseTypedDate(date)
    if (typed.warning === 'impossible-date') errors.date = IMPOSSIBLE_DATE
    const taken = 'date' in prepared && date === takenOn(prepared) ? prepared.date : undefined
    about.date = taken ?? typed.date
  }
  if (place) about.place = { name: place }
  if (note) about.notes = [note]

  const record = (file: CheckedFileDetails): MediaContent => ({ id: mediaId, ...file, ...about })
  const checked = mediaContentSchema.safeParse(
    record({ fileId: mediaId, format: prepared.format, size: 1 }),
  )
  for (const { path } of checked.error?.issues ?? []) {
    const field = FIELD_OF[String(path[0])]
    if (field) errors[field] ??= TOO_LONG[field]
  }
  return Object.keys(errors).length > 0 ? { errors } : { record }
}

/** Someone linked already has as many photos and documents as they can. */
export class TooManyPhotos extends Error {
  readonly personId: string
  constructor(personId: string) {
    super('Too many photos and documents')
    this.personId = personId
  }
}

/** The file is no longer kept, as when it wasn't used within a day, and has to be sent again. */
export class FileMissing extends Error {}

const MAX_TRIES = 3

/**
 * Saves a photo or document and links it to each person, last among theirs, in one change. If
 * someone else changes one of them meanwhile, it's added to their latest version instead.
 */
export async function savePhoto(
  api: Pick<Api, 'fetchPerson' | 'saveChanges'>,
  accessToken: string,
  treeId: string,
  record: MediaContent,
  personIds: readonly string[],
): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    const people = await Promise.all(
      personIds.map((personId) => api.fetchPerson(accessToken, treeId, personId)),
    )
    // Saved by an earlier try whose answer was lost. It was one change, so all of it was.
    if (people.some(({ media }) => media?.includes(record.id))) return
    const full = people.find(({ media }) => (media?.length ?? 0) >= MAX_MEDIA_PER_RECORD)
    if (full) throw new TooManyPhotos(full.id)
    try {
      await api.saveChanges(accessToken, treeId, [
        { action: 'create', type: 'media', record },
        ...people.map(({ version, ...person }): Change => ({
          action: 'update',
          type: 'person',
          version,
          record: { ...person, media: [...(person.media ?? []), record.id] },
        })),
      ])
      return
    } catch (error) {
      if (!isConflict(error)) throw error
      const { conflicts } = error as ApiError
      if (conflicts.some(({ reason }) => reason === 'file_missing')) throw new FileMissing()
      if (tries === MAX_TRIES) throw error
    }
  }
}
