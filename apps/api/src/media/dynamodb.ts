import {
  BatchGetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  type BatchGetCommandOutput,
  type DynamoDBDocumentClient,
  type QueryCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { checkedFileSchema } from '@dendrogeny/domain'
import { z } from 'zod'
import { FILE_PREFIX, UNUSED_FILE_SECONDS } from './files.ts'
import type { FileRepository } from './repository.ts'

/** How many items one BatchGetItem request reads. */
const BATCH_GET_LIMIT = 100

const totalSchema = z.object({ total: z.number().optional() })

const seconds = (at: Date) => Math.floor(at.getTime() / 1000)

const isGone = (item: Record<string, unknown>, at: Date) =>
  item.ttl !== undefined && Number(item.ttl) <= seconds(at)

/** The items described in files.ts. */
export function createDynamoFileRepository({
  client,
  tableName,
}: {
  client: DynamoDBDocumentClient
  tableName: string
}): FileRepository {
  const keyOf = (treeId: string, fileId: string) => ({
    PK: `TREE#${treeId}`,
    SK: `${FILE_PREFIX}${fileId}`,
  })

  return {
    async getMany(treeId, fileIds, at) {
      const items: Record<string, unknown>[] = []
      const unique = [...new Set(fileIds)]
      for (let start = 0; start < unique.length; start += BATCH_GET_LIMIT) {
        let keys: Record<string, unknown>[] = unique
          .slice(start, start + BATCH_GET_LIMIT)
          .map((fileId) => keyOf(treeId, fileId))
        while (keys.length > 0) {
          const result: BatchGetCommandOutput = await client.send(
            new BatchGetCommand({
              RequestItems: { [tableName]: { Keys: keys, ConsistentRead: true } },
            }),
          )
          items.push(...(result.Responses?.[tableName] ?? []))
          keys = result.UnprocessedKeys?.[tableName]?.Keys ?? []
        }
      }
      // Without a format, a file's check hasn't finished.
      return items
        .filter((item) => item.format !== undefined && !isGone(item, at))
        .map((item) => checkedFileSchema.parse(item))
    },

    async totalBytes(treeId, at) {
      let total = 0
      let start: Record<string, unknown> | undefined
      do {
        const result: QueryCommandOutput = await client.send(
          new QueryCommand({
            TableName: tableName,
            KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
            ProjectionExpression: '#total, #ttl',
            ExpressionAttributeNames: { '#total': 'total', '#ttl': 'ttl' },
            ExpressionAttributeValues: { ':pk': `TREE#${treeId}`, ':prefix': FILE_PREFIX },
            ConsistentRead: true,
            ...(start && { ExclusiveStartKey: start }),
          }),
        )
        for (const item of result.Items ?? []) {
          if (!isGone(item, at)) total += totalSchema.parse(item).total ?? 0
        }
        start = result.LastEvaluatedKey
      } while (start)
      return total
    },

    async reserve(treeId, fileId, total, at) {
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: {
              ...keyOf(treeId, fileId),
              fileId,
              total,
              ttl: seconds(at) + UNUSED_FILE_SECONDS,
            },
            ConditionExpression: 'attribute_not_exists(#format) OR #ttl <= :now',
            ExpressionAttributeNames: { '#format': 'format', '#ttl': 'ttl' },
            ExpressionAttributeValues: { ':now': seconds(at) },
          }),
        )
        return true
      } catch (error) {
        if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false
        throw error
      }
    },

    async finish(treeId, { fileId, format, size }) {
      await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: keyOf(treeId, fileId),
          UpdateExpression: 'SET #format = :format, #size = :size',
          // Only a file reserved first, so that every item has its total and its time.
          ConditionExpression: 'attribute_exists(#ttl)',
          ExpressionAttributeNames: { '#format': 'format', '#size': 'size', '#ttl': 'ttl' },
          ExpressionAttributeValues: { ':format': format, ':size': size },
        }),
      )
    },
  }
}
