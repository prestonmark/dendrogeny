import { ApiError } from '../api.ts'
import { SESSION_ENDED } from '../ui.tsx'

/** Why the tree can't be changed just now, by the API's error code. */
export const BUSY: Readonly<Record<string, string>> = {
  import_in_progress: 'The tree is busy with an import. Try again when it has finished.',
  clear_in_progress: 'The tree is being cleared. Try again when it has finished.',
  clone_in_progress: 'The tree is still being copied. Try again when it has finished.',
}

/** Why saving failed: the session ended, the role was taken away, the tree is busy, or else. */
export function saveFailure(
  error: unknown,
  messages: { forbidden: string; otherwise: string },
): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    if (error.status === 403) return messages.forbidden
    const busy = error.code === undefined ? undefined : BUSY[error.code]
    if (busy !== undefined) return busy
  }
  return messages.otherwise
}

/** Whether saving was refused because a record changed or went since it was loaded. */
export function isConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && error.code === 'conflict'
}

/** A family, freshly loaded, no longer fits the change: someone else changed it first. */
export class FamilyChanged extends Error {}
