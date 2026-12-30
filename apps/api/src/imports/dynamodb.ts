import {
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type GetCommandOutput,
  type PutCommandOutput,
  type QueryCommandOutput,
  type TransactWriteCommandOutput,
  type UpdateCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { importJobSchema } from '@dendrogeny/domain'
import { z } from 'zod'
import { entryPut } from '../history/dynamodb.ts'
import { summaryEntry } from '../history/summary.ts'
import {
  InvalidStoredImportError,
  type ImportRepository,
  type StartOutcome,
  type StoredImportJob,
} from './repository.ts'
import { IMPORT_TIMEOUT_SECONDS } from './state.ts'

/*
 * Items in the main table (ADR 0002, ADR 0009):
 *
 *   Import  PK TREE#<treeId>  SK IMPORT#<importId>
 *           treeId, id, state, createdBy, size, createdAt, the state's own times,
 *           report or failure, ttl
 *   Tree    PK TREE#<treeId>  SK META
 *           runningJob: the running job's ID; runningJobKind: import, or clear for a clear
 *           job (clear/dynamodb.ts); runningUntil: when the mark lapses, in milliseconds.
 *           Record writes wait while the mark holds (records/dynamodb.ts).
 */

/** How long DynamoDB keeps a job after it was created, through the table's TTL. */
export const JOB_KEPT_DAYS = 30

/** The subset of DynamoDBDocumentClient this repository uses. */
export interface ImportDocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: PutCommand): Promise<PutCommandOutput>
  send(command: QueryCommand): Promise<QueryCommandOutput>
  send(command: UpdateCommand): Promise<UpdateCommandOutput>
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
}

export interface DynamoImportOptions {
  client: ImportDocumentClient
  tableName: string
  /** Pause before retrying a transaction that met another; tests may pass one that returns. */
  wait?: (attempt: number) => Promise<void>
}

const MAX_START_ATTEMPTS = 5

function backoff(attempt: number): Promise<void> {
  const delay = Math.random() * 50 * 2 ** attempt
  return new Promise((resolve) => setTimeout(resolve, delay))
}

/** The cancellation reason codes of a failed transaction, or undefined for another error. */
function cancellationCodes(error: unknown): (string | undefined)[] | undefined {
  if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') return undefined
  const reasons = (error as { CancellationReasons?: { Code?: string }[] }).CancellationReasons
  return (reasons ?? []).map((reason) => reason.Code)
}

const storedJobSchema = z
  .object({ treeId: z.string().min(1), createdBy: z.string().min(1), size: z.int().min(1) })
  .and(importJobSchema)

function jobKey(treeId: string, importId: string) {
  return { PK: `TREE#${treeId}`, SK: `IMPORT#${importId}` }
}

