import {
  GetCommand,
  PutCommand,
  QueryCommand,
  type GetCommandOutput,
  type PutCommandOutput,
  type QueryCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { importJobSchema } from '@dendrogeny/domain'
import { z } from 'zod'
import {
  InvalidStoredImportError,
  type ImportRepository,
  type StoredImportJob,
} from './repository.ts'

/*
 * Items in the main table (ADR 0002, ADR 0009):
 *
 *   Import  PK TREE#<treeId>  SK IMPORT#<importId>
 *           treeId, id, state, createdBy, size, createdAt, the state's own times,
 *           report or failure, ttl
 */

/** How long DynamoDB keeps a job after it was created, through the table's TTL. */
export const JOB_KEPT_DAYS = 30

/** The subset of DynamoDBDocumentClient this repository uses. */
export interface ImportDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: PutCommand): Promise<PutCommandOutput>
  send(command: QueryCommand): Promise<QueryCommandOutput>
}

export interface DynamoImportOptions {
  client: ImportDocumentClient
  tableName: string
}

const storedJobSchema = z
  .object({ treeId: z.string().min(1), createdBy: z.string().min(1), size: z.int().min(1) })
  .and(importJobSchema)

function jobKey(treeId: string, importId: string) {
  return { PK: `TREE#${treeId}`, SK: `IMPORT#${importId}` }
}

function decode(item: Record<string, unknown>): StoredImportJob {
  const parsed = storedJobSchema.safeParse(item)
  // Only the type of failure: the item could hold anything.
  if (!parsed.success) throw new InvalidStoredImportError('A stored import job failed its schema')
  return parsed.data
}

export function createDynamoImportRepository({
  client,
  tableName,
}: DynamoImportOptions): ImportRepository {
  return {
    async create(job) {
      const ttl = Math.floor(Date.parse(job.createdAt) / 1000) + JOB_KEPT_DAYS * 24 * 60 * 60
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: { ...jobKey(job.treeId, job.id), ...job, ttl },
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      )
    },

    async get(treeId, importId) {
      const { Item } = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: jobKey(treeId, importId),
          ConsistentRead: true,
        }),
      )
      return Item ? decode(Item) : undefined
    },

    async list(treeId) {
      const jobs: StoredImportJob[] = []
      let startKey: Record<string, unknown> | undefined
      do {
        const page = await client.send(
          new QueryCommand({
            TableName: tableName,
            KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
            ExpressionAttributeValues: { ':pk': `TREE#${treeId}`, ':prefix': 'IMPORT#' },
            ConsistentRead: true,
            ...(startKey && { ExclusiveStartKey: startKey }),
          }),
        )
        for (const item of page.Items ?? []) jobs.push(decode(item))
        startKey = page.LastEvaluatedKey
      } while (startKey)
      return jobs
    },
  }
}
