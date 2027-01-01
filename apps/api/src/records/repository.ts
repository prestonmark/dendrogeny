import type {
  ChangeAbout,
  ClearCounts,
  Family,
  HistoryMedia,
  ImportPlan,
  Media,
  MediaFormat,
  Person,
  RawGedcom,
  RecordType,
  Source,
} from '@dendrogeny/domain'
import type { RunningJobKind } from '../running-job.ts'

/*
 * Storage for a tree's people, families, sources and media (ADR 0002, ADR 0009, ADR 0015). Route handlers and
 * the import job see only this interface; AWS SDK code stays in the DynamoDB implementation.
 */

export interface RecordsByType {
  person: Person
  family: Family
  source: Source
  media: Media
}

/** One record with its type. */
export type TypedRecord = { [T in RecordType]: { type: T; record: RecordsByType[T] } }[RecordType]

/** A record as written: the repository sets the version. */
export type Unversioned<T> = Omit<T, 'version'>

/** One record to create, update or delete. Updates replace the whole record. */
export type RecordWrite = {
  [T in RecordType]:
    /** `deletedVersion` is where a record made again left off; the new one gets the next. */
    | {
        action: 'create'
        type: T
        record: Unversioned<RecordsByType[T]>
        deletedVersion?: number | undefined
      }
    /** `version` is the one the editor started from; the stored record gets the next. */
    | { action: 'update'; type: T; version: number; record: Unversioned<RecordsByType[T]> }
    | { action: 'delete'; type: T; id: string; version: number }
}[RecordType]

export interface RecordKey {
  type: RecordType
  id: string
}

/**
 * What a write does to a checked file (ADR 0015). Using one keeps it for good, and is refused
 * unless the tree has the file, of the format and size given, and nothing uses it. Releasing one
 * lets it go after 30 days, so the record can be put back until then.
 */
export type FileChange =
  | { action: 'use'; usedBy: RecordKey; fileId: string; format: MediaFormat; size: number }
  | { action: 'release'; usedBy: RecordKey; fileId: string }

export interface WriteOptions {
  /** Records that must exist when the write commits, such as a family's partners. */
  requireExisting?: RecordKey[]
  /** The files the writes start or stop using, each once. */
  files?: FileChange[]
  /**
   * The tree version the caller read before working out the writes, as a cascading delete
   * does (ADR 0009). The write fails if anything has changed the tree since. Without it, a
   * write that only loses a race with another write to the same tree is retried.
   */
  treeVersion?: number
  /**
   * The user making the edit. The write then records it in the tree's history, in the same
   * transaction, and marks each record it puts with the entry's ID (ADR 0014). The changes
   * endpoint always gives it.
   */
  by?: string
  /**
   * What the edit undoes, restores or merges, to label its entry (#198, #201). Only with
   * `by`. A merge's writes must delete `merged` and leave `kept`.
   */
  about?: ChangeAbout
  /** What the edit does to photos and documents, for its entry (#243). Only with `by`. */
  media?: readonly HistoryMedia[]
}

/** What a successful write did: the new tree version, and each record's new version. */
export interface WriteResult {
  treeVersion: number
  /** The history entry recording the write, when it was made with `by`. */
  entryId?: string
  records: (RecordKey & ({ version: number } | { deleted: true }))[]
}

/** A tree's META item, as the clone job needs it. */
export interface TreeState {
  version: number
  /** The background job holding the tree now, if any. */
  busy?: RunningJobKind | undefined
  homePersonId?: string | undefined
}

export interface RecordRepository {
  /** The tree's version, or undefined when the tree doesn't exist. */
  getTreeVersion(treeId: string): Promise<number | undefined>

  /** One record, or undefined when the tree has none with that ID. */
  get<T extends RecordType>(
    treeId: string,
    type: T,
    id: string,
  ): Promise<RecordsByType[T] | undefined>

  /** Every record of one type in the tree, in no particular order. */
  list<T extends RecordType>(treeId: string, type: T): Promise<RecordsByType[T][]>

