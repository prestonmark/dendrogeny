import {
  BatchGetCommand,
  BatchWriteCommand,
  DeleteCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  type BatchGetCommandOutput,
  type BatchWriteCommandOutput,
  type DynamoDBDocumentClient,
  type QueryCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { checkedFileSchema } from '@dendrogeny/domain'
import { z } from 'zod'
import { BatchWriteIncompleteError, DeadlineReachedError } from '../records/repository.ts'
import { FILE_PREFIX, UNUSED_FILE_SECONDS } from './files.ts'
import type { FileInUse, FileRepository } from './repository.ts'

/** How many items one BatchGetItem request reads. */
const BATCH_GET_LIMIT = 100

/** DynamoDB's limit on requests in one batch write, and tries at one it leaves unprocessed. */
const BATCH_WRITE_LIMIT = 25
const MAX_BATCH_ATTEMPTS = 10

/** How many files are deleted at once, each on its own, as only a single delete has a condition. */
const DELETES_AT_ONCE = 10

const backoff = (attempt: number) =>
  new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * 2 ** attempt))

const isConditionFailure = (error: unknown) =>
  error instanceof Error && error.name === 'ConditionalCheckFailedException'

const inUseSchema = checkedFileSchema.extend({ total: z.number() })
const totalSchema = z.object({ total: z.number().optional() })

const seconds = (at: Date) => Math.floor(at.getTime() / 1000)

const isGone = (item: Record<string, unknown>, at: Date) =>
  item.ttl !== undefined && Number(item.ttl) <= seconds(at)

/** The items described in files.ts. */
export function createDynamoFileRepository({
  client,
  tableName,
  now = () => new Date(),
}: {
  client: DynamoDBDocumentClient
  tableName: string
  now?: () => Date
}): FileRepository {
  const keyOf = (treeId: string, fileId: string) => ({
    PK: `TREE#${treeId}`,
    SK: `${FILE_PREFIX}${fileId}`,
  })

  /** The item of every file in the tree. They're small, so it reads them whole. */
  async function* itemsOf(treeId: string): AsyncGenerator<Record<string, unknown>> {
    let start: Record<string, unknown> | undefined
    do {
      const result: QueryCommandOutput = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': `TREE#${treeId}`, ':prefix': FILE_PREFIX },
          ConsistentRead: true,
          ...(start && { ExclusiveStartKey: start }),
        }),
      )
      yield* result.Items ?? []
      start = result.LastEvaluatedKey
    } while (start)
  }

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
      for await (const item of itemsOf(treeId)) {
        if (!isGone(item, at)) total += totalSchema.parse(item).total ?? 0
      }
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
        if (isConditionFailure(error)) return false
        throw error
      }
    },

    async finish(treeId, { fileId, format, size }) {
      try {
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
        return true
      } catch (error) {
        if (isConditionFailure(error)) return false
        throw error
      }
    },

    async deleteUnused(treeId, fileIds) {
      const unique = [...new Set(fileIds)]
      for (let start = 0; start < unique.length; start += DELETES_AT_ONCE) {
        await Promise.all(
          unique.slice(start, start + DELETES_AT_ONCE).map(async (fileId) => {
            try {
              await client.send(
                new DeleteCommand({
                  TableName: tableName,
                  Key: keyOf(treeId, fileId),
                  // One in use has none, whether or not it was when this began.
                  ConditionExpression: 'attribute_exists(#ttl)',
                  ExpressionAttributeNames: { '#ttl': 'ttl' },
                }),
              )
            } catch (error) {
              if (!isConditionFailure(error)) throw error
            }
          }),
        )
      }
    },

    async listInUse(treeId) {
      const found: FileInUse[] = []
      for await (const item of itemsOf(treeId)) {
        if (item.ttl === undefined) found.push(inUseSchema.parse(item))
      }
      return found
    },

    async putInUse(treeId, files, { stopAt }) {
      for (let start = 0; start < files.length; start += BATCH_WRITE_LIMIT) {
        if (now().getTime() >= stopAt.getTime()) {
          throw new DeadlineReachedError('Stopped at the stop time')
        }
        let pending: Record<string, unknown>[] = files
          .slice(start, start + BATCH_WRITE_LIMIT)
          .map((file) => ({ PutRequest: { Item: { ...keyOf(treeId, file.fileId), ...file } } }))
        for (let attempt = 1; pending.length > 0; attempt += 1) {
          if (attempt > MAX_BATCH_ATTEMPTS) {
            throw new BatchWriteIncompleteError(
              `Batch write left ${String(pending.length)} file(s) unprocessed`,
            )
          }
          if (attempt > 1) await backoff(attempt - 1)
          const result: BatchWriteCommandOutput = await client.send(
            new BatchWriteCommand({ RequestItems: { [tableName]: pending } }),
          )
          pending = result.UnprocessedItems?.[tableName] ?? []
        }
      }
    },
  }
}
