import type { CopyKey, StoredCopies } from './copies.ts'
import type { StoredEditEntry } from './repository.ts'
import { readStreamRecord, type StreamWork } from './stream.ts'

/**
 * What putting a copy did: saved; already there from this stream record; already there from
 * another one; not saved because its entry doesn't exist, as once the tree is deleted; or not
 * saved because the record's history has been removed since the entry (#211).
 */
export type SaveOutcome = 'saved' | 'already' | 'taken' | 'no_entry' | 'removed'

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

/** How many records are saved at once. */
const CONCURRENCY = 10

type Deletion = Extract<StreamWork, { kind: 'delete' }>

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

  async function saveDeletion(item: Deletion): Promise<void> {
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
      if (outcome === 'saved' || outcome === 'already' || outcome === 'removed') {
        counts[outcome] += 1
        return
      }
    }
    counts.noEntry += 1
  }

  async function saveEdit(item: Extract<StreamWork, { kind: 'edit' }>): Promise<void> {
    const outcome = await store.saveCopy(
      item.treeId,
      item.entryId,
      { type: item.type, id: item.id },
      { ...(item.before && { before: item.before }), after: item.after },
      item.sequence,
    )
    if (outcome === 'no_entry') counts.noEntry += 1
    else counts[outcome === 'taken' ? 'already' : outcome] += 1
  }

  async function handle(index: number): Promise<void> {
    const item = work[index]
    if (!item) return
    try {
      if (item.kind === 'skip') {
        counts[item.reason === 'invalid' ? 'invalid' : 'skipped'] += 1
      } else if (item.kind === 'delete') {
        await saveDeletion(item)
      } else {
        await saveEdit(item)
      }
    } catch (error) {
      counts.failed += 1
      failedAt.push(index)
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'history_copy_failed',
          errorType: error instanceof Error ? error.name : 'unknown',
        }),
      )
    }
  }

  // One record's writes are saved in stream order, so two deletions of it take their entries
  // in turn; different records are saved side by side.
  const byRecord = new Map<string, number[]>()
  work.forEach((item, index) => {
    const key =
      item.kind === 'skip' ? `skip#${String(index)}` : `${item.treeId}#${item.type}#${item.id}`
    byRecord.set(key, [...(byRecord.get(key) ?? []), index])
  })
  const queues = [...byRecord.values()]
  let next = 0
  const worker = async () => {
    while (next < queues.length) {
      const queue = queues[next] ?? []
      next += 1
      for (const index of queue) await handle(index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queues.length) }, worker))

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

/**
 * Handles one batch from the stream. A failure is reported from the first record that failed,
 * so Lambda retries from there; saving is idempotent, so the records after it are safe to
 * redo. Logs only counts and error types.
 */
export async function handleStreamEvent(
  store: CopyStore,
  event: unknown,
): Promise<StreamBatchResponse> {
  const records = (event as { Records?: unknown } | undefined)?.Records
  if (!Array.isArray(records)) {
    console.error(JSON.stringify({ level: 'error', event: 'history_event_invalid' }))
    return { batchItemFailures: [] }
  }
  const { counts, firstFailure } = await saveCopies(store, records)
  console.info(JSON.stringify({ level: 'info', event: 'history_copies', ...counts }))
  return {
    batchItemFailures: firstFailure === undefined ? [] : [{ itemIdentifier: firstFailure }],
  }
}
