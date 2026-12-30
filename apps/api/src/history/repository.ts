import type { HistoryRecord } from '@dendrogeny/domain'

/**
 * An entry as stored (ADR 0014): the user ID of whoever made it, which the API turns into a
 * name or "A former member" when it's read. Never names or family data.
 */
export interface StoredHistoryEntry {
  entryId: string
  /** When it was made, as an ISO 8601 time. */
  at: string
  kind: 'edit'
  userId: string
  /** The tree version the edit made. */
  treeVersion: number
  records: HistoryRecord[]
}

export interface HistoryPageOptions {
  /** Where the last page ended, as the last page gave it. */
  cursor?: string
  limit: number
}

/**
 * A tree's history, kept under its own partition. Edits write their entries with their
 * records, in one transaction (records/dynamodb.ts); this only reads them.
 */
export interface HistoryRepository {
  /**
   * The tree's entries, newest first. `nextCursor` is there while there may be more; throws
   * InvalidCursorError for a cursor it didn't give.
   */
  list(
    treeId: string,
    options: HistoryPageOptions,
  ): Promise<{ entries: StoredHistoryEntry[]; nextCursor?: string }>
  /** One entry of the tree, or undefined when the tree has no such entry. */
  get(treeId: string, entryId: string): Promise<StoredHistoryEntry | undefined>
}
