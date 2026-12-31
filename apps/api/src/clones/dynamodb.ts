import {
  GetCommand,
  TransactWriteCommand,
  UpdateCommand,
  type GetCommandOutput,
  type TransactWriteCommandInput,
  type TransactWriteCommandOutput,
  type UpdateCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { cloneJobSchema } from '@dendrogeny/domain'
import { z } from 'zod'
import { entryPut } from '../history/dynamodb.ts'
import { summaryEntry } from '../history/summary.ts'
import { JOB_KEPT_DAYS } from '../imports/dynamodb.ts'
import { busyOutcome } from '../running-job.ts'
import { newTreePuts } from '../trees/dynamodb.ts'
import {
  InvalidStoredCloneError,
  type CloneRepository,
  type CloneStartOutcome,
  type StoredCloneJob,
} from './repository.ts'
import { CLONE_TIMEOUT_SECONDS } from './state.ts'

/*
 * Items in the main table (ADR 0014):
 *
 *   Clone  PK TREE#<treeId>  SK CLONE#<cloneId>   in the new tree
 *          treeId, sourceTreeId, id, state, createdBy, startedAt, claimedAt once a run has it,
 *          finishedAt, copied or failure, ttl
 *   Tree   PK TREE#<treeId>  SK META
 *          runningJob, runningJobKind 'clone' and runningUntil while it runs, as for an
 *          import (imports/dynamodb.ts). The source's META is only checked, never marked.
 */

/** The subset of DynamoDBDocumentClient this repository uses. */
export interface CloneDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: UpdateCommand): Promise<UpdateCommandOutput>
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
}

export interface DynamoCloneOptions {
  client: CloneDocumentClient
  tableName: string
  /** Pause before retrying a start that met an edit to the source; tests may pass their own. */
  wait?: (attempt: number) => Promise<void>
}

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number]

const MAX_START_ATTEMPTS = 5

function backoff(attempt: number): Promise<void> {
  const delay = Math.random() * 50 * 2 ** attempt
  return new Promise((resolve) => setTimeout(resolve, delay))
}

const storedJobSchema = z
  .object({
    treeId: z.string().min(1),
    sourceTreeId: z.string().min(1),
    createdBy: z.string().min(1),
  })
  .and(cloneJobSchema)

const jobKey = (treeId: string, cloneId: string) => ({
  PK: `TREE#${treeId}`,
  SK: `CLONE#${cloneId}`,
})
const metaKey = (treeId: string) => ({ PK: `TREE#${treeId}`, SK: 'META' })

/** The cancellation reasons of a failed transaction, or undefined for another error. */
function cancellationReasons(
  error: unknown,
): { Code?: string; Item?: Record<string, unknown> }[] | undefined {
  if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') return undefined
  return (error as { CancellationReasons?: { Code?: string; Item?: Record<string, unknown> }[] })
    .CancellationReasons
}