function metaKey(treeId: string) {
  return { PK: `TREE#${treeId}`, SK: 'META' }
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
  wait = backoff,
}: DynamoImportOptions): ImportRepository {
  async function get(treeId: string, importId: string) {
    const { Item } = await client.send(
      new GetCommand({ TableName: tableName, Key: jobKey(treeId, importId), ConsistentRead: true }),
    )
    return Item ? decode(Item) : undefined
  }

  /** Clears this job's mark on META and increases the tree version. */
  function releaseTree(treeId: string, importId: string, finishedAt: Date) {
    return {
      Update: {
        TableName: tableName,
        Key: metaKey(treeId),
        UpdateExpression:
          'SET #version = #version + :one, updatedAt = :now REMOVE runningJob, runningJobKind, runningUntil',
        ConditionExpression: 'runningJob = :id',
        ExpressionAttributeNames: { '#version': 'version' },
        ExpressionAttributeValues: { ':one': 1, ':now': finishedAt.toISOString(), ':id': importId },
      },
    }
  }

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

    get,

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

    async start(treeId, importId, startedAt): Promise<StartOutcome> {
      const until = startedAt.getTime() + IMPORT_TIMEOUT_SECONDS * 1000
      for (let attempt = 1; ; attempt += 1) {
        try {
          await client.send(
            new TransactWriteCommand({
              TransactItems: [
                {
                  Update: {
                    TableName: tableName,
                    Key: jobKey(treeId, importId),
                    UpdateExpression:
                      'SET #state = :running, startedAt = :startedAt REMOVE uploadExpiresAt',
                    ConditionExpression: '#state = :waiting',
                    ExpressionAttributeNames: { '#state': 'state' },
                    ExpressionAttributeValues: {
                      ':running': 'running',
                      ':waiting': 'waiting',
                      ':startedAt': startedAt.toISOString(),
                    },
                  },
                },
                {
                  Update: {
                    TableName: tableName,
                    Key: metaKey(treeId),
                    UpdateExpression:
                      'SET runningJob = :id, runningJobKind = :import, runningUntil = :until',
                    // A mark past its time belongs to a run that died.
                    ConditionExpression:
                      'attribute_exists(PK) AND (attribute_not_exists(runningUntil) OR runningUntil <= :now)',
                    ExpressionAttributeValues: {
                      ':id': importId,
                      ':import': 'import',
                      ':until': until,
                      ':now': startedAt.getTime(),
                    },
                  },
                },
              ],
            }),
          )
          return 'started'
        } catch (error) {
          const codes = cancellationCodes(error)
          if (!codes) throw error
          if (codes[0] === 'ConditionalCheckFailed') return 'not_waiting'
          if (codes[1] === 'ConditionalCheckFailed') return 'tree_busy'
          // Another start met this one; the next try sees what it did.
          if (attempt >= MAX_START_ATTEMPTS) throw error
          await wait(attempt)
        }
      }
    },

    async finish(treeId, importId, report, finishedAt) {
      const job = await get(treeId, importId)
      const { people, families, sources } = report.counts
      const entry =
        job &&
        summaryEntry(
          { userId: job.createdBy },
          { kind: 'import', importId, outcome: 'done', counts: { people, families, sources } },
          finishedAt,
        )
      await client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: tableName,
                Key: jobKey(treeId, importId),
                UpdateExpression: 'SET #state = :done, finishedAt = :finishedAt, report = :report',
                ConditionExpression: '#state = :running',
                ExpressionAttributeNames: { '#state': 'state' },
                ExpressionAttributeValues: {
                  ':done': 'done',
                  ':running': 'running',
                  ':finishedAt': finishedAt.toISOString(),
                  ':report': report,
                },
              },
            },
            releaseTree(treeId, importId, finishedAt),
            ...(entry ? [entryPut(tableName, treeId, entry)] : []),
          ],
        }),
      )
    },

    async fail(treeId, importId, failure, finishedAt) {
      const job = await get(treeId, importId)
      const update = {
        TableName: tableName,
        Key: jobKey(treeId, importId),
        UpdateExpression:
          'SET #state = :failed, finishedAt = :finishedAt, failure = :failure REMOVE uploadExpiresAt',
        ConditionExpression: '#state = :from',
        ExpressionAttributeNames: { '#state': 'state' },
        ExpressionAttributeValues: {
          ':failed': 'failed',
          ':finishedAt': finishedAt.toISOString(),
          ':failure': failure,
          ':from': job?.state ?? 'waiting',
        },
      }
      if (job?.state === 'running') {
        // Only a job that ran is in the tree's history (#209).
        const entry = summaryEntry(
          { userId: job.createdBy },
          { kind: 'import', importId, outcome: 'failed', failure },
          finishedAt,
        )
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              { Update: update },
              releaseTree(treeId, importId, finishedAt),
              entryPut(tableName, treeId, entry),
            ],
          }),
        )
      } else {
        // It never started, so the tree's mark, if any, is another run's.
        await client.send(new UpdateCommand(update))
      }
    },
  }
}
