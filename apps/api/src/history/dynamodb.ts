import {
  CLEAR_FAILURES,
  HISTORY_OUTCOMES,
  IMPORT_OUTCOMES,
  RECORD_TYPES,
  IMPORT_FAILURES,
  changeAboutSchema,
  historyMediaSchema,
  historyRecordSchema,
  roleSchema,
} from '@dendrogeny/domain'
import {
  BatchGetCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  type BatchGetCommandOutput,
  type GetCommandOutput,
  type PutCommandOutput,
  type QueryCommandOutput,
  type TransactWriteCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { z } from 'zod'
import { InvalidCursorError } from '../paging.ts'
import { busyOutcome } from '../running-job.ts'
import { backoff, refusedAsBusy } from '../transaction-busy.ts'
import {
  copyItems,
  copySortKey,
  readCopy,
  recordCopiesPrefix,
  removedCopyItem,
  type CopyKey,
} from './copies.ts'
import { entryIdAt } from './ids.ts'
import type {
  HistoryRepository,
  RecordCopies,
  StoredEditEntry,
  StoredHistoryEntry,
} from './repository.ts'
import { HistoryBusyError, type SaveOutcome } from './save.ts'
import { summaryEntry } from './summary.ts'

export interface HistoryDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: PutCommand): Promise<PutCommandOutput>
  send(command: QueryCommand): Promise<QueryCommandOutput>
  send(command: BatchGetCommand): Promise<BatchGetCommandOutput>
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
}

export interface DynamoHistoryOptions {
  client: HistoryDocumentClient
  tableName: string
  /** The current time; tests may fix it. */
  now?: () => Date
  /** Pause before trying again while DynamoDB is busy; tests may pass one that returns. */
  wait?: (attempt: number) => Promise<void>
}

/** The partition key of a tree's history: apart from the tree's own items (ADR 0014). */
export function historyKey(treeId: string): string {
  return `HIST#${treeId}`
}

const ENTRY_PREFIX = 'ENTRY#'

/** The keys of one entry. */
export function entryKey(treeId: string, entryId: string) {
  return { PK: historyKey(treeId), SK: `${ENTRY_PREFIX}${entryId}` }
}

/**
 * The key of the mark that a record's history was removed (#211). Its `through` is the
 * removal's entry ID: copies for entries up to it are never saved again.
 */
function removalKey(treeId: string, { type, id }: CopyKey) {
  return { PK: historyKey(treeId), SK: `REMOVED#${type}#${id}` }
}

/** An entry as a DynamoDB item, for the transaction that makes the change. */
export function entryItem(treeId: string, entry: StoredHistoryEntry): Record<string, unknown> {
  // The document client refuses undefined, which optional fields can be.
  const defined = Object.entries(entry).filter(([, value]) => value !== undefined)
  return { ...entryKey(treeId, entry.entryId), ...Object.fromEntries(defined) }
}

/** The transaction item that puts an entry, only if its ID is new. */
export function entryPut(tableName: string, treeId: string, entry: StoredHistoryEntry) {
  return {
    Put: {
      TableName: tableName,
      Item: entryItem(treeId, entry),
      ConditionExpression: 'attribute_not_exists(PK)',
    },
  }
}

const countsSchema = z.object({
  people: z.number().int().min(0),
  families: z.number().int().min(0),
  sources: z.number().int().min(0),
})

const base = {
  entryId: z.uuid(),
  at: z.string(),
  userId: z.string().min(1),
  admin: z.literal(true).optional(),
}

const storedEditSchema = z.object({
  ...base,
  kind: z.literal('edit'),
  treeVersion: z.number().int().min(0),
  records: z.array(historyRecordSchema),
  media: z.array(historyMediaSchema).optional(),
  about: changeAboutSchema.optional(),
})

