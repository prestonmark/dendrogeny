import {
  GetCommand,
  TransactWriteCommand,
  type GetCommandOutput,
  type TransactWriteCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { clearJobSchema } from '@dendrogeny/domain'
import { z } from 'zod'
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
 */

/** The subset of DynamoDBDocumentClient this repository uses. */
export interface ClearDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
}

export interface DynamoClearOptions {
  client: ClearDocumentClient
  tableName: string
}

const storedJobSchema = z
  .object({ treeId: z.string().min(1), createdBy: z.string().min(1) })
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
  /** Marks the running job done or failed, clears its mark and increases the tree version. */
  async function end(
    treeId: string,
    clearId: string,
    finishedAt: Date,
    outcome: { state: 'done'; deleted: unknown } | { state: 'failed'; failure: string },
  ) {
    const [field, value] =
      outcome.state === 'done' ? ['deleted', outcome.deleted] : ['failure', outcome.failure]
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
        ],
      }),
    )
  }

  return {
    async start({ treeId, id, createdBy, startedAt }): Promise<ClearStartOutcome> {
      const job: StoredClearJob = {
        treeId,
        id,
        state: 'running',
        createdBy,
        startedAt: startedAt.toISOString(),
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

    async get(treeId, clearId) {
      const { Item } = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: jobKey(treeId, clearId),
          ConsistentRead: true,
        }),
      )
      return Item ? decode(Item) : undefined
    },

    finish(treeId, clearId, deleted, finishedAt) {
      return end(treeId, clearId, finishedAt, { state: 'done', deleted })
    },

    fail(treeId, clearId, failure, finishedAt) {
      return end(treeId, clearId, finishedAt, { state: 'failed', failure })
    },
  }
}
