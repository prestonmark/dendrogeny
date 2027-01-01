import {
  BatchWriteCommand,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type BatchWriteCommandOutput,
  type GetCommandOutput,
  type QueryCommandOutput,
  type TransactWriteCommandInput,
  type TransactWriteCommandOutput,
  type UpdateCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import {
  familySchema,
  mediaSchema,
  personSchema,
  rawGedcomSchema,
  sourceSchema,
  type HistoryRecord,
  type RawGedcom,
  type RecordType,
} from '@dendrogeny/domain'
import { z } from 'zod'
import { entryPut } from '../history/dynamodb.ts'
import { newEntryId } from '../history/ids.ts'
import { FILE_PREFIX, fileTransactItem } from '../media/files.ts'
import type { StoredHistoryEntry } from '../history/repository.ts'
import { RUNNING_JOB_KINDS, type RunningJobKind } from '../running-job.ts'
import {
  ChangeTooLargeError,
  ConflictError,
  DuplicateWriteError,
  BatchWriteIncompleteError,
  DeadlineReachedError,
  InvalidRecordError,
  InvalidStoredRawRecordError,
  InvalidStoredRecordError,
  MAX_RECORD_BYTES,
  RawRecordTooLargeError,
  RecordTooLargeError,
  TreeBusyError,
  TreeNotFoundError,
  type Conflict,
  type FileChange,
  type RecordKey,
  type RecordRepository,
  type RecordWrite,
  type RecordsByType,
  type WriteResult,
} from './repository.ts'

/*
 * Items in the main table (ADR 0002):
 *
 *   Person  PK TREE#<treeId>  SK PERSON#<id>   type, id, version, data, createdAt, updatedAt
 *   Family  PK TREE#<treeId>  SK FAMILY#<id>   (the same)
 *   Source  PK TREE#<treeId>  SK SOURCE#<id>   (the same)
 *   Media   PK TREE#<treeId>  SK MEDIA#<id>    (the same); its file is in media/files.ts
 *   Raw     PK TREE#<treeId>  SK RAW#<0000000>  data, createdAt: a record kept raw, numbered
 *           in file order (ADR 0008)
 *
 * `data` is the record without its version, as JSON. A string rather than DynamoDB maps,
 * because raw GEDCOM can nest deeper than the 32 levels DynamoDB allows, and so the size
 * limit measures exactly what is stored. Every write increases `version` on the tree's META
 * item in the same transaction, unless META marks a background job running: `runningJob`,
 * its ID; `runningJobKind`, import, clear or clone; and `runningUntil`, when the mark lapses, in
 * milliseconds (imports/dynamodb.ts, clear/dynamodb.ts, clones/dynamodb.ts).
 */

/** The subset of DynamoDBDocumentClient this repository uses, so tests can fake it. */
export interface RecordDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: QueryCommand): Promise<QueryCommandOutput>
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
  send(command: BatchWriteCommand): Promise<BatchWriteCommandOutput>
  send(command: UpdateCommand): Promise<UpdateCommandOutput>
}

export interface DynamoRecordOptions {
  client: RecordDocumentClient
  tableName: string
  /** Pause before a retry; tests pass one that returns at once. */
  wait?: (attempt: number) => Promise<void>
  /** The current time, for createdAt and updatedAt; tests pass a fixed one. */
  now?: () => Date
}

const PREFIXES: Record<RecordType, string> = {
  person: 'PERSON#',
  family: 'FAMILY#',
  source: 'SOURCE#',
  media: 'MEDIA#',
}

const SCHEMAS = {
  person: personSchema,
  family: familySchema,
  source: sourceSchema,
  media: mediaSchema,
}

const MAX_TRANSACTION_ITEMS = 100
/** DynamoDB allows 4 MB in a transaction; this leaves room for keys and attribute names. */
const MAX_TRANSACTION_BYTES = 3_500_000
const BATCH_WRITE_LIMIT = 25
/** Tries at one batch write: enough to wait out throttling on one tree's partition. */
const MAX_BATCH_ATTEMPTS = 10
/** The longest pause between tries. */
export const BATCH_RETRY_LIMIT_MS = 1000
/** Attempts at a write that keeps losing the race for the tree version to other writes. */
const MAX_WRITE_ATTEMPTS = 5

