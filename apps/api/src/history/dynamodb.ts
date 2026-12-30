import { historyRecordSchema } from '@dendrogeny/domain'
import {
  GetCommand,
  QueryCommand,
  type GetCommandOutput,
  type QueryCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { z } from 'zod'
import { InvalidCursorError } from '../paging.ts'
import type { HistoryRepository, StoredHistoryEntry } from './repository.ts'

export interface HistoryDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: QueryCommand): Promise<QueryCommandOutput>
}

export interface DynamoHistoryOptions {
  client: HistoryDocumentClient
  tableName: string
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

/** An entry as a DynamoDB item, for the transaction that makes the edit. */
export function entryItem(treeId: string, entry: StoredHistoryEntry): Record<string, unknown> {
  return { ...entryKey(treeId, entry.entryId), ...entry }
}

const storedEntrySchema = z.object({
  entryId: z.uuid(),
  at: z.string(),
  kind: z.literal('edit'),
  userId: z.string().min(1),
  treeVersion: z.number().int().min(0),
  records: z.array(historyRecordSchema),
})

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

export function createDynamoHistoryRepository({
  client,
  tableName,
}: DynamoHistoryOptions): HistoryRepository {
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
  }
}