const storedEntrySchema = z.discriminatedUnion('kind', [
  storedEditSchema,
  z.object({ ...base, kind: z.literal('home_person'), personId: z.string().optional() }),
  z.object({ ...base, kind: z.literal('rename') }),
  z.object({
    ...base,
    kind: z.literal('member_invited'),
    memberId: z.string().min(1),
    role: roleSchema,
  }),
  z.object({
    ...base,
    kind: z.literal('member_role'),
    memberId: z.string().min(1),
    role: roleSchema,
  }),
  z.object({ ...base, kind: z.literal('member_removed'), memberId: z.string().min(1) }),
  z.object({ ...base, kind: z.literal('member_left') }),
  z.object({
    ...base,
    kind: z.literal('import'),
    importId: z.string().min(1),
    outcome: z.enum(IMPORT_OUTCOMES),
    counts: countsSchema.optional(),
    changed: countsSchema.optional(),
    failure: z.enum(IMPORT_FAILURES).optional(),
  }),
  z.object({
    ...base,
    kind: z.literal('clear'),
    clearId: z.string().min(1),
    outcome: z.enum(HISTORY_OUTCOMES),
    counts: countsSchema.optional(),
    failure: z.enum(CLEAR_FAILURES).optional(),
    deletesTree: z.literal(true).optional(),
  }),
  z.object({ ...base, kind: z.literal('download') }),
  z.object({ ...base, kind: z.literal('cloned') }),
  z.object({ ...base, kind: z.literal('copied_from_tree') }),
  z.object({
    ...base,
    kind: z.literal('history_removed'),
    record: z.object({ type: z.enum(RECORD_TYPES), id: z.string().min(1) }),
  }),
])

function decode(item: Record<string, unknown>): StoredHistoryEntry {
  return storedEntrySchema.parse(item)
}

/** The cursor for the page after this entry: opaque to the caller. */
function encodeCursor(entryId: string): string {
  return Buffer.from(JSON.stringify({ entryId })).toString('base64url')
}

/** The entry a cursor names, or InvalidCursorError for anything this repository didn't give. */
function decodeCursor(cursor: string): string {
  try {
    const parsed = z
      .strictObject({ entryId: z.uuid() })
      .safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')))
    if (parsed.success) return parsed.data.entryId
  } catch {
    // Not base64url JSON: refused below.
  }
  throw new InvalidCursorError()
}

interface CancellationReason {
  Code?: string
  /** The item as it was, in DynamoDB's own JSON: the document client leaves it so. */
  Item?: { sequence?: { S?: string } }
}

function cancellationReasons(error: unknown): CancellationReason[] | undefined {
  if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') return undefined
  return (error as { CancellationReasons?: CancellationReason[] }).CancellationReasons ?? []
}

const ZEROS = new Uint8Array(10)
const ONES = new Uint8Array(10).fill(0xff)
/** How many entries one BatchGetItem request reads. */
const BATCH_GET_LIMIT = 100
/** How many copy items one query of a record's copies reads at a time. */
const COPY_QUERY_LIMIT = 25
/**
 * How many entries' copies one transaction removes. Each entry's may be two items of up to
 * MAX_COPY_ITEM_BYTES, and a transaction takes 4 MB.
 */
const REMOVE_ENTRIES = 5
/** How many of those transactions run at once. */
const REMOVE_CONCURRENCY = 5

/** How many times a transaction is sent while DynamoDB is busy: up to about 6 seconds in all. */
const MAX_SAVE_ATTEMPTS = 7
/** The most items a transaction takes, but for the entry. */
const MAX_COPY_PARTS = 99
/** The most compressed bytes of copies in a transaction, which takes 4 MB with everything else. */
const MAX_TRANSACTION_BYTES = 3_500_000

/** A record's copies as the items to put, and what came of it. */
interface ItemsToSave {
  key: CopyKey
  sequence: string
  items: Record<string, unknown>[]
  outcome: SaveOutcome | undefined
}

/** Splits copies into groups that each fit in a transaction with the check of their entry. */
function transactionsOf(copies: ItemsToSave[]): ItemsToSave[][] {
  const groups: ItemsToSave[][] = []
  let parts = 0
  let bytes = 0
  for (const copy of copies) {
    // Its items, and the check that its record's history wasn't removed.
    const itsParts = copy.items.length + 1
    const itsBytes = copy.items.reduce(
      (total, item) => total + (item.copy instanceof Uint8Array ? item.copy.byteLength : 0),
      0,
    )
    const group = groups.at(-1)
    if (group && parts + itsParts <= MAX_COPY_PARTS && bytes + itsBytes <= MAX_TRANSACTION_BYTES) {
      group.push(copy)
      parts += itsParts
      bytes += itsBytes
    } else {
      groups.push([copy])
      parts = itsParts
      bytes = itsBytes
    }
  }
  return groups
}

