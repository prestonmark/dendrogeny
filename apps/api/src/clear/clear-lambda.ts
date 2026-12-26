import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { createDynamoClearRepository } from './dynamodb.ts'
import { clearRequestFromEvent } from './event.ts'
import { runClear } from './run.ts'

const tableName = process.env.TABLE_NAME
if (!tableName) throw new Error('TABLE_NAME is not set')

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const dependencies = {
  records: createDynamoRecordRepository({ client, tableName }),
  clears: createDynamoClearRepository({ client, tableName }),
}

/**
 * Entry point for the clear Lambda, invoked asynchronously by the API (ADR 0009). An event it
 * doesn't recognise is logged and dropped, so Lambda doesn't retry it.
 */
export async function handler(event: unknown): Promise<void> {
  const request = clearRequestFromEvent(event)
  if (!request) {
    console.error(JSON.stringify({ level: 'error', event: 'clear_event_invalid' }))
    return
  }
  await runClear(dependencies, request)
}