  /** As `list`, for photos and documents, with when each was added, by its ID. */
  listMedia(treeId: string): Promise<{ media: Media[]; addedAt: ReadonlyMap<string, string> }>

  /**
   * Whether the tree has any person, family, source, photo, document or record kept raw. Imports need an
   * empty tree.
   */
  hasRecords(treeId: string): Promise<boolean>

  /**
   * Applies the writes all together or not at all, checking each version, and increases the
   * tree version by one. Deleting a person also removes them as the tree's home person and
   * as any member's own person, in the same transaction (ADR 0010); a merge moves both to
   * the person kept instead. Throws ConflictError,
   * TreeNotFoundError, InvalidRecordError,
   * RecordTooLargeError or ChangeTooLargeError, and changes nothing when it does.
   */
  write(treeId: string, writes: RecordWrite[], options?: WriteOptions): Promise<WriteResult>

  /**
   * For imports and clones: stores new records at version 1 in batches, retrying what DynamoDB
   * doesn't get to. Not atomic, and doesn't change the tree version; the job does that once at
   * the end. Throws DeadlineReachedError before a batch once `stopAt`, if given, has come.
   */
  putMany(
    treeId: string,
    records: {
      [T in RecordType]: { type: T; record: Unversioned<RecordsByType[T]> }
    }[RecordType][],
    options?: { stopAt?: Date },
  ): Promise<void>

  /**
   * For merged imports (#202), whose job holds the tree: adds the new records, updates the
   * tree's own from the versions the plan was made from, and adds records kept raw after those
   * there. Updates carry the import's history entry, so copies are kept of what they change.
   * People and sources go before the families and people that name them. Every record is checked
   * before the first is written, but writing isn't atomic, and doesn't change the tree version.
   * Throws DeadlineReachedError once `stopAt` has come.
   */
  applyImport(
    treeId: string,
    plan: Pick<ImportPlan, 'creates' | 'updates' | 'raw'>,
    options: { entryId: string; stopAt: Date },
  ): Promise<void>

  /** For import clean-up: deletes in batches. Not atomic. */
  deleteMany(treeId: string, keys: RecordKey[]): Promise<void>

  /**
   * For imports and clones: stores records the model doesn't hold, such as repositories and submitters,
   * whole and in file order, so export can write them back (ADR 0008). Not atomic, and
   * doesn't change the tree version. `stopAt` is as for putMany.
   */
  putRawRecords(treeId: string, records: RawGedcom[], options?: { stopAt?: Date }): Promise<void>

  /** The records kept raw, in the order they were stored. */
  listRawRecords(treeId: string): Promise<RawGedcom[]>

  /** For import clean-up: deletes every record kept raw. Not atomic. */
  deleteRawRecords(treeId: string): Promise<void>

  /** Which background job holds the tree now, if any (ADR 0009). */
  runningJob(treeId: string): Promise<RunningJobKind | undefined>

  /**
   * The tree's version, running job and home person as they are at one moment, or undefined when
   * the tree doesn't exist. Imports and clears change records without moving the version until
   * they finish, so a consistent copy needs both checked (#199).
   */
  getTreeState(treeId: string): Promise<TreeState | undefined>

  /**
   * For the clear function: deletes every person, family, source, media record, record kept raw,
   * import job and "not the same person" mark in the tree, keeping its META item, members and clear jobs. First removes the home
   * person and every member's own person (ADR 0010). Not atomic, and leaves the
   * tree version and mark to the clear job. Throws DeadlineReachedError before a batch once
   * `stopAt` has come, so the job can fail before its function times out.
   */
  deleteAll(treeId: string, options: { stopAt: Date }): Promise<ClearCounts>
}

/** The largest record stored, as UTF-8 JSON: well under DynamoDB's 400 KB item limit. */
export const MAX_RECORD_BYTES = 300_000

// --- Errors. Messages hold types, IDs and counts only, never record contents. ---

