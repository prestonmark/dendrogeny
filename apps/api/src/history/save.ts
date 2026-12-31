import type { CopyKey, StoredCopies } from './copies.ts'
import type { StoredEditEntry } from './repository.ts'
import type { MediaStorage, StoredFile } from '../media/storage.ts'
import { readStreamRecord, removedFileOf, type StreamWork } from './stream.ts'

/**
 * What putting a copy did: saved; already there from this stream record; already there from
 * another one; not saved because its entry doesn't exist, as once the tree is deleted; or not
 * saved because the record's history has been removed since the entry (#211).
 */
export type SaveOutcome = 'saved' | 'already' | 'taken' | 'no_entry' | 'removed'

/** A record's copies to save under an entry, with the stream position they came from. */
export interface CopyToSave {
  key: CopyKey
  copies: StoredCopies
  sequence: string
}

/** DynamoDB kept refusing the copies because it was busy: they may be saved later. */
export class HistoryBusyError extends Error {
  override name = 'HistoryBusyError'
}

/** Where the history function keeps copies (history/dynamodb.ts). */
export interface CopyStore {
  /** Puts a record's copies under an entry, only while the entry exists and once. */
  saveCopy(
    treeId: string,
    entryId: string,
    key: CopyKey,
    copies: StoredCopies,
    sequence: string,
  ): Promise<SaveOutcome>
  /**
   * The same for many records under one entry, in as few transactions as it can, answering for
   * each in order. Two transactions can't use the entry at once, so saving them one by one
   * keeps thousands under one entry, as a merged import has, from being saved in good time
   * (#227). If one can't be saved, others may not have been.
   */
  saveTogether(
    treeId: string,
    entryId: string,
    copies: readonly CopyToSave[],
  ): Promise<SaveOutcome[]>
  /** The tree's edit entries made between two times, oldest first: only edits delete records. */
  entriesBetween(treeId: string, from: Date, to: Date): Promise<StoredEditEntry[]>
}

export interface SaveCounts {
  saved: number
  already: number
  skipped: number
  invalid: number
  noEntry: number
  /** Refused because the record's history was removed after the edit (#211). */
  removed: number
  failed: number
}

export interface SaveSummary {
  counts: SaveCounts
  /** The stream position of the first record that failed, to retry the batch from. */
  firstFailure?: string
}

/**
 * How far around a deletion's time its entry is looked for. The entry's time is taken before
 * its transaction, which retries for a few seconds at most; DynamoDB Local gives the stream's
 * times to the minute.
 */
const LOOK_BEFORE_MS = 5 * 60_000
const LOOK_AFTER_MS = 2 * 60_000

/** How many trees' copies are saved at once. */
const CONCURRENCY = 10

type Deletion = Extract<StreamWork, { kind: 'delete' }>
type Edit = Extract<StreamWork, { kind: 'edit' }>

/** A piece of the batch's work, and where it is in the batch. */
interface Numbered<T> {
  index: number
  item: T
}

/** What a batch holds for one tree. */
interface TreeWork {
  /** By the entry that made them. */
  edits: Map<string, [Numbered<Edit>, ...Numbered<Edit>[]]>
  deletions: Numbered<Deletion>[]
}

const newTreeWork = (): TreeWork => ({ edits: new Map(), deletions: [] })

function copyToSave({ type, id, before, after, sequence }: Edit): CopyToSave {
  return { key: { type, id }, copies: { ...(before && { before }), after }, sequence }
}

