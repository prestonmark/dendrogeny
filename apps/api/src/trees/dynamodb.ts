import {
  GetCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
  type GetCommandOutput,
  type QueryCommandOutput,
  type ScanCommandOutput,
  type TransactWriteCommandOutput,
  type UpdateCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { z } from 'zod'
import { entryPut } from '../history/dynamodb.ts'
import { summaryEntry } from '../history/summary.ts'
import { memberItem } from '../members/dynamodb.ts'
import type { NewMembership } from '../members/repository.ts'
import { InvalidCursorError } from '../paging.ts'
import { busyOutcome } from '../running-job.ts'
import type { Tree, TreeInfo, TreeRepository } from './repository.ts'

/** The subset of DynamoDBDocumentClient this repository uses, so tests can fake it. */
export interface TreeDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: QueryCommand): Promise<QueryCommandOutput>
  send(command: ScanCommand): Promise<ScanCommandOutput>
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
  send(command: UpdateCommand): Promise<UpdateCommandOutput>
}

export interface DynamoTreeOptions {
  client: TreeDocumentClient
  tableName: string
  /** The current time, for createdAt and to tell a running job's mark from a lapsed one. */
  now?: () => Date
}

const treeSchema = z.object({ treeId: z.string().min(1), name: z.string() })
const treeIdSchema = z.object({ treeId: z.string().min(1) })
const treeInfoSchema = treeSchema.extend({ createdAt: z.string().optional() })

/** Where a page of the trees index ended: a META item's keys, as DynamoDB gives them. */
const treesCursorSchema = z
  .strictObject({
    PK: z.string().regex(/^TREE#[^#]+$/),
    SK: z.literal('META'),
    GSI1PK: z.literal('TREES'),
    GSI1SK: z.string().regex(/^TREE#[^#]+$/),
  })
  .refine((key) => key.PK === key.GSI1SK)

/** The cursor for the page after this key: opaque to the caller. */
function encodeCursor(key: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(key)).toString('base64url')
}

/** The key a cursor names, or InvalidCursorError for anything this repository didn't give. */
function decodeCursor(cursor: string): Record<string, unknown> {
  try {
    const key = treesCursorSchema.safeParse(
      JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')),
    )
    if (key.success) return key.data
  } catch {
    // Not base64url JSON: refused below.
  }
  throw new InvalidCursorError()
}

function toTreeInfo(item: Record<string, unknown>): TreeInfo {
  const { treeId, name, createdAt } = treeInfoSchema.parse(item)
  return { treeId, name, ...(createdAt !== undefined && { createdAt }) }
}

/**
 * The transaction items that create a tree with its first member, who must be its owner. Fails
 * if the tree exists. `meta` adds to the tree's own item, such as a running clone's mark (#199).
 */
export function newTreePuts(
  tableName: string,
  tree: Tree,
  owner: NewMembership,
  createdAt: Date,
  meta: Record<string, unknown> = {},
) {
  if (owner.treeId !== tree.treeId || owner.role !== 'owner') {
    throw new Error("A new tree's first member must be its owner")
  }
  return [
    {
      Put: {
        TableName: tableName,
        Item: {
          PK: `TREE#${tree.treeId}`,
          SK: 'META',
          // The admin lists every tree from the index (ADR 0012).
          GSI1PK: 'TREES',
          GSI1SK: `TREE#${tree.treeId}`,
          treeId: tree.treeId,
          name: tree.name,
          version: 0,
          createdAt: createdAt.toISOString(),
          ...meta,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    },
    {
      Put: {
        TableName: tableName,
        Item: memberItem(owner, createdAt),
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    },
  ]
}

export function createDynamoTreeRepository({
  client,
  tableName,
  now = () => new Date(),
}: DynamoTreeOptions): TreeRepository {
  return {
    async listTreeIds() {
      const ids: string[] = []
      let startKey: Record<string, unknown> | undefined
      do {
        const page = await client.send(
          new ScanCommand({
            TableName: tableName,
            FilterExpression: 'SK = :meta',
            ExpressionAttributeValues: { ':meta': 'META' },
            ProjectionExpression: 'treeId',
            ...(startKey && { ExclusiveStartKey: startKey }),
          }),
        )
        for (const item of page.Items ?? []) ids.push(treeIdSchema.parse(item).treeId)
        startKey = page.LastEvaluatedKey
      } while (startKey)
      return ids
    },

    async getTree(treeId) {
      const result = await client.send(
        new GetCommand({ TableName: tableName, Key: { PK: `TREE#${treeId}`, SK: 'META' } }),
      )
      if (!result.Item) return undefined
      const { name } = treeSchema.parse(result.Item)
      return { treeId, name }
    },

    async getTreeInfo(treeId) {
      const result = await client.send(
        new GetCommand({ TableName: tableName, Key: { PK: `TREE#${treeId}`, SK: 'META' } }),
      )
      return result.Item && toTreeInfo(result.Item)
    },

    async listTrees({ cursor, limit }) {
      const startKey = cursor === undefined ? undefined : decodeCursor(cursor)
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :trees',
          ExpressionAttributeValues: { ':trees': 'TREES' },
          Limit: limit,
          ...(startKey && { ExclusiveStartKey: startKey }),
        }),
      )
      const next = page.LastEvaluatedKey
      return {
        trees: (page.Items ?? []).map(toTreeInfo),
        ...(next !== undefined && { nextCursor: encodeCursor(next) }),
      }
    },

    async renameTree(treeId, name, by) {
      const entry = summaryEntry(by, { kind: 'rename' }, now())
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: tableName,
                  Key: { PK: `TREE#${treeId}`, SK: 'META' },
                  UpdateExpression: 'SET #name = :name',
                  // As other writes do: the tree exists and no job holds it (ADR 0009).
                  ConditionExpression:
                    'attribute_exists(PK) AND (attribute_not_exists(runningUntil) OR runningUntil <= :nowMs)',
                  ExpressionAttributeNames: { '#name': 'name' },
                  ExpressionAttributeValues: { ':name': name, ':nowMs': now().getTime() },
                  ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
                },
              },
              // The name isn't kept in the history: it's the family's own text (#209).
              entryPut(tableName, treeId, entry),
            ],
          }),
        )
        return 'renamed'
      } catch (error) {
        if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') {
          throw error
        }
        const [meta] =
          (error as { CancellationReasons?: { Code?: string; Item?: Record<string, unknown> }[] })
            .CancellationReasons ?? []
        if (meta?.Code !== 'ConditionalCheckFailed') throw error
        // The document client leaves the old item in DynamoDB's own form.
        if (!meta.Item) return 'no_tree'
        return busyOutcome(meta.Item)
      }
    },

    async createTreeWithOwner(tree: Tree, owner) {
      await client.send(
        new TransactWriteCommand({ TransactItems: newTreePuts(tableName, tree, owner, now()) }),
      )
    },
  }
}
