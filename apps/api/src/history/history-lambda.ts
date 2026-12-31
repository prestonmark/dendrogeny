import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { createS3MediaStorage } from '../media/storage.ts'
import { createDynamoHistoryRepository } from './dynamodb.ts'
import { handleStreamEvent, type StreamBatchResponse } from './save.ts'

const tableName = process.env.TABLE_NAME
if (!tableName) throw new Error('TABLE_NAME is not set')
const mediaBucket = process.env.MEDIA_BUCKET
if (!mediaBucket) throw new Error('MEDIA_BUCKET is not set')

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const dependencies = {
  copies: createDynamoHistoryRepository({ client, tableName }),
  files: createS3MediaStorage({ client: new S3Client({}), bucket: mediaBucket }),
}

/**
 * Entry point for the history function (ADR 0014, #196): batches from the main table's
 * stream, filtered to people, families, sources, media and files that have gone (ADR 0015).
 * Reports the first record that failed, so Lambda retries the batch from there.
 */
export function handler(event: unknown): Promise<StreamBatchResponse> {
  return handleStreamEvent(dependencies, event)
}
