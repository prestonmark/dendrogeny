import type {
  ChangeAbout,
  ClearFailure,
  HistoryMedia,
  HistoryRecord,
  ImportFailure,
  Role,
} from '@dendrogeny/domain'
import type { BusyOutcome } from '../running-job.ts'
import type { CopyKey, ReadCopy } from './copies.ts'
import type { CopyStore } from './save.ts'

/**
 * What every stored entry has (ADR 0014): the user ID of whoever made it, which the API turns
 * into a name, "A former member" or "The site admin" when it's read. Never names or family data.
 */
interface StoredEntryBase {
  entryId: string
  /** When it was made, as an ISO 8601 time. */
  at: string
  userId: string
  /** The site admin made it, through the admin routes (ADR 0012). */
  admin?: true
}

/** An edit through the changes endpoint, with every record it wrote. */
export interface StoredEditEntry extends StoredEntryBase {
  kind: 'edit'
  /** The tree version the edit made. */
  treeVersion: number
  records: HistoryRecord[]
  /** What it did to photos and documents, if anything (#243). */
  media?: HistoryMedia[] | undefined
  /** The entry it undid, or whose version of a record it restored (#198). */
  about?: ChangeAbout | undefined
}

/** How many people, families and sources an import added or a clear deleted. */
export interface HistoryCounts {
  people: number
  families: number
  sources: number
}

/**
 * What a summary entry says of a change other than an edit (#209). Members are named by user
 * ID, never by email or name.
 */
export type HistorySummary =
  | { kind: 'home_person'; personId?: string }
  | { kind: 'rename' }
  | { kind: 'member_invited'; memberId: string; role: Role }
  | { kind: 'member_role'; memberId: string; role: Role }
  | { kind: 'member_removed'; memberId: string }
  | { kind: 'member_left' }
  | {
      kind: 'import'
      importId: string
      /** started: a merged import, whose entry the copies of what it changes need (#202). */
      outcome: 'started' | 'done' | 'failed'
      counts?: HistoryCounts
      /** What a merged import changed, besides what it added. */
      changed?: HistoryCounts
      failure?: ImportFailure
    }
  | {
      kind: 'clear'
      clearId: string
      outcome: 'done' | 'failed'
      counts?: HistoryCounts
      failure?: ClearFailure
      deletesTree?: true
    }
  | { kind: 'download' }
  | { kind: 'cloned' }
  | { kind: 'copied_from_tree' }
  | { kind: 'history_removed'; record: CopyKey }

export type StoredSummaryEntry = StoredEntryBase & HistorySummary

/** An entry as stored. */
export type StoredHistoryEntry = StoredEditEntry | StoredSummaryEntry

/** Who makes a change: a member by user ID, or the site admin. */
export interface HistoryAuthor {
  userId: string
  admin?: boolean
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

/** What removing a record's copies did: refused when a job holds the tree, as for other changes. */
export type RemoveOutcome = 'removed' | 'no_tree' | BusyOutcome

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
  /** Adds a summary entry, outside any other write: a download's (#209). */
  add(treeId: string, entry: StoredSummaryEntry): Promise<void>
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
  /**
   * Removes every copy of one record made until now, and records it (#211). Each change is
   * still listed, marked as removed. Copies the history function hasn't saved yet, for edits
   * made before this, never will be. Not atomic: if it throws, some copies may remain, and
   * doing it again removes them.
   */
  removeCopies(treeId: string, key: CopyKey, author: HistoryAuthor): Promise<RemoveOutcome>
}
