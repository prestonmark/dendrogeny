import {
  BatchWriteCommand,
  QueryCommand,
  TransactWriteCommand,
  type BatchWriteCommandOutput,
  type QueryCommandOutput,
  type TransactWriteCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { z } from 'zod'
import { backoff, cancellationReasons, DISTINCT_PREFIX } from '../records/dynamodb.ts'
import {
  BatchWriteIncompleteError,
  TreeBusyError,
  TreeNotFoundError,
} from '../records/repository.ts'
import { runningKindOf } from '../running-job.ts'
import { inOrder, type DistinctPair, type DistinctRepository } from './repository.ts'

/*
 * Items in the main table (ADR 0014):
 *
 *   Not the same person  PK TREE#<treeId>  SK DISTINCT#<a>#<b>  createdAt
 *
 * with the two people's IDs in order, so a pair has one item. Clearing or deleting the tree
 * deletes them (records/dynamodb.ts).
 */

/** The subset of DynamoDBDocumentClient this repository uses, so tests can fake it. */
export interface DistinctDocumentClient {
  send(command: QueryCommand): Promise<QueryCommandOutput>
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
  send(command: BatchWriteCommand): Promise<BatchWriteCommandOutput>
}

export interface DynamoDistinctOptions {
  client: DistinctDocumentClient
  tableName: string
  /** The current time, to tell a running job's mark from a lapsed one; tests may fix it. */
  now?: () => Date
}

const BATCH_SIZE = 25
/** Tries at one batch, as for records. */
const MAX_BATCH_ATTEMPTS = 10

const itemSchema = z.object({
  SK: z
    .string()
    .startsWith(DISTINCT_PREFIX)
    .transform((key) => key.slice(DISTINCT_PREFIX.length).split('#'))
    .pipe(z.tuple([z.string(), z.string()])),
})

export function createDynamoDistinctRepository({
  client,
  tableName,
  now = () => new Date(),
}: DynamoDistinctOptions): DistinctRepository {
  const treeKey = (treeId: string) => `TREE#${treeId}`

  const itemFor = (treeId: string, pair: DistinctPair) => ({
    PK: treeKey(treeId),
    SK: `${DISTINCT_PREFIX}${inOrder(pair).join('#')}`,
    createdAt: now().toISOString(),
  })

  return {
    async list(treeId) {
      const pairs: DistinctPair[] = []
      let startKey: Record<string, unknown> | undefined
      do {
        const page = await client.send(
          new QueryCommand({
            TableName: tableName,
            KeyConditionExpression: 'PK = :tree AND begins_with(SK, :prefix)',
            ExpressionAttributeValues: { ':tree': treeKey(treeId), ':prefix': DISTINCT_PREFIX },
            ProjectionExpression: 'SK',
            ConsistentRead: true,
            ...(startKey && { ExclusiveStartKey: startKey }),
          }),
        )
        for (const item of page.Items ?? []) pairs.push(itemSchema.parse(item).SK)
        startKey = page.LastEvaluatedKey
      } while (startKey)
      return pairs
    },

    async add(treeId, pair) {
      const personExists = (personId: string) => ({
        ConditionCheck: {
          TableName: tableName,
          Key: { PK: treeKey(treeId), SK: `PERSON#${personId}` },
          ConditionExpression: 'attribute_exists(PK)',
        },
      })
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                ConditionCheck: {
                  TableName: tableName,
                  Key: { PK: treeKey(treeId), SK: 'META' },
                  ConditionExpression:
                    'attribute_exists(PK) AND (attribute_not_exists(runningUntil) OR runningUntil <= :nowMs)',
                  ExpressionAttributeValues: { ':nowMs': now().getTime() },
                  ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
                },
              },
              personExists(pair[0]),
              personExists(pair[1]),
              { Put: { TableName: tableName, Item: itemFor(treeId, pair) } },
            ],
          }),
        )
        return 'set'
      } catch (error) {
        const [tree, ...people] = cancellationReasons(error) ?? []
        // A busy or missing tree comes first, since a clear may be deleting people.
        if (tree?.Code === 'ConditionalCheckFailed') {
          if (!tree.Item) throw new TreeNotFoundError(`Tree ${treeId} doesn't exist`)
          throw new TreeBusyError(runningKindOf(tree.Item as Record<string, unknown>))
        }
        if (people.some(({ Code }) => Code === 'ConditionalCheckFailed')) return 'person_missing'
        throw error
      }
    },

    async putMany(treeId, pairs) {
      for (let start = 0; start < pairs.length; start += BATCH_SIZE) {
        let pending: Record<string, unknown>[] = pairs
          .slice(start, start + BATCH_SIZE)
          .map((pair) => ({ PutRequest: { Item: itemFor(treeId, pair) } }))
        for (let attempt = 1; pending.length > 0; attempt += 1) {
          if (attempt > MAX_BATCH_ATTEMPTS) {
            throw new BatchWriteIncompleteError(
              `Batch write left ${String(pending.length)} mark(s) unprocessed`,
            )
          }
          if (attempt > 1) await backoff(attempt - 1)
          const result = await client.send(
            new BatchWriteCommand({ RequestItems: { [tableName]: pending } }),
          )
          pending = result.UnprocessedItems?.[tableName] ?? []
        }
      }
    },
  }
}