const storedItemSchema = z.object({ version: z.number().int().min(1), data: z.string() })
const metaVersionSchema = z.object({
  version: z.number().int().min(0),
  runningUntil: z.number().optional(),
  runningJobKind: z.enum(RUNNING_JOB_KINDS).optional(),
  homePersonId: z.string().optional(),
})
const memberLinkSchema = z.object({ SK: z.string(), personId: z.string().optional() })
const rawItemSchema = z.object({ data: z.string() })

const RAW_PREFIX = 'RAW#'
/** Members (members/dynamodb.ts), whose own person a deleted person's links are removed from. */
const MEMBER_PREFIX = 'MEMBER#'
/** Import jobs (imports/dynamodb.ts), which clearing a tree deletes too. */
const IMPORT_PREFIX = 'IMPORT#'
/** People marked as not the same person (duplicates/dynamodb.ts), which clearing deletes too. */
export const DISTINCT_PREFIX = 'DISTINCT#'
/**
 * Batch deletes sent at once when clearing. One tree is one partition, which takes about
 * 1,000 writes a second, and one batch at a time comes close; more would only be throttled.
 */
const CLEAR_CONCURRENCY = 2
/** Updates of a merged import sent at once, one record each, for the same reason. */
const UPDATE_CONCURRENCY = 10
const COLLECTIONS = { person: 'people', family: 'families', source: 'sources' } as const
/** Enough digits for any file's records kept raw, so they sort in file order. */
const RAW_DIGITS = 7

type Item = Record<string, unknown>
type NewRecord = Parameters<RecordRepository['putMany']>[1][number]
type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number]

/** The longest pause before try `attempt + 1`: doubling from 100 ms, up to a second. */
export function batchRetryDelayLimit(attempt: number): number {
  return Math.min(BATCH_RETRY_LIMIT_MS, 50 * 2 ** attempt)
}

/** Exponential backoff with full jitter, as DynamoDB recommends. */
export function backoff(attempt: number): Promise<void> {
  const delay = Math.random() * batchRetryDelayLimit(attempt)
  return new Promise((resolve) => setTimeout(resolve, delay))
}

function treeKey(treeId: string) {
  return `TREE#${treeId}`
}

function recordKey(treeId: string, { type, id }: RecordKey) {
  return { PK: treeKey(treeId), SK: `${PREFIXES[type]}${id}` }
}

function keyText({ type, id }: RecordKey): string {
  return `${type}#${id}`
}

/** The version a create or update gives its record: a record made again goes on from its last. */
function versionAfter(write: Exclude<RecordWrite, { action: 'delete' }>): number {
  return (write.action === 'create' ? (write.deletedVersion ?? 0) : write.version) + 1
}

/** Validates a record at the version it will be stored with, and serialises it. */
function encode(type: RecordType, record: { id: string }, version: number) {
  const key = { type, id: record.id }
  const parsed = SCHEMAS[type].safeParse({ ...record, version })
  if (!parsed.success) {
    throw new InvalidRecordError(
      key,
      parsed.error.issues.map((issue) => ({
        path: issue.path.filter((part) => typeof part !== 'symbol'),
        code: issue.code,
      })),
    )
  }
  // The version is stored beside the data, where conditions can check it.
  const stored: Record<string, unknown> = { ...parsed.data }
  delete stored.version
  const data = JSON.stringify(stored)
  const bytes = Buffer.byteLength(data, 'utf8')
  if (bytes > MAX_RECORD_BYTES) throw new RecordTooLargeError(key, bytes)
  return { key, data, bytes }
}

/** Reads a stored item back into its record, reporting a bad one by type and ID only. */
function decode<T extends RecordType>(type: T, id: string, item: Item): RecordsByType[T] {
  try {
    const { version, data } = storedItemSchema.parse(item)
    const parsed = SCHEMAS[type].parse({ ...(JSON.parse(data) as object), version })
    return parsed as RecordsByType[T]
  } catch {
    throw new InvalidStoredRecordError({ type, id })
  }
}

/** The `version` of an item DynamoDB returned with a failed condition, in either form. */
function versionOf(item: unknown): number | undefined {
  if (typeof item !== 'object' || item === null || !('version' in item)) return undefined
  const { version } = item
  if (typeof version === 'number') return version
  if (typeof version === 'object' && version !== null && 'N' in version) {
    return Number(version.N)
  }
  return undefined
}

interface CancellationReason {
  Code?: string
  Item?: unknown
}