/** Saves the copies a batch of stream records calls for (ADR 0014, #196). */
export async function saveCopies(store: CopyStore, records: unknown[]): Promise<SaveSummary> {
  const counts: SaveCounts = {
    saved: 0,
    already: 0,
    skipped: 0,
    invalid: 0,
    noEntry: 0,
    removed: 0,
    failed: 0,
  }
  const work = records.map(readStreamRecord)
  const failedAt: number[] = []

  // Each tree's entries around its deletions, read once for the batch.
  const deletionsByTree = new Map<string, Deletion[]>()
  for (const item of work) {
    if (item.kind !== 'delete') continue
    deletionsByTree.set(item.treeId, [...(deletionsByTree.get(item.treeId) ?? []), item])
  }
  const entriesByTree = new Map<string, Promise<StoredEditEntry[]>>()
  for (const [treeId, deletions] of deletionsByTree) {
    const times = deletions.map((deletion) => deletion.at.getTime())
    entriesByTree.set(
      treeId,
      store.entriesBetween(
        treeId,
        new Date(Math.min(...times) - LOOK_BEFORE_MS),
        new Date(Math.max(...times) + LOOK_AFTER_MS),
      ),
    )
  }

  /** Saves a deletion's copy under its entry. */
  async function saveDeletion(item: Deletion): Promise<SaveOutcome> {
    const key = { type: item.type, id: item.id }
    const entries = (await entriesByTree.get(item.treeId)) ?? []
    const candidates = entries.filter((entry) =>
      entry.records.some(
        (record) =>
          record.type === item.type &&
          record.id === item.id &&
          record.action === 'delete' &&
          record.version === item.before.version,
      ),
    )
    // A record deleted, made again with its ID and deleted again soon after matches two
    // entries: the first whose copy isn't another deletion's is this one's. Once refused as
    // removed it goes no further, or removed details could be saved under a later entry.
    for (const entry of candidates) {
      const outcome = await store.saveCopy(
        item.treeId,
        entry.entryId,
        key,
        { before: item.before },
        item.sequence,
      )
      if (outcome === 'saved' || outcome === 'already' || outcome === 'removed') return outcome
    }
    return 'no_entry'
  }

  /** Records that some of the batch failed, all for one reason. */
  function fail(indexes: readonly number[], error: unknown): void {
    counts.failed += indexes.length
    failedAt.push(...indexes)
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'history_copy_failed',
        errorType: error instanceof Error ? error.name : 'unknown',
        records: indexes.length,
      }),
    )
  }

  /**
   * Saves one tree's copies a step at a time, as they often share an entry: each entry's edits
   * together, then the deletions in stream order, so two of one record take their entries in
   * turn.
   */
  async function saveTree({ edits, deletions }: TreeWork): Promise<void> {
    const left = new Set([...[...edits.values()].flat(), ...deletions].map(({ index }) => index))
    const settle = (index: number, outcome: SaveOutcome) => {
      left.delete(index)
      if (outcome === 'no_entry') counts.noEntry += 1
      else counts[outcome === 'taken' ? 'already' : outcome] += 1
    }
    /** Saves one record's copy, which may fail without stopping the rest. */
    const saveOne = async (index: number, save: () => Promise<SaveOutcome>) => {
      try {
        settle(index, await save())
      } catch (error) {
        if (error instanceof HistoryBusyError) throw error
        left.delete(index)
        fail([index], error)
      }
    }

    try {
      for (const [entryId, group] of edits) {
        const { treeId } = group[0].item
        const copies = group.map(({ item }) => copyToSave(item))
        try {
          const outcomes = await store.saveTogether(treeId, entryId, copies)
          group.forEach(({ index }, n) => {
            settle(index, outcomes[n] ?? 'no_entry')
          })
        } catch (error) {
          if (error instanceof HistoryBusyError) throw error
          // One that can't be saved fails them all, so the others are tried without it.
          for (const [n, { key, copies: both, sequence }] of copies.entries()) {
            await saveOne(group[n]?.index ?? 0, () =>
              store.saveCopy(treeId, entryId, key, both, sequence),
            )
          }
        }
      }
      for (const { index, item } of deletions) await saveOne(index, () => saveDeletion(item))
    } catch (error) {
      // DynamoDB is too busy: waiting for each of the rest could outlast the function.
      fail([...left], error)
    }
  }

  const trees = new Map<string, TreeWork>()
  work.forEach((item, index) => {
    if (item.kind === 'skip') {
      counts[item.reason === 'invalid' ? 'invalid' : 'skipped'] += 1
      return
    }
    const tree = trees.get(item.treeId) ?? newTreeWork()
    trees.set(item.treeId, tree)
    if (item.kind === 'delete') {
      tree.deletions.push({ index, item })
      return
    }
    const group = tree.edits.get(item.entryId)
    if (group) group.push({ index, item })
    else tree.edits.set(item.entryId, [{ index, item }])
  })
  const queue = [...trees.values()]
  const worker = async () => {
    for (let tree = queue.shift(); tree; tree = queue.shift()) await saveTree(tree)
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))

  const firstFailure = failedAt.length > 0 ? sequenceOf(records[Math.min(...failedAt)]) : undefined
  return { counts, ...(firstFailure !== undefined && { firstFailure }) }
}