export function createDynamoCloneRepository({
  client,
  tableName,
  wait = backoff,
}: DynamoCloneOptions): CloneRepository {
  /** Ends the running job, and in the same transaction frees the new tree at its next version. */
  async function end(
    treeId: string,
    cloneId: string,
    finishedAt: Date,
    state: 'done' | 'failed',
    field: { name: 'copied' | 'failure'; value: unknown },
    homePersonId?: string,
  ) {
    await client.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: tableName,
              Key: jobKey(treeId, cloneId),
              UpdateExpression: 'SET #state = :end, finishedAt = :finishedAt, #field = :value',
              ConditionExpression: '#state = :running',
              ExpressionAttributeNames: { '#state': 'state', '#field': field.name },
              ExpressionAttributeValues: {
                ':end': state,
                ':running': 'running',
                ':finishedAt': finishedAt.toISOString(),
                ':value': field.value,
              },
            },
          },
          {
            Update: {
              TableName: tableName,
              Key: metaKey(treeId),
              UpdateExpression: `SET #version = #version + :one, updatedAt = :now${
                homePersonId === undefined ? '' : ', homePersonId = :home'
              } REMOVE runningJob, runningJobKind, runningUntil`,
              ConditionExpression: 'runningJob = :id',
              ExpressionAttributeNames: { '#version': 'version' },
              ExpressionAttributeValues: {
                ':one': 1,
                ':now': finishedAt.toISOString(),
                ':id': cloneId,
                ...(homePersonId !== undefined && { ':home': homePersonId }),
              },
            },
          },
        ],
      }),
    )
  }

  return {
    async start({ tree, owner, sourceTreeId, id, startedAt }): Promise<CloneStartOutcome> {
      const job: StoredCloneJob = {
        treeId: tree.treeId,
        sourceTreeId,
        id,
        state: 'running',
        createdBy: owner.userId,
        startedAt: startedAt.toISOString(),
      }
      const ttl = Math.floor(startedAt.getTime() / 1000) + JOB_KEPT_DAYS * 24 * 60 * 60
      const by = { userId: owner.userId }
      const items: TransactItem[] = [
        {
          ConditionCheck: {
            TableName: tableName,
            Key: metaKey(sourceTreeId),
            // As for edits: the source exists and no job holds it (ADR 0009).
            ConditionExpression:
              'attribute_exists(PK) AND (attribute_not_exists(runningUntil) OR runningUntil <= :now)',
            ExpressionAttributeValues: { ':now': startedAt.getTime() },
            ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
          },
        },
        ...newTreePuts(tableName, tree, owner, startedAt, {
          runningJob: id,
          runningJobKind: 'clone',
          runningUntil: startedAt.getTime() + CLONE_TIMEOUT_SECONDS * 1000,
        }),
        {
          Put: {
            TableName: tableName,
            Item: { ...jobKey(tree.treeId, id), ...job, ttl },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
        entryPut(tableName, sourceTreeId, summaryEntry(by, { kind: 'cloned' }, startedAt)),
        // Not which tree: the new tree's members may not belong to it.
        entryPut(tableName, tree.treeId, summaryEntry(by, { kind: 'copied_from_tree' }, startedAt)),
      ]
      for (let attempt = 1; ; attempt += 1) {
        try {
          await client.send(new TransactWriteCommand({ TransactItems: items }))
          return 'started'
        } catch (error) {
          const reasons = cancellationReasons(error)
          const source = reasons?.[0]
          if (source?.Code === 'ConditionalCheckFailed') {
            return source.Item === undefined ? 'no_tree' : busyOutcome(source.Item)
          }
          // Someone edited the source at that moment; editing doesn't stop a clone.
          const met = reasons?.some((reason) => reason.Code === 'TransactionConflict') ?? false
          if (!met || attempt >= MAX_START_ATTEMPTS) throw error
          await wait(attempt)
        }
      }
    },

    async get(treeId, cloneId) {
      const { Item } = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: jobKey(treeId, cloneId),
          ConsistentRead: true,
        }),
      )
      if (!Item) return undefined
      const parsed = storedJobSchema.safeParse(Item)
      // Only the type of failure: the item could hold anything.
      if (!parsed.success) throw new InvalidStoredCloneError('A stored clone failed its schema')
      return parsed.data
    },

    async claim(treeId, cloneId, claimedAt) {
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: jobKey(treeId, cloneId),
            UpdateExpression: 'SET claimedAt = :now',
            ConditionExpression: '#state = :running AND attribute_not_exists(claimedAt)',
            ExpressionAttributeNames: { '#state': 'state' },
            ExpressionAttributeValues: { ':now': claimedAt.toISOString(), ':running': 'running' },
          }),
        )
        return true
      } catch (error) {
        if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false
        throw error
      }
    },

    finish(treeId, cloneId, { copied, homePersonId }, finishedAt) {
      const field = { name: 'copied' as const, value: copied }
      return end(treeId, cloneId, finishedAt, 'done', field, homePersonId)
    },

    fail(treeId, cloneId, failure, finishedAt) {
      return end(treeId, cloneId, finishedAt, 'failed', { name: 'failure', value: failure })
    },
  }
}
