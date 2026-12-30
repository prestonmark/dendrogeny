import {
  BatchWriteCommand,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  type BatchWriteCommandOutput,
  type GetCommandOutput,
  type QueryCommandOutput,
  type TransactWriteCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { clearJobSchema, type ClearCounts, type ClearFailure } from '@dendrogeny/domain'
import { z } from 'zod'
import { entryPut, historyKey } from '../history/dynamodb.ts'
import { summaryEntry } from '../history/summary.ts'
import { JOB_KEPT_DAYS } from '../imports/dynamodb.ts'
import {
  InvalidStoredClearError,
  type ClearRepository,
  type ClearStartOutcome,
  type StoredClearJob,
} from './repository.ts'
import { CLEAR_TIMEOUT_SECONDS } from './state.ts'

/*
 * Items in the main table (ADR 0009):
 *
 *   Clear  PK TREE#<treeId>  SK CLEAR#<clearId>
 *          treeId, id, state, createdBy, startedAt, finishedAt, deleted or failure, ttl
 *   Tree   PK TREE#<treeId>  SK META
 *          runningJob, runningJobKind 'clear' and runningUntil while it runs, as for an
 *          import (imports/dynamodb.ts). Clearing never deletes CLEAR# items.
 *
 * A deletion (#109) is a clear job with deletesTree. Once the tree is cleared it deletes the
 * other CLEAR# items and every MEMBER# item, then META, leaving only its own job, which
 * expires with the others.
 */

/** The subset of DynamoDBDocumentClient this repository uses. */
export interface ClearDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: QueryCommand): Promise<QueryCommandOutput>
  send(command: BatchWriteCommand): Promise<BatchWriteCommandOutput>
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
}

/** DynamoDB's limit on items in one transaction. */
const TRANSACTION_LIMIT = 100
/** DynamoDB's limit on requests in one batch write. */
const BATCH_LIMIT = 25
/** Tries for a batch whose items DynamoDB leaves unprocessed under load. */
const BATCH_ATTEMPTS = 8

export interface DynamoClearOptions {
  client: ClearDocumentClient
  tableName: string
}

const storedJobSchema = z
  .object({
    treeId: z.string().min(1),
    createdBy: z.string().min(1),
    deletesTree: z.literal(true).optional(),
  })
  .and(clearJobSchema)

/**
 * The kind of job holding the tree, from META as a cancelled transaction returns it: the
 * document client leaves it in DynamoDB's own form, `{ S: 'clear' }`.
 */
export function runningKindOf(item: Record<string, unknown>): string | undefined {
  const kind = item.runningJobKind
  if (typeof kind === 'string') return kind
  const parsed = z.object({ S: z.string() }).safeParse(kind)
  return parsed.success ? parsed.data.S : undefined
}

function jobKey(treeId: string, clearId: string) {
  return { PK: `TREE#${treeId}`, SK: `CLEAR#${clearId}` }
}

function metaKey(treeId: string) {
  return { PK: `TREE#${treeId}`, SK: 'META' }
}

function decode(item: Record<string, unknown>): StoredClearJob {
  const parsed = storedJobSchema.safeParse(item)
  // Only the type of failure: the item could hold anything.
  if (!parsed.success) throw new InvalidStoredClearError('A stored clear job failed its schema')
  return parsed.data
}

/** The cancellation reasons of a failed transaction, or undefined for another error. */
function cancellationReasons(
  error: unknown,
): { Code?: string; Item?: Record<string, unknown> }[] | undefined {
  if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') return undefined
  return (error as { CancellationReasons?: { Code?: string; Item?: Record<string, unknown> }[] })
    .CancellationReasons
}