export function cancellationReasons(error: unknown): CancellationReason[] | undefined {
  if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') return undefined
  const reasons = (error as { CancellationReasons?: CancellationReason[] }).CancellationReasons
  return reasons ?? []
}

/** What each transaction item is, so a cancellation reason can be turned into a conflict. */
type ItemRole =
  | { kind: 'create' | 'update' | 'delete'; key: RecordKey }
  | { kind: 'check' | 'file'; key: RecordKey }
  | { kind: 'link' }
  | { kind: 'history' }
  | { kind: 'tree' }

export function createDynamoRecordRepository({
  client,
  tableName,
  wait = backoff,
  now = () => new Date(),
}: DynamoRecordOptions): RecordRepository {
  /** The tree's version, and the background job holding it now, if any. */
  async function readMeta(treeId: string) {
    const result = await client.send(
      new GetCommand({
        TableName: tableName,
        Key: { PK: treeKey(treeId), SK: 'META' },
        ProjectionExpression: '#version, runningUntil, runningJobKind, homePersonId',
        ExpressionAttributeNames: { '#version': 'version' },
        ConsistentRead: true,
      }),
    )
    if (!result.Item) return undefined
    const { version, runningUntil, runningJobKind, homePersonId } = metaVersionSchema.parse(
      result.Item,
    )
    // A mark past its time belongs to a run that died; it no longer holds edits up.
    const busy: RunningJobKind | undefined =
      runningUntil !== undefined && runningUntil > now().getTime()
        ? (runningJobKind ?? 'import')
        : undefined
    return { version, busy, homePersonId }
  }

  /** Members whose own person ("This is me") is one of the people given (ADR 0010). */
  async function membersLinkedTo(treeId: string, personIds: string[]): Promise<Item[]> {
    const linked: Item[] = []
    let startKey: Item | undefined
    do {
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :tree AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':tree': treeKey(treeId), ':prefix': MEMBER_PREFIX },
          ProjectionExpression: 'SK, personId',
          ConsistentRead: true,
          ...(startKey && { ExclusiveStartKey: startKey }),
        }),
      )
      for (const item of page.Items ?? []) {
        const { SK, personId } = memberLinkSchema.parse(item)
        if (personId !== undefined && personIds.includes(personId)) {
          linked.push({ PK: treeKey(treeId), SK, personId })
        }
      }
      startKey = page.LastEvaluatedKey
    } while (startKey)
    return linked
  }

  async function getTreeVersion(treeId: string): Promise<number | undefined> {
    return (await readMeta(treeId))?.version
  }

  /** Every record of one type in the tree, each with the item it's stored in. */
  async function listItems<T extends RecordType>(
    treeId: string,
    type: T,
  ): Promise<{ record: RecordsByType[T]; item: Item }[]> {
    const prefix = PREFIXES[type]
    const found: { record: RecordsByType[T]; item: Item }[] = []
    let startKey: Item | undefined
    do {
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :tree AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':tree': treeKey(treeId), ':prefix': prefix },
          ConsistentRead: true,
          ...(startKey && { ExclusiveStartKey: startKey }),
        }),
      )
      for (const item of page.Items ?? []) {
        const id = String(item.SK).slice(prefix.length)
        found.push({ record: decode(type, id, item), item })
      }
      startKey = page.LastEvaluatedKey
    } while (startKey)
    return found
  }

  /** Every key under a prefix in the tree, for deleting. */
  async function keysUnder(treeId: string, prefix: string): Promise<Item[]> {
    const keys: Item[] = []
    let startKey: Item | undefined
    do {
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :tree AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':tree': treeKey(treeId), ':prefix': prefix },
          ProjectionExpression: 'PK, SK',
          ConsistentRead: true,
          ...(startKey && { ExclusiveStartKey: startKey }),
        }),
      )
      keys.push(...(page.Items ?? []))
      startKey = page.LastEvaluatedKey
    } while (startKey)
    return keys
  }

  /**
   * Builds the transaction items for the writes, and what each one is. With a history entry,
   * each record put is marked with its ID; without one, an update takes off any earlier mark,
   * so the history never joins a later write to an older entry.
   */
  function transactionFor(
    treeId: string,
    writes: RecordWrite[],
    requireExisting: RecordKey[],
    files: FileChange[],
    changeId: string | undefined,
  ) {
    const written = new Set<string>()
    for (const write of writes) {
      const key = { type: write.type, id: write.action === 'delete' ? write.id : write.record.id }
      if (written.has(keyText(key))) throw new DuplicateWriteError(key)
      written.add(keyText(key))
    }
    const checks = requireExisting.filter((key, index, all) => {
      const text = keyText(key)
      return !written.has(text) && all.findIndex((other) => keyText(other) === text) === index
    })
    // The tree's version, and the history entry if there is one, take an item each.
    const extra = changeId === undefined ? 1 : 2
    if (writes.length + checks.length + extra > MAX_TRANSACTION_ITEMS) {
      throw new ChangeTooLargeError(
        `A write of ${String(writes.length)} record(s) and ${String(checks.length)} check(s) needs more than ${String(MAX_TRANSACTION_ITEMS)} transaction items`,
      )
    }

    const timestamp = now().toISOString()
    let bytes = 0
    const items: TransactItem[] = []
    const roles: ItemRole[] = []

    for (const write of writes) {
      if (write.action === 'delete') {
        const key = { type: write.type, id: write.id }
        items.push({
          Delete: {
            TableName: tableName,
            Key: recordKey(treeId, key),
            ConditionExpression: '#version = :expected',
            ExpressionAttributeNames: { '#version': 'version' },
            ExpressionAttributeValues: { ':expected': write.version },
            ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
          },
        })
        roles.push({ kind: 'delete', key })
      } else if (write.action === 'create') {
        const version = versionAfter(write)
        const encoded = encode(write.type, write.record, version)
        bytes += encoded.bytes
        items.push({
          Put: {
            TableName: tableName,
            Item: {
              ...recordKey(treeId, encoded.key),
              type: write.type,
              id: write.record.id,
              version,
              data: encoded.data,
              createdAt: timestamp,
              updatedAt: timestamp,
              ...(changeId !== undefined && { changeId }),
            },
            ConditionExpression: 'attribute_not_exists(PK)',
            ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
          },
        })
        roles.push({ kind: 'create', key: encoded.key })
      } else {
        const encoded = encode(write.type, write.record, write.version + 1)
        bytes += encoded.bytes
        items.push({
          Update: {
            TableName: tableName,
            Key: recordKey(treeId, encoded.key),
            UpdateExpression:
              changeId === undefined
                ? 'SET #data = :data, #version = :next, updatedAt = :now REMOVE changeId'
                : 'SET #data = :data, #version = :next, updatedAt = :now, changeId = :change',
            ConditionExpression: '#version = :expected',
            ExpressionAttributeNames: { '#data': 'data', '#version': 'version' },
            ExpressionAttributeValues: {
              ':data': encoded.data,
              ':next': write.version + 1,
              ':expected': write.version,
              ':now': timestamp,
              ...(changeId !== undefined && { ':change': changeId }),
            },
            ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
          },
        })
        roles.push({ kind: 'update', key: encoded.key })
      }
    }
    if (bytes > MAX_TRANSACTION_BYTES) {
      throw new ChangeTooLargeError(
        `A write of ${String(writes.length)} record(s) holds ${String(bytes)} bytes, more than one transaction takes`,
      )
    }

    for (const key of checks) {
      items.push({
        ConditionCheck: {
          TableName: tableName,
          Key: recordKey(treeId, key),
          ConditionExpression: 'attribute_exists(PK)',
        },
      })
      roles.push({ kind: 'check', key })
    }
    for (const file of files) {
      items.push(fileTransactItem(tableName, treeKey(treeId), file, now()))
      roles.push({ kind: 'file', key: file.usedBy })
    }

    const results: WriteResult['records'] = writes.map((write) =>
      write.action === 'delete'
        ? { type: write.type, id: write.id, deleted: true as const }
        : {
            type: write.type,
            id: write.record.id,
            version: versionAfter(write),
          },
    )

    const historyRecords: HistoryRecord[] = writes.map((write) =>
      write.action === 'delete'
        ? { type: write.type, id: write.id, action: 'delete', version: write.version }
        : {
            type: write.type,
            id: write.record.id,
            action: write.action,
            version: versionAfter(write),
          },
    )

    return { items, roles, results, historyRecords, timestamp }
  }

  /** The history entry for a write, put only if its ID is new. */
  function historyPut(treeId: string, entry: StoredHistoryEntry): TransactItem {
    return entryPut(tableName, treeId, entry)
  }

  /**
   * The tree version increase from `read`, last in every write. Deleting people also removes
   * the one who is home person, or moves it to whoever they were merged into, and refuses a
   * home person set meanwhile to one of them.
   */
  function treeUpdate(
    treeId: string,
    read: number,
    deletedPeople: string[],
    homePersonId: string | undefined,
    mergedInto: ReadonlyMap<string, string>,
  ): TransactItem {
    const values: Item = {
      ':read': read,
      ':next': read + 1,
      ':now': now().toISOString(),
      ':nowMs': now().getTime(),
    }
    let update = 'SET #version = :next, updatedAt = :now'
    // Not while a background job holds the tree, unless its mark has lapsed.
    let condition =
      '#version = :read AND (attribute_not_exists(runningUntil) OR runningUntil <= :nowMs)'
    if (homePersonId !== undefined && deletedPeople.includes(homePersonId)) {
      const next = mergedInto.get(homePersonId)
      if (next === undefined) update += ' REMOVE homePersonId'
      else {
        update += ', homePersonId = :nextHome'
        values[':nextHome'] = next
      }
      condition += ' AND homePersonId = :home'
      values[':home'] = homePersonId
    } else if (deletedPeople.length > 0) {
      const names = deletedPeople.map((id, index) => {
        values[`:deleted${String(index)}`] = id
        return `:deleted${String(index)}`
      })
      condition += ` AND NOT (homePersonId IN (${names.join(', ')}))`
    }
    return {
      Update: {
        TableName: tableName,
        Key: { PK: treeKey(treeId), SK: 'META' },
        UpdateExpression: update,
        ConditionExpression: condition,
        ExpressionAttributeNames: { '#version': 'version' },
        ExpressionAttributeValues: values,
      },
    }
  }

  /** Removes a member's own person, or sets it to `next`, if it is still the one read. */
  function relinkMember(member: Item, next: string | undefined): TransactItem {
    return {
      Update: {
        TableName: tableName,
        Key: { PK: member.PK, SK: member.SK },
        UpdateExpression: next === undefined ? 'REMOVE personId' : 'SET personId = :next',
        ConditionExpression: 'personId = :person',
        ExpressionAttributeValues: {
          ':person': member.personId,
          ...(next !== undefined && { ':next': next }),
        },
      },
    }
  }

  function conflictsFrom(reasons: CancellationReason[], roles: ItemRole[]): Conflict[] {
    const conflicts = roles.flatMap((role, index): Conflict[] => {
      const reason = reasons[index]
      if (role.kind === 'tree' || role.kind === 'link' || role.kind === 'history') return []
      if (reason?.Code !== 'ConditionalCheckFailed') return []
      const currentVersion = versionOf(reason.Item)
      const withVersion = currentVersion === undefined ? {} : { currentVersion }
      switch (role.kind) {
        case 'check':
          return [{ ...role.key, reason: 'missing' }]
        case 'file':
          return [{ ...role.key, reason: 'file_missing' }]
        case 'create':
          return [{ ...role.key, reason: 'exists', ...withVersion }]
        default:
          return currentVersion === undefined
            ? [{ ...role.key, reason: 'deleted' }]
            : [{ ...role.key, reason: 'changed', currentVersion }]
      }
    })
    // A record that conflicts itself says enough: its file is in use because it exists.
    return conflicts.filter(
      (conflict) =>
        conflict.reason !== 'file_missing' ||
        !conflicts.some((other) => other !== conflict && keyText(other) === keyText(conflict)),
    )
  }

  /** One batch of up to 25, retrying unprocessed items with backoff. */
  async function writeBatch(batch: Item[]): Promise<void> {
    let pending = batch
    for (let attempt = 1; pending.length > 0; attempt += 1) {
      if (attempt > MAX_BATCH_ATTEMPTS) {
        throw new BatchWriteIncompleteError(
          `Batch write left ${String(pending.length)} item(s) unprocessed after ${String(MAX_BATCH_ATTEMPTS)} tries`,
        )
      }
      if (attempt > 1) await wait(attempt - 1)
      const result = await client.send(
        new BatchWriteCommand({ RequestItems: { [tableName]: pending } }),
      )
      pending = result.UnprocessedItems?.[tableName] ?? []
    }
  }

  /**
   * Writes in batches of 25, `concurrency` batches at a time. With `stopAt`, throws
   * DeadlineReachedError instead of starting a batch once that time has come.
   */
  async function batchWrite(
    requests: Item[],
    { concurrency = 1, stopAt }: { concurrency?: number; stopAt?: Date } = {},
  ): Promise<void> {
    const batches: Item[][] = []
    for (let start = 0; start < requests.length; start += BATCH_WRITE_LIMIT) {
      batches.push(requests.slice(start, start + BATCH_WRITE_LIMIT))
    }
    await inParallel(batches, concurrency, stopAt, writeBatch)
  }

  /** Does something with each item, a few at once, until the stop time if there is one. */
  async function inParallel<T>(
    items: readonly T[],
    concurrency: number,
    stopAt: Date | undefined,
    act: (item: T) => Promise<void>,
  ): Promise<void> {
    let next = 0
    const worker = async () => {
      while (next < items.length) {
        if (stopAt && now().getTime() >= stopAt.getTime()) {
          throw new DeadlineReachedError('Stopped at the stop time')
        }
        const item = items[next] as T
        next += 1
        await act(item)
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
  }

  /** Batch writes storing new records at version 1. */
  function newRecordPuts(treeId: string, records: readonly NewRecord[]): Item[] {
    const timestamp = now().toISOString()
    return records.map(({ type, record }) => {
      const encoded = encode(type, record, 1)
      return {
        PutRequest: {
          Item: {
            ...recordKey(treeId, encoded.key),
            type,
            id: record.id,
            version: 1,
            data: encoded.data,
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        },
      }
    })
  }

  /** Batch writes storing records kept raw, numbered from `from` in order. */
  function newRawPuts(treeId: string, raw: readonly RawGedcom[], from = 0): Item[] {
    const timestamp = now().toISOString()
    return raw.map((record, index) => {
      // Validated like raw GEDCOM inside records, and kept as JSON for the same reasons.
      const data = JSON.stringify(rawGedcomSchema.parse(record))
      const bytes = Buffer.byteLength(data, 'utf8')
      if (bytes > MAX_RECORD_BYTES) throw new RawRecordTooLargeError(index, bytes)
      const sk = `${RAW_PREFIX}${String(from + index).padStart(RAW_DIGITS, '0')}`
      return {
        PutRequest: { Item: { PK: treeKey(treeId), SK: sk, data, createdAt: timestamp } },
      }
    })
  }

  /** An update from the version the record has, marked with the merged import's entry. */
  function importUpdate(
    treeId: string,
    type: RecordType,
    record: { id: string; version: number },
    entryId: string,
  ): UpdateCommand {
    const encoded = encode(type, record, record.version + 1)
    return new UpdateCommand({
      TableName: tableName,
      Key: recordKey(treeId, encoded.key),
      UpdateExpression: 'SET #data = :data, #version = :next, updatedAt = :now, changeId = :change',
      ConditionExpression: '#version = :expected',
      ExpressionAttributeNames: { '#data': 'data', '#version': 'version' },
      ExpressionAttributeValues: {
        ':data': encoded.data,
        ':next': record.version + 1,
        ':expected': record.version,
        ':now': now().toISOString(),
        ':change': entryId,
      },
    })
  }

  /** Removes the home person and every member's own person (ADR 0010). */
  async function unlinkEveryone(treeId: string): Promise<void> {
    await client.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { PK: treeKey(treeId), SK: 'META' },
        UpdateExpression: 'REMOVE homePersonId',
        ConditionExpression: 'attribute_exists(PK)',
      }),
    )
    let startKey: Item | undefined
    do {
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :tree AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':tree': treeKey(treeId), ':prefix': MEMBER_PREFIX },
          FilterExpression: 'attribute_exists(personId)',
          ProjectionExpression: 'SK',
          ConsistentRead: true,
          ...(startKey && { ExclusiveStartKey: startKey }),
        }),
      )
      for (const item of page.Items ?? []) {
        const { SK } = memberLinkSchema.parse(item)
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: treeKey(treeId), SK },
            UpdateExpression: 'REMOVE personId',
            ConditionExpression: 'attribute_exists(PK)',
          }),
        )
      }
      startKey = page.LastEvaluatedKey
    } while (startKey)
  }

  return {
    getTreeVersion,

    async get(treeId, type, id) {
      const result = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: recordKey(treeId, { type, id }),
          ConsistentRead: true,
        }),
      )
      return result.Item ? decode(type, id, result.Item) : undefined
    },

    async list(treeId, type) {
      return (await listItems(treeId, type)).map(({ record }) => record)
    },

    async listMedia(treeId) {
      const found = await listItems(treeId, 'media')
      return {
        media: found.map(({ record }) => record),
        addedAt: new Map(
          found.flatMap(({ record, item }) =>
            typeof item.createdAt === 'string' ? [[record.id, item.createdAt] as const] : [],
          ),
        ),
      }
    },

    async hasRecords(treeId) {
      const found = await Promise.all(
        [...Object.values(PREFIXES), RAW_PREFIX].map(async (prefix) => {
          const page = await client.send(
            new QueryCommand({
              TableName: tableName,
              KeyConditionExpression: 'PK = :tree AND begins_with(SK, :prefix)',
              ExpressionAttributeValues: { ':tree': treeKey(treeId), ':prefix': prefix },
              ProjectionExpression: 'PK',
              ConsistentRead: true,
              Limit: 1,
            }),
          )
          return (page.Items ?? []).length > 0
        }),
      )
      return found.some(Boolean)
    },

    async write(treeId, writes, options = {}) {
      if (writes.length === 0) throw new RangeError('A write needs at least one record')
      const by = options.by
      const entryId = by === undefined ? undefined : newEntryId(now())
      const { items, roles, results, historyRecords, timestamp } = transactionFor(
        treeId,
        writes,
        options.requireExisting ?? [],
        options.files ?? [],
        entryId,
      )
      // Deleting a person also unlinks them as home person and as members' own (ADR 0010).
      // Merging them into another moves those links there instead (ADR 0014).
      const mergedInto = new Map(
        options.about?.kind === 'merge' ? [[options.about.merged, options.about.kept]] : [],
      )
      const deletedPeople = writes.flatMap((write) =>
        write.action === 'delete' && write.type === 'person' ? [write.id] : [],
      )

      for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt += 1) {
        if (attempt > 1) await wait(attempt - 1)
        let read = options.treeVersion
        let homePersonId: string | undefined
        if (read === undefined || deletedPeople.length > 0) {
          const meta = await readMeta(treeId)
          if (meta === undefined) throw new TreeNotFoundError(`Tree ${treeId} doesn't exist`)
          if (read === undefined) {
            if (meta.busy) throw new TreeBusyError(meta.busy)
            read = meta.version
          }
          homePersonId = meta.homePersonId
        }
        const linked = deletedPeople.length > 0 ? await membersLinkedTo(treeId, deletedPeople) : []
        const entry: StoredHistoryEntry | undefined =
          by === undefined || entryId === undefined
            ? undefined
            : {
                entryId,
                at: timestamp,
                kind: 'edit',
                userId: by,
                treeVersion: read + 1,
                records: historyRecords,
                ...(options.media?.length && { media: [...options.media] }),
                ...(options.about && { about: options.about }),
              }
        if (items.length + linked.length + (entry ? 2 : 1) > MAX_TRANSACTION_ITEMS) {
          throw new ChangeTooLargeError(
            `A write of ${String(items.length)} item(s) and ${String(linked.length)} member link(s) needs more than ${String(MAX_TRANSACTION_ITEMS)} transaction items`,
          )
        }
        const allRoles: ItemRole[] = [
          ...roles,
          ...linked.map((): ItemRole => ({ kind: 'link' })),
          ...(entry ? [{ kind: 'history' } as const] : []),
          { kind: 'tree' },
        ]
        try {
          await client.send(
            new TransactWriteCommand({
              TransactItems: [
                ...items,
                ...linked.map((member) =>
                  relinkMember(member, mergedInto.get(String(member.personId))),
                ),
                ...(entry ? [historyPut(treeId, entry)] : []),
                treeUpdate(treeId, read, deletedPeople, homePersonId, mergedInto),
              ],
            }),
          )
          return {
            treeVersion: read + 1,
            ...(entryId !== undefined && { entryId }),
            records: results,
          }
        } catch (error) {
          const reasons = cancellationReasons(error)
          if (!reasons) throw error
          const failed = (index: number) => reasons[index]?.Code === 'ConditionalCheckFailed'
          const conflicts = conflictsFrom(reasons, allRoles)
          const treeFailed = failed(allRoles.length - 1)
          if (conflicts.length > 0) throw new ConflictError(conflicts, treeFailed)
          if (treeFailed && options.treeVersion !== undefined) {
            const meta = await readMeta(treeId)
            if (meta === undefined) throw new TreeNotFoundError(`Tree ${treeId} doesn't exist`)
            if (meta.busy) throw new TreeBusyError(meta.busy)
            throw new ConflictError([], true)
          }
          // A member changed their link, or the home person changed, since they were read.
          const linkFailed = allRoles.some((role, index) => role.kind === 'link' && failed(index))
          const raced =
            treeFailed ||
            linkFailed ||
            reasons.some((reason) => reason.Code === 'TransactionConflict')
          if (!raced) throw error
        }
      }
      throw new ConflictError([], true)
    },

    async putMany(treeId, records, options) {
      await batchWrite(newRecordPuts(treeId, records), options)
    },

    async applyImport(treeId, { creates, updates, raw }, { entryId, stopAt }) {
      const steps = (['source', 'person', 'family'] as const).map((type) => {
        const kind = COLLECTIONS[type]
        return {
          puts: newRecordPuts(
            treeId,
            creates[kind].map((record) => ({ type, record }) as NewRecord),
          ),
          updates: updates[kind].map((record) => importUpdate(treeId, type, record, entryId)),
        }
      })
      const last = (await keysUnder(treeId, RAW_PREFIX)).at(-1)
      const from = last ? Number(String(last.SK).slice(RAW_PREFIX.length)) + 1 : 0
      const rawPuts = newRawPuts(treeId, raw, from)

      for (const step of steps) {
        await batchWrite(step.puts, { stopAt })
        await inParallel(step.updates, UPDATE_CONCURRENCY, stopAt, async (update) => {
          await client.send(update)
        })
      }
      await batchWrite(rawPuts, { stopAt })
    },

    async deleteMany(treeId, keys) {
      await batchWrite(keys.map((key) => ({ DeleteRequest: { Key: recordKey(treeId, key) } })))
    },

    async putRawRecords(treeId, raw, options) {
      await batchWrite(newRawPuts(treeId, raw), options)
    },

    async listRawRecords(treeId) {
      const found: RawGedcom[] = []
      let startKey: Item | undefined
      do {
        const page = await client.send(
          new QueryCommand({
            TableName: tableName,
            KeyConditionExpression: 'PK = :tree AND begins_with(SK, :prefix)',
            ExpressionAttributeValues: { ':tree': treeKey(treeId), ':prefix': RAW_PREFIX },
            ConsistentRead: true,
            ...(startKey && { ExclusiveStartKey: startKey }),
          }),
        )
        for (const item of page.Items ?? []) {
          try {
            found.push(rawGedcomSchema.parse(JSON.parse(rawItemSchema.parse(item).data)))
          } catch {
            throw new InvalidStoredRawRecordError('A stored raw record is invalid')
          }
        }
        startKey = page.LastEvaluatedKey
      } while (startKey)
      return found
    },

    getTreeState: readMeta,

    async runningJob(treeId) {
      return (await readMeta(treeId))?.busy
    },

    async deleteAll(treeId, { stopAt }) {
      // Links go first, so a clear that stops part way leaves none to deleted people.
      await unlinkEveryone(treeId)
      const [people, families, sources, media, rawRecords, jobs, distinct, files] =
        await Promise.all([
          keysUnder(treeId, PREFIXES.person),
          keysUnder(treeId, PREFIXES.family),
          keysUnder(treeId, PREFIXES.source),
          keysUnder(treeId, PREFIXES.media),
          keysUnder(treeId, RAW_PREFIX),
          keysUnder(treeId, IMPORT_PREFIX),
          keysUnder(treeId, DISTINCT_PREFIX),
          keysUnder(treeId, FILE_PREFIX),
        ])
      const keys = [people, families, sources, media, rawRecords, jobs, distinct].flat()
      // The files' items go last, as the history function deletes a file once its item goes
      // (ADR 0015): a clear that stops part way leaves no photo without its file.
      for (const group of [keys, files]) {
        await batchWrite(
          group.map((key) => ({ DeleteRequest: { Key: { PK: key.PK, SK: key.SK } } })),
          { concurrency: CLEAR_CONCURRENCY, stopAt },
        )
      }
      return {
        people: people.length,
        families: families.length,
        sources: sources.length,
        rawRecords: rawRecords.length,
        imports: jobs.length,
      }
    },

    async deleteRawRecords(treeId) {
      const keys = await keysUnder(treeId, RAW_PREFIX)
      await batchWrite(keys.map((key) => ({ DeleteRequest: { Key: { PK: key.PK, SK: key.SK } } })))
    },
  }
}
