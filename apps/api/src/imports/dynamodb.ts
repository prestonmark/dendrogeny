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
import { importJobSchema, importReviewFields, type ImportFailure } from '@dendrogeny/domain'
import { z } from 'zod'
import { entryKey, entryPut } from '../history/dynamodb.ts'
import type { HistoryCounts } from '../history/repository.ts'
import { summaryEntry } from '../history/summary.ts'
import { busyOutcome } from '../running-job.ts'
import { backoff, refusedAsBusy } from '../transaction-busy.ts'
import {
  ImportMovedOnError,
  InvalidStoredImportError,
  type ApplyOutcome,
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
 *           report or failure, ttl; for a merged import also merge, expiresAt, claimedAt, entryId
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

/**
 * How many times ending a job that holds the tree is tried: up to about 6 seconds in all, so
 * finishing and then failing fit in the 20 kept for them (IMPORT_STOP_SECONDS).
 */
const MAX_END_ATTEMPTS = 7

interface CancellationReason {
  Code?: string
  Item?: Record<string, unknown>
}

/** Why each part of a transaction failed, or undefined for another error. */
function cancellationReasons(error: unknown): CancellationReason[] | undefined {
  if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') return undefined
  return (error as { CancellationReasons?: CancellationReason[] }).CancellationReasons ?? []
}

const isFailedCondition = (error: unknown) =>
  error instanceof Error && error.name === 'ConditionalCheckFailedException'

const jobStateSchema = z.union([
  // The link to a proposal is made when the job is read.
  z.object({
    id: z.string().min(1),
    createdAt: z.iso.datetime(),
    ...importReviewFields,
    state: z.literal('review'),
  }),
  importJobSchema,
])
const storedJobSchema = z
  .object({
    treeId: z.string().min(1),
    createdBy: z.string().min(1),
    size: z.int().min(1),
    merge: z.literal(true).optional(),
    expiresAt: z.iso.datetime().optional(),
    claimedAt: z.iso.datetime().optional(),
    entryId: z.uuid().optional(),
  })
  .and(jobStateSchema)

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

  /**
   * Ends a job that holds the tree. The history function checks a merged import's entry for the
   * copies it saves, and this updates it, so the two can meet (#227): then it's tried again.
   */
  async function end(command: TransactWriteCommand): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await client.send(command)
        return
      } catch (error) {
        if (!refusedAsBusy(error) || attempt >= MAX_END_ATTEMPTS) throw error
        await wait(attempt)
      }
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
          const codes = cancellationReasons(error)?.map((reason) => reason.Code)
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
      const from = job?.state === 'applying' ? 'applying' : 'running'
      const { merge } = report
      const { people, families, sources } = merge?.added ?? report.counts
      await end(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: tableName,
                Key: jobKey(treeId, importId),
                UpdateExpression: 'SET #state = :done, finishedAt = :finishedAt, report = :report',
                ConditionExpression: '#state = :from',
                ExpressionAttributeNames: { '#state': 'state' },
                ExpressionAttributeValues: {
                  ':done': 'done',
                  ':from': from,
                  ':finishedAt': finishedAt.toISOString(),
                  ':report': report,
                },
              },
            },
            releaseTree(treeId, importId, finishedAt),
            ...historyOf(job, finishedAt, {
              outcome: 'done',
              counts: { people, families, sources },
              ...(merge && { changed: merge.changed }),
            }),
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
      if (job?.state === 'running' || job?.state === 'applying') {
        await end(
          new TransactWriteCommand({
            TransactItems: [
              { Update: update },
              releaseTree(treeId, importId, finishedAt),
              ...historyOf(job, finishedAt, { outcome: 'failed', failure }),
            ],
          }),
        )
      } else {
        // It never held the tree, so the tree's mark, if any, is another run's.
        await client.send(new UpdateCommand(update))
      }
    },

    async startMatching(treeId, importId, { startedAt, expiresAt }) {
      return updated({
        Key: jobKey(treeId, importId),
        UpdateExpression:
          'SET #state = :matching, startedAt = :now, claimedAt = :now, expiresAt = :expires REMOVE uploadExpiresAt',
        ConditionExpression: '#state = :waiting',
        ExpressionAttributeNames: { '#state': 'state' },
        ExpressionAttributeValues: {
          ':matching': 'matching',
          ':waiting': 'waiting',
          ':now': startedAt.toISOString(),
          ':expires': expiresAt.toISOString(),
        },
      })
    },

    async rematch(treeId, importId, startedAt) {
      return updated({
        Key: jobKey(treeId, importId),
        UpdateExpression:
          'SET #state = :matching, startedAt = :now REMOVE claimedAt, matchedAt, treeVersion, #counts, finishedAt, failure',
        ConditionExpression:
          'expiresAt > :now AND (#state = :review OR (#state = :failed AND failure = :changed))',
        ExpressionAttributeNames: { '#state': 'state', '#counts': 'counts' },
        ExpressionAttributeValues: {
          ':matching': 'matching',
          ':review': 'review',
          ':failed': 'failed',
          ':changed': 'tree_changed',
          ':now': startedAt.toISOString(),
        },
      })
    },

    async claim(treeId, importId, step, claimedAt) {
      const job = await get(treeId, importId)
      if (!job) return false
      const entry =
        step === 'applying'
          ? summaryEntry(
              { userId: job.createdBy },
              { kind: 'import', importId, outcome: 'started' },
              claimedAt,
            )
          : undefined
      const claim = {
        TableName: tableName,
        Key: jobKey(treeId, importId),
        UpdateExpression: `SET claimedAt = :now${entry ? ', entryId = :entry' : ''}`,
        ConditionExpression: '#state = :step AND attribute_not_exists(claimedAt)',
        ExpressionAttributeNames: { '#state': 'state' },
        ExpressionAttributeValues: {
          ':step': step,
          ':now': claimedAt.toISOString(),
          ...(entry && { ':entry': entry.entryId }),
        },
      }
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              { Update: claim },
              ...(entry ? [entryPut(tableName, treeId, entry)] : []),
            ],
          }),
        )
        return { ...(entry && { entryId: entry.entryId }) }
      } catch (error) {
        if (cancellationReasons(error)?.[0]?.Code === 'ConditionalCheckFailed') return false
        throw error
      }
    },

    async review(treeId, importId, { matchedAt, treeVersion, counts }) {
      const moved = await updated({
        Key: jobKey(treeId, importId),
        UpdateExpression:
          'SET #state = :review, matchedAt = :now, treeVersion = :version, #counts = :counts REMOVE startedAt, claimedAt',
        ConditionExpression: '#state = :matching',
        ExpressionAttributeNames: { '#state': 'state', '#counts': 'counts' },
        ExpressionAttributeValues: {
          ':review': 'review',
          ':matching': 'matching',
          ':now': matchedAt.toISOString(),
          ':version': treeVersion,
          ':counts': counts,
        },
      })
      // As when the tree was cleared meanwhile, which deletes its jobs.
      if (!moved) throw new ImportMovedOnError('The import is no longer being matched')
    },

    async startApplying(treeId, importId, treeVersion, startedAt): Promise<ApplyOutcome> {
      const now = startedAt.toISOString()
      for (let attempt = 1; ; attempt += 1) {
        try {
          await client.send(
            new TransactWriteCommand({
              TransactItems: [
                {
                  Update: {
                    TableName: tableName,
                    Key: jobKey(treeId, importId),
                    UpdateExpression: 'SET #state = :applying, startedAt = :now REMOVE claimedAt',
                    ConditionExpression:
                      '#state = :review AND treeVersion = :version AND expiresAt > :now',
                    ExpressionAttributeNames: { '#state': 'state' },
                    ExpressionAttributeValues: {
                      ':applying': 'applying',
                      ':review': 'review',
                      ':version': treeVersion,
                      ':now': now,
                    },
                  },
                },
                {
                  Update: {
                    TableName: tableName,
                    Key: metaKey(treeId),
                    UpdateExpression:
                      'SET runningJob = :id, runningJobKind = :import, runningUntil = :until',
                    ConditionExpression:
                      '#version = :version AND (attribute_not_exists(runningUntil) OR runningUntil <= :now)',
                    ExpressionAttributeNames: { '#version': 'version' },
                    ExpressionAttributeValues: {
                      ':id': importId,
                      ':import': 'import',
                      ':until': startedAt.getTime() + IMPORT_TIMEOUT_SECONDS * 1000,
                      ':version': treeVersion,
                      ':now': startedAt.getTime(),
                    },
                    ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
                  },
                },
              ],
            }),
          )
          return 'started'
        } catch (error) {
          const reasons = cancellationReasons(error)
          if (!reasons) throw error
          if (reasons[0]?.Code === 'ConditionalCheckFailed') return 'not_ready'
          const meta = reasons[1]
          if (meta?.Code === 'ConditionalCheckFailed') {
            return meta.Item && isBusy(meta.Item, startedAt)
              ? busyOutcome(meta.Item)
              : 'tree_changed'
          }
          if (attempt >= MAX_START_ATTEMPTS) throw error
          await wait(attempt)
        }
      }
    },
  }

  /** Updates one item: false when its condition isn't met. */
  async function updated(
    input: Omit<ConstructorParameters<typeof UpdateCommand>[0], 'TableName'>,
  ): Promise<boolean> {
    try {
      await client.send(new UpdateCommand({ ...input, TableName: tableName }))
      return true
    } catch (error) {
      if (isFailedCondition(error)) return false
      throw error
    }
  }

  /**
   * How the job ended, for the tree's history: a new entry, or for a merged import the one it
   * began with. A merged import that never ran has none.
   */
  function historyOf(
    job: StoredImportJob | undefined,
    at: Date,
    result: {
      outcome: 'done' | 'failed'
      counts?: HistoryCounts
      changed?: HistoryCounts
      failure?: ImportFailure
    },
  ) {
    if (!job) return []
    if (!job.merge) {
      const summary = { kind: 'import' as const, importId: job.id, ...result }
      return [entryPut(tableName, job.treeId, summaryEntry({ userId: job.createdBy }, summary, at))]
    }
    if (job.entryId === undefined) return []
    const parts = Object.entries(result)
    return [
      {
        Update: {
          TableName: tableName,
          Key: entryKey(job.treeId, job.entryId),
          UpdateExpression: `SET ${parts.map(([name]) => `#${name} = :${name}`).join(', ')}`,
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeNames: Object.fromEntries(parts.map(([name]) => [`#${name}`, name])),
          ExpressionAttributeValues: Object.fromEntries(
            parts.map(([name, value]) => [`:${name}`, value]),
          ),
        },
      },
    ]
  }
}

/** Whether a job holds the tree, from META as a cancelled transaction returns it. */
function isBusy({ runningUntil }: Record<string, unknown>, at: Date): boolean {
  const until =
    typeof runningUntil === 'object' && runningUntil !== null && 'N' in runningUntil
      ? Number(runningUntil.N)
      : runningUntil
  return typeof until === 'number' && until > at.getTime()
}