export function createDynamoClearRepository({
  client,
  tableName,
}: DynamoClearOptions): ClearRepository {
  async function readJob(treeId: string, clearId: string) {
    const { Item } = await client.send(
      new GetCommand({
        TableName: tableName,
        Key: jobKey(treeId, clearId),
        ConsistentRead: true,
      }),
    )
    return Item ? decode(Item) : undefined
  }

  /**
   * Marks the running job done or failed, clears its mark and increases the tree version,
   * recording the clear in the tree's history (#209).
   */
  async function end(
    treeId: string,
    clearId: string,
    finishedAt: Date,
    outcome: { state: 'done'; deleted: ClearCounts } | { state: 'failed'; failure: ClearFailure },
  ) {
    const [field, value] =
      outcome.state === 'done' ? ['deleted', outcome.deleted] : ['failure', outcome.failure]
    const job = await readJob(treeId, clearId)
    const entry =
      job &&
      summaryEntry(
        { userId: job.createdBy },
        {
          kind: 'clear',
          clearId,
          ...(outcome.state === 'done'
            ? {
                outcome: 'done',
                counts: {
                  people: outcome.deleted.people,
                  families: outcome.deleted.families,
                  sources: outcome.deleted.sources,
                },
              }
            : { outcome: 'failed', failure: outcome.failure }),
          ...(job.deletesTree && { deletesTree: true }),
        },
        finishedAt,
      )
    await client.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: tableName,
              Key: jobKey(treeId, clearId),
              UpdateExpression: 'SET #state = :end, finishedAt = :finishedAt, #field = :value',
              ConditionExpression: '#state = :running',
              ExpressionAttributeNames: { '#state': 'state', '#field': field },
              ExpressionAttributeValues: {
                ':end': outcome.state,
                ':running': 'running',
                ':finishedAt': finishedAt.toISOString(),
                ':value': value,
              },
            },
          },
          {
            Update: {
              TableName: tableName,
              Key: metaKey(treeId),
              UpdateExpression:
                'SET #version = #version + :one, updatedAt = :now REMOVE runningJob, runningJobKind, runningUntil',
              ConditionExpression: 'runningJob = :id',
              ExpressionAttributeNames: { '#version': 'version' },
              ExpressionAttributeValues: {
                ':one': 1,
                ':now': finishedAt.toISOString(),
                ':id': clearId,
              },
            },
          },
          ...(entry ? [entryPut(tableName, treeId, entry)] : []),
        ],
      }),
    )
  }

  /** The keys of every item under the tree whose sort key starts with the prefix. */
  function keysUnder(treeId: string, prefix: string): Promise<{ PK: string; SK: string }[]> {
    return keysIn(`TREE#${treeId}`, prefix)
  }

  /** The keys of every item under the partition key, or those whose sort key has the prefix. */
  async function keysIn(partition: string, prefix?: string): Promise<{ PK: string; SK: string }[]> {
    const keys: { PK: string; SK: string }[] = []
    let startKey: Record<string, unknown> | undefined
    do {
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression:
            prefix === undefined ? 'PK = :pk' : 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: {
            ':pk': partition,
            ...(prefix !== undefined && { ':prefix': prefix }),
          },
          ProjectionExpression: 'PK, SK',
          ConsistentRead: true,
          ...(startKey && { ExclusiveStartKey: startKey }),
        }),
      )
      for (const item of page.Items ?? []) keys.push({ PK: String(item.PK), SK: String(item.SK) })
      startKey = page.LastEvaluatedKey
    } while (startKey)
    return keys
  }

  /** Deletes the items in batches, trying again for any DynamoDB leaves unprocessed. */
  async function batchDelete(keys: { PK: string; SK: string }[]): Promise<void> {
    for (let start = 0; start < keys.length; start += BATCH_LIMIT) {
      let pending: Record<string, unknown>[] = keys
        .slice(start, start + BATCH_LIMIT)
        .map((key) => ({ DeleteRequest: { Key: key } }))
      for (let attempt = 1; pending.length > 0; attempt += 1) {
        if (attempt > BATCH_ATTEMPTS) throw new Error('A batch delete was left unprocessed')
        if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt))
        const result = await client.send(
          new BatchWriteCommand({ RequestItems: { [tableName]: pending } }),
        )
        pending = result.UnprocessedItems?.[tableName] ?? []
      }
    }
  }

  return {
    async start({ treeId, id, createdBy, startedAt, deletesTree }): Promise<ClearStartOutcome> {
      const job: StoredClearJob = {
        treeId,
        id,
        state: 'running',
        createdBy,
        startedAt: startedAt.toISOString(),
        ...(deletesTree && { deletesTree }),
      }
      const ttl = Math.floor(startedAt.getTime() / 1000) + JOB_KEPT_DAYS * 24 * 60 * 60
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: tableName,
                  Key: metaKey(treeId),
                  UpdateExpression:
                    'SET runningJob = :id, runningJobKind = :clear, runningUntil = :until',
                  // A mark past its time belongs to a run that died.
                  ConditionExpression:
                    'attribute_exists(PK) AND (attribute_not_exists(runningUntil) OR runningUntil <= :now)',
                  ExpressionAttributeValues: {
                    ':id': id,
                    ':clear': 'clear',
                    ':until': startedAt.getTime() + CLEAR_TIMEOUT_SECONDS * 1000,
                    ':now': startedAt.getTime(),
                  },
                  ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
                },
              },
              {
                Put: {
                  TableName: tableName,
                  Item: { ...jobKey(treeId, id), ...job, ttl },
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
            ],
          }),
        )
        return 'started'
      } catch (error) {
        const reasons = cancellationReasons(error)
        const meta = reasons?.[0]
        if (meta?.Code !== 'ConditionalCheckFailed') throw error
        if (meta.Item === undefined) return 'no_tree'
        return runningKindOf(meta.Item) === 'clear' ? 'clear_running' : 'import_running'
      }
    },

    get: readJob,

    finish(treeId, clearId, deleted, finishedAt) {
      return end(treeId, clearId, finishedAt, { state: 'done', deleted })
    },

    async finishDeletion(treeId, clearId, deleted, finishedAt) {
      // The tree's history has its own partition (ADR 0014), and goes with the tree.
      const [jobs, members, history] = await Promise.all([
        keysUnder(treeId, 'CLEAR#'),
        keysUnder(treeId, 'MEMBER#'),
        keysIn(historyKey(treeId)),
      ])
      const ownJob = jobKey(treeId, clearId).SK
      // The job's own update and META's delete leave room for this many members.
      const inTransaction = members.slice(0, TRANSACTION_LIMIT - 2)
      await batchDelete([
        ...history,
        ...jobs.filter((key) => key.SK !== ownJob),
        ...members.slice(TRANSACTION_LIMIT - 2),
      ])
      await client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: tableName,
                Key: jobKey(treeId, clearId),
                UpdateExpression:
                  'SET #state = :done, finishedAt = :finishedAt, deleted = :deleted',
                ConditionExpression: '#state = :running',
                ExpressionAttributeNames: { '#state': 'state' },
                ExpressionAttributeValues: {
                  ':done': 'done',
                  ':running': 'running',
                  ':finishedAt': finishedAt.toISOString(),
                  ':deleted': deleted,
                },
              },
            },
            {
              Delete: {
                TableName: tableName,
                Key: metaKey(treeId),
                ConditionExpression: 'runningJob = :id',
                ExpressionAttributeValues: { ':id': clearId },
              },
            },
            ...inTransaction.map((key) => ({ Delete: { TableName: tableName, Key: key } })),
          ],
        }),
      )
    },

    fail(treeId, clearId, failure, finishedAt) {
      return end(treeId, clearId, finishedAt, { state: 'failed', failure })
    },
  }
}
