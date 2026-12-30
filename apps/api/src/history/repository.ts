import type { HistoryRecord } from '@dendrogeny/domain'
import type { CopyKey, ReadCopy } from './copies.ts'
import type { CopyStore } from './save.ts'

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

/** One record's copies under one entry. */
export interface RecordCopies {
  entryId: string
  copy: ReadCopy
}

export interface RecordCopiesOptions {
  cursor?: string
  limit: number
  /** Ends the page before a copy that would take its records' data past this many bytes. */
  maxBytes: number
}

/**
 * A tree's history, kept under its own partition. Edits write their entries with their
 * records, in one transaction (records/dynamodb.ts); the history function saves the copies.
 */
export interface HistoryRepository extends CopyStore {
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
  /** The tree's entries with these IDs, in no particular order; those it lacks are left out. */
  getMany(treeId: string, entryIds: string[]): Promise<StoredHistoryEntry[]>
  /** One record's copies under one entry, or undefined when none were kept. */
  getCopy(treeId: string, entryId: string, key: CopyKey): Promise<ReadCopy | undefined>
  /**
   * One record's copies, newest first. `nextCursor` is there while there may be more; throws
   * InvalidCursorError for a cursor it didn't give.
   */
  listCopies(
    treeId: string,
    key: CopyKey,
    options: RecordCopiesOptions,
  ): Promise<{ copies: RecordCopies[]; nextCursor?: string }>
}
