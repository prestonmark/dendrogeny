import { MAX_MEDIA_PER_RECORD } from '@dendrogeny/domain'
import { ApiError } from '../api.ts'
import { saveFailure } from '../people/failures.ts'
import { FileMissing } from './add-form.ts'
import { TooManyPhotos, type Holder } from './links.ts'

const TRY_AGAIN = "This couldn't be added. Check your connection, then try again."

const NOT_NAMED: Record<Holder['type'], string> = {
  person: 'Someone linked to this',
  family: 'A family linked to this',
  source: 'A source linked to this',
}

/** Why sending or saving a file failed, and what to do. */
export function addFailure(
  error: unknown,
  nameOf: (holder: Holder) => string | undefined,
  messages = {
    forbidden: 'You can no longer add photos and documents to this tree.',
    otherwise: TRY_AGAIN,
  },
): string {
  if (error instanceof TooManyPhotos) {
    const { holder } = error
    const name = nameOf(holder) || NOT_NAMED[holder.type]
    return `${name} already has ${String(MAX_MEDIA_PER_RECORD)} photos and documents, the most a ${holder.type} can have.`
  }
  if (error instanceof FileMissing) return "The file wasn't kept. Try again to send it once more."
  if (error instanceof ApiError) {
    if (error.status === 404) {
      return 'A person, family or source linked to this is no longer in the tree. Unlink it, then try again.'
    }
    switch (error.code) {
      case 'storage_full':
        return "There's no room left in this tree for this file."
      case 'file_refused':
        return "This file can't be kept: it isn't a photo or PDF the site can read safely."
      case 'not_uploaded':
        return "The file didn't arrive. Please try again."
      case 'conflict':
        return 'Someone else is changing what this is linked to. Wait a moment, then try again.'
    }
  }
  return saveFailure(error, messages)
}