function sequenceOf(record: unknown): string | undefined {
  const sequence = (record as { dynamodb?: { SequenceNumber?: unknown } } | undefined)?.dynamodb
    ?.SequenceNumber
  return typeof sequence === 'string' ? sequence : undefined
}

/** Lambda's answer for a stream batch: where to retry from, if anything failed. */
export interface StreamBatchResponse {
  batchItemFailures: { itemIdentifier: string }[]
}

/** Deletes the files whose items a batch says have gone, and gives where the first failed. */
async function deleteRemovedFiles(
  files: Pick<MediaStorage, 'deleteFiles'>,
  records: unknown[],
): Promise<string | undefined> {
  const removed = records.flatMap((record) => {
    const file = removedFileOf(record)
    return file ? [{ record, file }] : []
  })
  if (removed.length === 0) return undefined

  const keyOf = ({ treeId, fileId }: StoredFile) => `${treeId}/${fileId}`
  let failed: Set<string>
  try {
    failed = new Set((await files.deleteFiles(removed.map(({ file }) => file))).map(keyOf))
  } catch (error) {
    const errorType = error instanceof Error ? error.name : 'unknown'
    console.error(JSON.stringify({ level: 'error', event: 'file_deletion_failed', errorType }))
    failed = new Set(removed.map(({ file }) => keyOf(file)))
  }
  const left = removed.filter(({ file }) => failed.has(keyOf(file)))
  const counts = { deleted: removed.length - left.length, failed: left.length }
  console.info(JSON.stringify({ level: 'info', event: 'files_deleted', ...counts }))
  return left[0] && sequenceOf(left[0].record)
}

export interface HistoryFunctionDependencies {
  copies: CopyStore
  /** The media bucket, which loses a file once its item goes (ADR 0015). */
  files: Pick<MediaStorage, 'deleteFiles'>
}

/**
 * Handles one batch from the stream: saves copies of changed records, and deletes files that
 * have gone. A failure is reported from the first record that failed, so Lambda retries from
 * there; both are idempotent, so the records after it are safe to redo. Logs only counts and
 * error types.
 */
export async function handleStreamEvent(
  { copies, files }: HistoryFunctionDependencies,
  event: unknown,
): Promise<StreamBatchResponse> {
  const records = (event as { Records?: unknown } | undefined)?.Records
  if (!Array.isArray(records)) {
    console.error(JSON.stringify({ level: 'error', event: 'history_event_invalid' }))
    return { batchItemFailures: [] }
  }
  const [{ counts, firstFailure }, firstFile] = await Promise.all([
    saveCopies(copies, records),
    deleteRemovedFiles(files, records),
  ])
  console.info(JSON.stringify({ level: 'info', event: 'history_copies', ...counts }))
  const failures = [firstFailure, firstFile].filter((sequence) => sequence !== undefined)
  // Whichever comes first in the batch, which is in the stream's order.
  const first = records.map(sequenceOf).find((sequence) => failures.some((one) => one === sequence))
  return { batchItemFailures: first === undefined ? [] : [{ itemIdentifier: first }] }
}
