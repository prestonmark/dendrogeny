import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { createDynamoHistoryRepository } from './dynamodb.ts'
import { handleStreamEvent, type StreamBatchResponse } from './save.ts'

const tableName = process.env.TABLE_NAME
if (!tableName) throw new Error('TABLE_NAME is not set')

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const history = createDynamoHistoryRepository({ client, tableName })

/**
 * Entry point for the history function (ADR 0014, #196): batches from the main table's
 * stream, filtered to people, families, sources and media. Reports the first record that failed, so
 * Lambda retries the batch from there.
 */
export function handler(event: unknown): Promise<StreamBatchResponse> {
  return handleStreamEvent(history, event)
}