export function createDynamoHistoryRepository({
  client,
  tableName,
  now = () => new Date(),
  wait = backoff,
}: DynamoHistoryOptions): HistoryRepository {
  /** Every item of a query, page by page as they're needed. */
  async function* queryItems(
    input: Omit<ConstructorParameters<typeof QueryCommand>[0], 'TableName'>,
  ): AsyncGenerator<Record<string, unknown>> {
    let startKey = input.ExclusiveStartKey
    do {
      const page = await client.send(
        new QueryCommand({
          ...input,
          TableName: tableName,
          ConsistentRead: true,
          ...(startKey && { ExclusiveStartKey: startKey }),
        }),
      )
      yield* page.Items ?? []
      startKey = page.LastEvaluatedKey
    } while (startKey)
  }

  async function copyItemsOf(treeId: string, entryId: string, key: CopyKey) {
    const items: Record<string, unknown>[] = []
    for await (const item of queryItems({
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :copy)',
      ExpressionAttributeValues: {
        ':pk': historyKey(treeId),
        ':copy': copySortKey(key, entryId),
      },
    })) {
      // A longer entry ID can't share the prefix: UUIDs are all one length.
      items.push(item)
    }
    return items
  }

  /** Leaves word that an entry's copy was removed, for one that was never saved. */
  async function putRemoved(treeId: string, entryId: string, key: CopyKey): Promise<void> {
    try {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: removedCopyItem(treeId, entryId, key),
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      )
    } catch (error) {
      // Already there, as when a batch from the stream comes again.
      if (!(error instanceof Error && error.name === 'ConditionalCheckFailedException')) throw error
    }
  }

  /**
   * Saves copies in one transaction, leaving out those that turn out to be there already, or
   * whose record's history has been removed, and trying again while DynamoDB is busy.
   */
  async function saveInOne(treeId: string, entryId: string, copies: ItemsToSave[]): Promise<void> {
    let left = copies
    let attempt = 1
    while (left.length > 0) {
      // What each item of the transaction, after the entry, is for.
      const parts = left.flatMap((copy) => [
        { copy, item: undefined },
        ...copy.items.map((item) => ({ copy, item })),
      ])
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              // Only while the entry exists, so a copy never outlives a deleted tree's history.
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: entryKey(treeId, entryId),
                  ConditionExpression: 'attribute_exists(PK)',
                },
              },
              ...parts.map(({ copy, item }) =>
                item === undefined
                  ? // Never for an edit made before the record's history was removed (#211).
                    {
                      ConditionCheck: {
                        TableName: tableName,
                        Key: removalKey(treeId, copy.key),
                        ConditionExpression: 'attribute_not_exists(PK) OR through < :entryId',
                        ExpressionAttributeValues: { ':entryId': entryId },
                      },
                    }
                  : {
                      Put: {
                        TableName: tableName,
                        Item: item,
                        ConditionExpression: 'attribute_not_exists(PK)',
                        ReturnValuesOnConditionCheckFailure: 'ALL_OLD' as const,
                      },
                    },
              ),
            ],
          }),
        )
        for (const copy of left) copy.outcome = 'saved'
        return
      } catch (error) {
        if (refusedAsBusy(error)) {
          if (attempt >= MAX_SAVE_ATTEMPTS) throw new HistoryBusyError()
          await wait(attempt)
          attempt += 1
          continue
        }
        const reasons = cancellationReasons(error)
        if (!reasons) throw error
        const failed = (reason?: CancellationReason) => reason?.Code === 'ConditionalCheckFailed'
        if (failed(reasons[0])) {
          for (const copy of left) copy.outcome = 'no_entry'
          return
        }
        for (const [n, { copy, item }] of parts.entries()) {
          const reason = reasons[n + 1]
          if (!failed(reason) || copy.outcome !== undefined) continue
          if (item === undefined) {
            await putRemoved(treeId, entryId, copy.key)
            copy.outcome = 'removed'
          } else {
            // Already there: from this stream record when it came before, or from another one.
            copy.outcome = reason?.Item?.sequence?.S === copy.sequence ? 'already' : 'taken'
          }
        }
        const rest = left.filter(({ outcome }) => outcome === undefined)
        if (rest.length === left.length) throw error
        left = rest
      }
    }
  }

  const saveTogether: HistoryRepository['saveTogether'] = async (treeId, entryId, copies) => {
    const all = copies.map(({ key, copies: both, sequence }): ItemsToSave => ({
      key,
      sequence,
      items: copyItems(treeId, entryId, key, both, sequence),
      outcome: undefined,
    }))
    // One after another: two at once would meet on the entry.
    for (const group of transactionsOf(all)) await saveInOne(treeId, entryId, group)
    return all.map(({ outcome }) => {
      if (outcome === undefined) throw new Error('A copy has no outcome')
      return outcome
    })
  }

  return {
    async list(treeId, { cursor, limit }) {
      // Only an entry ID comes from the cursor, so a page never leaves this tree's history.
      const after = cursor === undefined ? undefined : decodeCursor(cursor)
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :entry)',
          ExpressionAttributeValues: { ':pk': historyKey(treeId), ':entry': ENTRY_PREFIX },
          ScanIndexForward: false,
          Limit: limit,
          // An editor reading the history just after an edit sees it.
          ConsistentRead: true,
          ...(after !== undefined && { ExclusiveStartKey: entryKey(treeId, after) }),
        }),
      )
      const entries = (page.Items ?? []).map(decode)
      const last = entries.at(-1)
      return {
        entries,
        ...(page.LastEvaluatedKey !== undefined &&
          last !== undefined && { nextCursor: encodeCursor(last.entryId) }),
      }
    },

    async get(treeId, entryId) {
      const { Item } = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: entryKey(treeId, entryId),
          ConsistentRead: true,
        }),
      )
      return Item && decode(Item)
    },

    async getMany(treeId, entryIds) {
      const entries: StoredHistoryEntry[] = []
      const unique = [...new Set(entryIds)]
      for (let start = 0; start < unique.length; start += BATCH_GET_LIMIT) {
        let keys: Record<string, unknown>[] = unique
          .slice(start, start + BATCH_GET_LIMIT)
          .map((entryId) => entryKey(treeId, entryId))
        while (keys.length > 0) {
          const result = await client.send(
            new BatchGetCommand({
              RequestItems: { [tableName]: { Keys: keys, ConsistentRead: true } },
            }),
          )
          entries.push(...(result.Responses?.[tableName] ?? []).map(decode))
          keys = result.UnprocessedKeys?.[tableName]?.Keys ?? []
        }
      }
      return entries
    },

    async add(treeId, entry) {
      await client.send(new PutCommand(entryPut(tableName, treeId, entry).Put))
    },

    async entriesBetween(treeId, from, to) {
      const entries: StoredEditEntry[] = []
      // Entry IDs start with their time, so a range of times is a range of sort keys.
      for await (const item of queryItems({
        KeyConditionExpression: 'PK = :pk AND SK BETWEEN :from AND :to',
        ExpressionAttributeValues: {
          ':pk': historyKey(treeId),
          ':from': `${ENTRY_PREFIX}${entryIdAt(from, ZEROS)}`,
          ':to': `${ENTRY_PREFIX}${entryIdAt(to, ONES)}`,
        },
      })) {
        const entry = decode(item)
        if (entry.kind === 'edit') entries.push(entry)
      }
      return entries
    },

    async saveCopy(treeId, entryId, key, copies, sequence): Promise<SaveOutcome> {
      const [outcome] = await saveTogether(treeId, entryId, [{ key, copies, sequence }])
      if (outcome === undefined) throw new Error('A copy has no outcome')
      return outcome
    },

    saveTogether,

    async getCopy(treeId, entryId, key) {
      return readCopy(key, await copyItemsOf(treeId, entryId, key))
    },

    async listCopies(treeId, key, { cursor, limit, maxBytes }) {
      const after = cursor === undefined ? undefined : decodeCursor(cursor)
      const copies: RecordCopies[] = []
      let bytes = 0
      let group: { entryId: string; items: Record<string, unknown>[] } | undefined

      /** Adds the group's copy to the page, unless it would take the page past its bytes. */
      const add = (done: { entryId: string; items: Record<string, unknown>[] }) => {
        const copy = readCopy(key, done.items)
        if (!copy) return true
        if (copies.length > 0 && bytes + copy.bytes > maxBytes) return false
        copies.push({ entryId: done.entryId, copy })
        bytes += copy.bytes
        return true
      }
      const more = () => {
        const last = copies.at(-1)
        return { copies, ...(last && { nextCursor: encodeCursor(last.entryId) }) }
      }

      // Newest first. An entry's items sort together: its copy, or `#after` then `#before`.
      for await (const item of queryItems({
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :record)',
        ExpressionAttributeValues: {
          ':pk': historyKey(treeId),
          ':record': recordCopiesPrefix(key),
        },
        ScanIndexForward: false,
        Limit: COPY_QUERY_LIMIT,
        ...(after !== undefined && {
          ExclusiveStartKey: { PK: historyKey(treeId), SK: copySortKey(key, after) },
        }),
      })) {
        const entryId = String(item.entryId)
        if (group && group.entryId !== entryId) {
          if (!add(group) || copies.length >= limit) return more()
          group = undefined
        }
        group ??= { entryId, items: [] }
        group.items.push(item)
      }
      if (group && !add(group)) return more()
      return { copies }
    },

    async removeCopies(treeId, key, author) {
      const at = now()
      const entry = summaryEntry(author, { kind: 'history_removed', record: key }, at)
      // The mark first: once it's there no earlier edit's copy can be saved, so every copy the
      // query below misses never comes. The entry with it, so no removal goes unrecorded.
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: { PK: `TREE#${treeId}`, SK: 'META' },
                  // As other writes do: the tree exists and no job holds it (ADR 0009).
                  ConditionExpression:
                    'attribute_exists(PK) AND (attribute_not_exists(runningUntil) OR runningUntil <= :nowMs)',
                  ExpressionAttributeValues: { ':nowMs': at.getTime() },
                  ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
                },
              },
              entryPut(tableName, treeId, entry),
              {
                Put: {
                  TableName: tableName,
                  Item: { ...removalKey(treeId, key), through: entry.entryId },
                },
              },
            ],
          }),
        )
      } catch (error) {
        const [meta] = cancellationReasons(error) ?? []
        if (meta?.Code !== 'ConditionalCheckFailed') throw error
        if (!meta.Item) return 'no_tree'
        return busyOutcome(meta.Item)
      }

      // Every copy kept until now, by entry, by keys alone.
      const byEntry = new Map<string, string[]>()
      for await (const item of queryItems({
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :record)',
        FilterExpression: 'attribute_not_exists(removed)',
        ProjectionExpression: 'SK, entryId',
        ExpressionAttributeValues: {
          ':pk': historyKey(treeId),
          ':record': recordCopiesPrefix(key),
        },
      })) {
        const entryId = String(item.entryId)
        // An edit made since keeps its copies.
        if (entryId > entry.entryId) continue
        byEntry.set(entryId, [...(byEntry.get(entryId) ?? []), String(item.SK)])
      }

      // Each entry's copies go in one transaction with what's left in their place, so a copy
      // in two items is never half removed.
      const kept = [...byEntry]
      let next = 0
      const worker = async () => {
        while (next < kept.length) {
          const batch = kept.slice(next, next + REMOVE_ENTRIES)
          next += REMOVE_ENTRIES
          await client.send(
            new TransactWriteCommand({
              TransactItems: batch.flatMap(([entryId, sortKeys]) => {
                const left = removedCopyItem(treeId, entryId, key)
                return [
                  { Put: { TableName: tableName, Item: left } },
                  // Copies kept in two items have sort keys of their own.
                  ...sortKeys
                    .filter((sortKey) => sortKey !== left.SK)
                    .map((SK) => ({
                      Delete: { TableName: tableName, Key: { PK: historyKey(treeId), SK } },
                    })),
                ]
              }),
            }),
          )
        }
      }
      await Promise.all(Array.from({ length: REMOVE_CONCURRENCY }, worker))
      return 'removed'
    },
  }
}
