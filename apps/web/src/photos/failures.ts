import { MAX_MEDIA_PER_RECORD } from '@dendrogeny/domain'
import { ApiError } from '../api.ts'
import { saveFailure } from '../people/failures.ts'
import { FileMissing, TooManyPhotos } from './add-form.ts'

const TRY_AGAIN = "This couldn't be added. Check your connection, then try again."

/** Why sending or saving a file failed, and what to do. */
export function addFailure(
  error: unknown,
  nameOf: (personId: string) => string | undefined,
  messages = {
    forbidden: 'You can no longer add photos and documents to this tree.',
    otherwise: TRY_AGAIN,
  },
): string {
  if (error instanceof TooManyPhotos) {
    const name = nameOf(error.personId) || 'Someone linked to this'
    return `${name} already has ${String(MAX_MEDIA_PER_RECORD)} photos and documents, the most a person can have.`
  }
  if (error instanceof FileMissing) return "The file wasn't kept. Try again to send it once more."
  if (error instanceof ApiError) {
    if (error.status === 404) {
      return 'Someone linked to this is no longer in the tree. Unlink them, then try again.'
    }
    switch (error.code) {
      case 'storage_full':
        return "There's no room left in this tree for this file."
      case 'file_refused':
        return "This file can't be kept: it isn't a photo or PDF the site can read safely."
      case 'not_uploaded':
        return "The file didn't arrive. Please try again."
      case 'conflict':
        return 'Someone else is changing the same people. Wait a moment, then try again.'
    }
  }
  return saveFailure(error, messages)
}
