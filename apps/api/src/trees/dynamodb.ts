import {
  GetCommand,
  ScanCommand,
  TransactWriteCommand,
  type GetCommandOutput,
  type ScanCommandOutput,
  type TransactWriteCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { z } from 'zod'
import { memberItem } from '../members/dynamodb.ts'
import type { Tree, TreeRepository } from './repository.ts'

/** The subset of DynamoDBDocumentClient this repository uses, so tests can fake it. */
export interface TreeDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: ScanCommand): Promise<ScanCommandOutput>
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
}

export interface DynamoTreeOptions {
  client: TreeDocumentClient
  tableName: string
  /** The current time, for createdAt; tests pass a fixed one. */
  now?: () => Date
}

const treeSchema = z.object({ treeId: z.string().min(1), name: z.string() })
const treeIdSchema = z.object({ treeId: z.string().min(1) })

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

    async createTreeWithOwner(tree: Tree, owner) {
      if (owner.treeId !== tree.treeId || owner.role !== 'owner') {
        throw new Error("A new tree's first member must be its owner")
      }
      const createdAt = now()
      await client.send(
        new TransactWriteCommand({
          TransactItems: [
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
          ],
        }),
      )
    },
  }
}
