import {
  HISTORY_PAGE_SIZE,
  RECORD_HISTORY_PAGE_SIZE,
  type Media,
  type Person,
} from '@dendrogeny/domain'
import type { CopyKey } from './copies.ts'
import type { HistoryRepository } from './repository.ts'

/** The most bytes of copies read at a time. */
const READ_BYTES = 3_000_000

/**
 * The files named in what the history kept of a record (#243): a photo or document's own, or the
 * main photos a person has had. Some may be in use.
 */
export async function filesInHistory(
  history: Pick<HistoryRepository, 'list' | 'listCopies'>,
  treeId: string,
  key: CopyKey,
): Promise<string[]> {
  if (key.type !== 'media' && key.type !== 'person') return []
  const found = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await history.listCopies(treeId, key, {
      ...(cursor !== undefined && { cursor }),
      limit: RECORD_HISTORY_PAGE_SIZE,
      maxBytes: READ_BYTES,
    })
    for (const { copy } of page.copies) {
      if (copy.removed) continue
      for (const record of [copy.before, copy.after]) {
        const fileId =
          key.type === 'media'
            ? (record as Media | undefined)?.fileId
            : (record as Person | undefined)?.mainPhoto?.fileId
        if (fileId !== undefined) found.add(fileId)
      }
    }
    cursor = page.nextCursor
    // A photo's file never changes.
  } while (cursor !== undefined && !(key.type === 'media' && found.size > 0))

  if (key.type === 'media' && found.size === 0) {
    // One deleted so recently that no copy is saved yet is named in the latest entries.
    const { entries } = await history.list(treeId, { limit: HISTORY_PAGE_SIZE })
    for (const entry of entries) {
      const media = entry.kind === 'edit' ? (entry.media ?? []) : []
      for (const { id, fileId } of media) if (id === key.id) found.add(fileId)
    }
  }
  return [...found]
}
