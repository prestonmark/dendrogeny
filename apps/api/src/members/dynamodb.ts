import { roleSchema, type TreeSummary } from '@dendrogeny/domain'
import {
  BatchGetCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  type BatchGetCommandOutput,
  type GetCommandOutput,
  type PutCommandOutput,
  type QueryCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { z } from 'zod'
import type { Membership, MembershipRepository } from './repository.ts'

/*
 * Items in the main table (ADR 0002):
 *
 *   Member  PK TREE#<treeId>  SK MEMBER#<userId>  GSI1PK USER#<userId>  GSI1SK TREE#<treeId>
 *           treeId, userId, role, createdAt, personId?
 *   Tree    PK TREE#<treeId>  SK META              treeId, name, version, createdAt,
 *           homePersonId?
 */

/** The subset of DynamoDBDocumentClient this repository uses, so tests can fake it. */
export interface DocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: QueryCommand): Promise<QueryCommandOutput>
  send(command: BatchGetCommand): Promise<BatchGetCommandOutput>
  send(command: PutCommand): Promise<PutCommandOutput>
}

export interface DynamoMembershipOptions {
  client: DocumentClient
  tableName: string
  /** Pause before retrying unprocessed keys; tests pass one that returns at once. */
  wait?: (attempt: number) => Promise<void>
  /** The current time, for createdAt; tests pass a fixed one. */
  now?: () => Date
}

const BATCH_GET_LIMIT = 100
const MAX_BATCH_ATTEMPTS = 5

const memberItemSchema = z.object({
  treeId: z.string().min(1),
  userId: z.string().min(1),
  role: roleSchema,
  personId: z.string().optional(),
})

const treeMetaSchema = z.object({
  treeId: z.string().min(1),
  name: z.string(),
  homePersonId: z.string().optional(),
})

type TreeMeta = z.infer<typeof treeMetaSchema>
type MemberItem = z.infer<typeof memberItemSchema>

type Key = Record<string, unknown>

/** The stored form of a membership. The tree repository writes it too, for a tree's owner. */
export function memberItem(membership: Membership, createdAt: Date) {
  const { treeId, userId, role } = membership
  return {
    PK: `TREE#${treeId}`,
    SK: `MEMBER#${userId}`,
    GSI1PK: `USER#${userId}`,
    GSI1SK: `TREE#${treeId}`,
    treeId,
    userId,
    role,
    createdAt: createdAt.toISOString(),
  }
}

/** Exponential backoff with jitter, as DynamoDB recommends for unprocessed keys. */
function backoff(attempt: number): Promise<void> {
  const delay = Math.random() * 50 * 2 ** attempt
  return new Promise((resolve) => setTimeout(resolve, delay))
}

export function createDynamoMembershipRepository({
  client,
  tableName,
  wait = backoff,
  now = () => new Date(),
}: DynamoMembershipOptions): MembershipRepository {
  async function queryMemberships(userId: string): Promise<MemberItem[]> {
    const memberships: MemberItem[] = []
    let startKey: Key | undefined
    do {
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :user AND begins_with(GSI1SK, :tree)',
          ExpressionAttributeValues: { ':user': `USER#${userId}`, ':tree': 'TREE#' },
          ...(startKey && { ExclusiveStartKey: startKey }),
        }),
      )
      for (const item of page.Items ?? []) memberships.push(memberItemSchema.parse(item))
      startKey = page.LastEvaluatedKey
    } while (startKey)
    return memberships
  }

  /** Reads tree META items in batches, retrying keys DynamoDB didn't get to. */
  async function readTrees(treeIds: string[]): Promise<Map<string, TreeMeta>> {
    const trees = new Map<string, TreeMeta>()
    for (let start = 0; start < treeIds.length; start += BATCH_GET_LIMIT) {
      let keys: Key[] = treeIds
        .slice(start, start + BATCH_GET_LIMIT)
        .map((treeId) => ({ PK: `TREE#${treeId}`, SK: 'META' }))

      for (let attempt = 1; keys.length > 0; attempt += 1) {
        if (attempt > MAX_BATCH_ATTEMPTS) {
          throw new Error(`Tree names still unprocessed after ${String(MAX_BATCH_ATTEMPTS)} tries`)
        }
        if (attempt > 1) await wait(attempt - 1)
        const result = await client.send(
          new BatchGetCommand({
            RequestItems: {
              [tableName]: {
                Keys: keys,
                ProjectionExpression: 'treeId, #name, homePersonId',
                ExpressionAttributeNames: { '#name': 'name' },
              },
            },
          }),
        )
        for (const item of result.Responses?.[tableName] ?? []) {
          const tree = treeMetaSchema.parse(item)
          trees.set(tree.treeId, tree)
        }
        keys = result.UnprocessedKeys?.[tableName]?.Keys ?? []
      }
    }
    return trees
  }

  return {
    async getMembership(treeId, userId) {
      const result = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: `TREE#${treeId}`, SK: `MEMBER#${userId}` },
        }),
      )
      if (!result.Item) return undefined
      const { treeId: tree, userId: user, role } = memberItemSchema.parse(result.Item)
      return { treeId: tree, userId: user, role }
    },

    async listTreesForUser(userId) {
      const memberships = await queryMemberships(userId)
      if (memberships.length === 0) return []
      const trees = await readTrees(memberships.map((membership) => membership.treeId))
      // A membership whose tree has gone is left out rather than shown without a name.
      return memberships.flatMap((membership): TreeSummary[] => {
        const tree = trees.get(membership.treeId)
        if (tree === undefined) return []
        const { homePersonId } = tree
        const { personId } = membership
        return [
          {
            treeId: membership.treeId,
            name: tree.name,
            role: membership.role,
            ...(homePersonId !== undefined && { homePersonId }),
            ...(personId !== undefined && { personId }),
          },
        ]
      })
    },

    async addMembership(membership) {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: memberItem(membership, now()),
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      )
    },
  }
}