export interface Conflict extends RecordKey {
  /**
   * changed: the stored version differs from the one given. deleted: the record to update or
   * delete has gone. exists: a record to create already exists. missing: a required record
   * doesn't exist. file_missing: a media record to create, or a person's new main photo, has no
   * checked file it can use.
   */
  reason: 'changed' | 'deleted' | 'exists' | 'missing' | 'file_missing'
  /** The stored version, when there is a stored record. */
  currentVersion?: number
}

/** Nothing was written, because records or the tree changed since the caller read them. */
export class ConflictError extends Error {
  override name = 'ConflictError'
  readonly conflicts: Conflict[]
  /** The tree changed since the `treeVersion` given in the write options. */
  readonly treeChanged: boolean

  constructor(conflicts: Conflict[], treeChanged = false) {
    super(
      `Write conflicts: ${String(conflicts.length)} record(s)${treeChanged ? ', tree changed' : ''}`,
    )
    this.conflicts = conflicts
    this.treeChanged = treeChanged
  }
}

export class TreeNotFoundError extends Error {
  override name = 'TreeNotFoundError'
}

/** Nothing was written, because a background job holds the tree (ADR 0009). */
export class TreeBusyError extends Error {
  override name = 'TreeBusyError'
  readonly job: RunningJobKind

  constructor(job: RunningJobKind) {
    super(`The tree is busy with a ${job}`)
    this.job = job
  }
}

/** Items stayed unprocessed through every try at a batch write. */
export class BatchWriteIncompleteError extends Error {
  override name = 'BatchWriteIncompleteError'
}

/** Writing or deleting in batches stopped because its stop time came. */
export class DeadlineReachedError extends Error {
  override name = 'DeadlineReachedError'
}

/** A path into the record and the Zod issue code: never the value. */
export interface RecordIssue {
  path: (string | number)[]
  code: string
}

/** A record to write fails its schema. */
export class InvalidRecordError extends Error {
  override name = 'InvalidRecordError'
  readonly key: RecordKey
  readonly issues: RecordIssue[]

  constructor(key: RecordKey, issues: RecordIssue[]) {
    super(`Invalid ${key.type} ${key.id}: ${String(issues.length)} issue(s)`)
    this.key = key
    this.issues = issues
  }
}

/** A stored record fails its schema when read. */
export class InvalidStoredRecordError extends Error {
  override name = 'InvalidStoredRecordError'
  readonly key: RecordKey

  constructor(key: RecordKey) {
    super(`Stored ${key.type} ${key.id} is invalid`)
    this.key = key
  }
}

/** A record is too large to store safely (ADR 0009: 300 KB as JSON). */
export class RecordTooLargeError extends Error {
  override name = 'RecordTooLargeError'
  readonly key: RecordKey
  readonly bytes: number

  constructor(key: RecordKey, bytes: number) {
    super(`${key.type} ${key.id} is ${String(bytes)} bytes as JSON`)
    this.key = key
    this.bytes = bytes
  }
}

/** A stored record kept raw fails its schema when read. */
export class InvalidStoredRawRecordError extends Error {
  override name = 'InvalidStoredRawRecordError'
}

/** A record kept raw is too large to store, by its place in the file's other records. */
export class RawRecordTooLargeError extends Error {
  override name = 'RawRecordTooLargeError'
  readonly index: number
  readonly bytes: number

  constructor(index: number, bytes: number) {
    super(`Raw record ${String(index)} is ${String(bytes)} bytes as JSON`)
    this.index = index
    this.bytes = bytes
  }
}

/** A write is too big for one DynamoDB transaction: 100 items or about 4 MB. */
export class ChangeTooLargeError extends Error {
  override name = 'ChangeTooLargeError'
}

/** A write names the same record twice, which one transaction can't do. */
export class DuplicateWriteError extends Error {
  override name = 'DuplicateWriteError'
  readonly key: RecordKey

  constructor(key: RecordKey) {
    super(`${key.type} ${key.id} appears twice in one write`)
    this.key = key
  }
}
