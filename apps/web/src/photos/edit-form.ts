import { formatDate, type Change, type Media, type MediaFormat } from '@dendrogeny/domain'
import { ApiError, type Api } from '../api.ts'
import { isConflict } from '../people/failures.ts'
import {
  checkLengths,
  describedBy,
  noteText,
  type DetailsErrors,
  type MediaContent,
  type PhotoDetailsForm,
} from './add-form.ts'
import {
  fetchHolder,
  isLinked,
  linkChange,
  unlinkChange,
  type Holder,
  type HolderApi,
} from './links.ts'

/* Editing what's said of a photo or document, and who it's linked to (#239). */

/** The form for a photo or document in the tree, with what it's linked to. */
export function detailsOf(
  media: Media,
  people: readonly string[],
  families: readonly string[] = [],
  sources: readonly string[] = [],
): PhotoDetailsForm {
  return {
    title: media.title ?? '',
    date: media.date ? formatDate(media.date) : '',
    place: media.place?.name ?? '',
    note: noteText(media.notes),
    others: [...people],
    families: [...families],
    sources: [...sources],
  }
}

/** The record the form describes, or its errors. What wasn't touched stays just as it was. */
export function editedMedia(
  form: PhotoDetailsForm,
  base: Media,
): { record: MediaContent } | { errors: DetailsErrors } {
  const { id, fileId, format, size, width, height } = base
  const { about, errors } = describedBy(form, base)
  const record: MediaContent = {
    id,
    fileId,
    format,
    size,
    ...(width !== undefined && { width }),
    ...(height !== undefined && { height }),
    ...about,
  }
  checkLengths(record, errors)
  return Object.keys(errors).length > 0 ? { errors } : { record }
}

const ENDINGS: Record<MediaFormat, string> = { jpeg: 'jpg', png: 'png', webp: 'webp', pdf: 'pdf' }
const MAX_NAME = 120

/** What to call a file when it's downloaded: its title, as far as a file name allows. */
export function downloadName({ title = '', format }: Pick<Media, 'title' | 'format'>): string {
  const name = Array.from(
    title
      .replace(/[\\/:*?"<>|\p{Cc}\s]+/gu, ' ')
      // A name that starts with a dot is hidden on some computers.
      .replace(/^[.\s]+|[.\s]+$/g, ''),
  )
    .slice(0, MAX_NAME)
    .join('')
  return `${name || (format === 'pdf' ? 'document' : 'photo')}.${ENDINGS[format]}`
}

export interface Edits {
  /** The version the edits are to. */
  base: Media
  record: MediaContent
  /** What to link it to, and to unlink it from. */
  link: readonly Holder[]
  unlink: readonly Holder[]
}

const DESCRIBED = ['title', 'date', 'place', 'notes'] as const
const MAX_TRIES = 3

/**
 * Saves what changed, in one change. If someone else changes a linked person, family or source
 * meanwhile, it tries again with their latest version. If they changed the photo itself, it
 * fails with the conflict, for the page to show.
 */
export async function saveEdits(
  api: HolderApi & Pick<Api, 'saveChanges'>,
  accessToken: string,
  treeId: string,
  { base, record, link, unlink }: Edits,
): Promise<void> {
  const described = DESCRIBED.some(
    (field) => JSON.stringify(record[field]) !== JSON.stringify(base[field]),
  )

  const linked = async (holder: Holder): Promise<Change[]> => {
    const found = await fetchHolder(api, accessToken, treeId, holder)
    return isLinked(found, base.id) ? [] : [linkChange(found, base.id)]
  }
  const unlinked = async (holder: Holder): Promise<Change[]> => {
    try {
      const found = await fetchHolder(api, accessToken, treeId, holder)
      return isLinked(found, base.id) ? [unlinkChange(found, base.id)] : []
    } catch (error) {
      // Deleted meanwhile, so no longer linked.
      if (error instanceof ApiError && error.status === 404) return []
      throw error
    }
  }

  for (let tries = 1; ; tries += 1) {
    const links = await Promise.all([...link.map(linked), ...unlink.map(unlinked)])
    const changes: Change[] = [
      ...(described
        ? [{ action: 'update', type: 'media', version: base.version, record } as const]
        : []),
      ...links.flat(),
    ]
    if (changes.length === 0) return
    try {
      await api.saveChanges(accessToken, treeId, changes)
      return
    } catch (error) {
      if (!isConflict(error) || isMediaConflict(error) || tries === MAX_TRIES) throw error
    }
  }
}

/** Whether saving was refused because of the photo or document itself. */
export function isMediaConflict(error: unknown): boolean {
  return isConflict(error) && (error as ApiError).conflicts.some(({ type }) => type === 'media')
}
