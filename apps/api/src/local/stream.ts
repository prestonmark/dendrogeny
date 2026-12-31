import { DescribeTableCommand } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import {
  DescribeStreamCommand,
  DynamoDBStreamsClient,
  GetRecordsCommand,
  GetShardIteratorCommand,
  type Shard,
  type _Record,
} from '@aws-sdk/client-dynamodb-streams'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { handleStreamEvent } from '../history/save.ts'
import type { StreamRecord } from '../history/stream.ts'
import { createS3MediaStorage } from '../media/storage.ts'
import { LOCAL_MEDIA_BUCKET, type LocalTable } from './app.ts'
import { localBucketClient, type LocalBucketFiles } from './bucket.ts'
import { localDynamoClient, readLocalConfig } from './config.ts'

/**
 * DynamoDB Local's stream of a table, read as Lambda reads the real one for the history
 * function (#196). Tests drain it when they choose; the local server drains it every second.
 */
export interface LocalStream {
  /** Every stream record written since the last drain, in Lambda's form. */
  drain(): Promise<StreamRecord[]>
  close(): void
}

/** A stream record as the SDK gives it, as Lambda delivers it: times in seconds. */
function asLambdaRecord(record: _Record): StreamRecord {
  const { dynamodb = {} } = record
  const at = dynamodb.ApproximateCreationDateTime
  return {
    ...(record.eventID !== undefined && { eventID: record.eventID }),
    eventName: record.eventName as StreamRecord['eventName'],
    dynamodb: {
      ...(at && { ApproximateCreationDateTime: Math.floor(at.getTime() / 1000) }),
      ...(dynamodb.Keys && { Keys: dynamodb.Keys }),
      ...(dynamodb.NewImage && { NewImage: dynamodb.NewImage }),
      ...(dynamodb.OldImage && { OldImage: dynamodb.OldImage }),
      ...(dynamodb.SequenceNumber !== undefined && { SequenceNumber: dynamodb.SequenceNumber }),
    },
  }
}

/** Opens the table's stream, from its start. The table must have been made with one. */
export async function openLocalStream({ tableName }: LocalTable): Promise<LocalStream> {
  const config = readLocalConfig({
    DYNAMODB_ENDPOINT: process.env.DYNAMODB_ENDPOINT,
    TABLE_NAME: tableName,
  })
  const dynamo = localDynamoClient(config)
  const streams = new DynamoDBStreamsClient({
    endpoint: config.endpoint,
    region: 'us-east-2',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  })
  const { Table } = await dynamo.send(new DescribeTableCommand({ TableName: tableName }))
  const streamArn = Table?.LatestStreamArn
  if (streamArn === undefined) throw new Error(`Table ${tableName} has no stream`)

  // Where each shard was read to; null once a closed shard has been read to its end.
  const positions = new Map<string, string | null>()

  async function shards(): Promise<Shard[]> {
    const found: Shard[] = []
    let start: string | undefined
    do {
      const { StreamDescription } = await streams.send(
        new DescribeStreamCommand({
          StreamArn: streamArn,
          ...(start !== undefined && { ExclusiveStartShardId: start }),
        }),
      )
      found.push(...(StreamDescription?.Shards ?? []))
      start = StreamDescription?.LastEvaluatedShardId
    } while (start !== undefined)
    return found
  }

  return {
    async drain() {
      const records: StreamRecord[] = []
      for (const { ShardId } of await shards()) {
        if (ShardId === undefined || positions.get(ShardId) === null) continue
        let iterator =
          positions.get(ShardId) ??
          (
            await streams.send(
              new GetShardIteratorCommand({
                StreamArn: streamArn,
                ShardId,
                ShardIteratorType: 'TRIM_HORIZON',
              }),
            )
          ).ShardIterator
        // Read until a page comes back empty: caught up with what's been written.
        while (iterator !== undefined) {
          const page = await streams.send(new GetRecordsCommand({ ShardIterator: iterator }))
          records.push(...(page.Records ?? []).map(asLambdaRecord))
          const caughtUp = (page.Records ?? []).length === 0
          iterator = page.NextShardIterator
          if (caughtUp) break
        }
        positions.set(ShardId, iterator ?? null)
      }
      return records
    },
    close() {
      dynamo.destroy()
      streams.destroy()
    },
  }
}

/**
 * Runs the history function on the table's stream every second, as Lambda would in AWS, so
 * the local server's history has copies, and files that have gone are deleted from `mediaFiles`.
 * Stops when the returned function is called.
 */
export async function runLocalHistory(
  table: LocalTable,
  mediaFiles: LocalBucketFiles,
  everyMs = 1000,
): Promise<() => void> {
  const stream = await openLocalStream(table)
  // It only deletes files, which sends nothing and signs nothing.
  const s3 = localBucketClient(new S3Client({ region: 'us-east-2' }), mediaFiles)
  const dependencies = {
    copies: createDynamoHistoryRepository(table),
    files: createS3MediaStorage({ client: s3, bucket: LOCAL_MEDIA_BUCKET }),
  }
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    void stream
      .drain()
      .then((records) =>
        records.length > 0 ? handleStreamEvent(dependencies, { Records: records }) : undefined,
      )
      .catch((error: unknown) => {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'local_history_failed',
            errorType: error instanceof Error ? error.name : 'unknown',
          }),
        )
      })
      .finally(() => {
        running = false
      })
  }, everyMs)
  return () => {
    clearInterval(timer)
    stream.close()
  }
}
