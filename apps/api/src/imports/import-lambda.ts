import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { createDynamoCloneRepository } from '../clones/dynamodb.ts'
import { cloneRequestFromEvent } from '../clones/event.ts'
import { runClone } from '../clones/run.ts'
import { createDynamoDistinctRepository } from '../duplicates/dynamodb.ts'
import { createDynamoFileRepository } from '../media/dynamodb.ts'
import { createS3MediaStorage } from '../media/storage.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { createDynamoImportRepository } from './dynamodb.ts'
import { importStepFromEvent, uploadsFromEvent } from './event.ts'
import { createS3ImportFileStore } from './files.ts'
import { runImport } from './run.ts'
import { runImportStep } from './run-merge.ts'

const tableName = process.env.TABLE_NAME
if (!tableName) throw new Error('TABLE_NAME is not set')
const transfersBucket = process.env.TRANSFERS_BUCKET
if (!transfersBucket) throw new Error('TRANSFERS_BUCKET is not set')
const mediaBucket = process.env.MEDIA_BUCKET
if (!mediaBucket) throw new Error('MEDIA_BUCKET is not set')

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const s3 = new S3Client({})
const dependencies = {
  records: createDynamoRecordRepository({ client, tableName }),
  imports: createDynamoImportRepository({ client, tableName }),
  clones: createDynamoCloneRepository({ client, tableName }),
  distinct: createDynamoDistinctRepository({ client, tableName }),
  files: createS3ImportFileStore({ client: s3, bucket: transfersBucket }),
}
const cloning = {
  ...dependencies,
  files: createDynamoFileRepository({ client, tableName }),
  storage: createS3MediaStorage({ client: s3, bucket: mediaBucket }),
}

/**
 * Entry point for the import Lambda, which fills trees: invoked by S3 when a file arrives under
 * imports/, and by the API to run a clone, or a merged import's next step (ADR 0014). An error
 * before a job starts lets Lambda retry the event; starting a job is idempotent.
 */
export async function handler(event: unknown): Promise<void> {
  const clone = cloneRequestFromEvent(event)
  if (clone) {
    await runClone(cloning, clone)
    return
  }
  const step = importStepFromEvent(event)
  if (step) {
    await runImportStep(dependencies, step)
    return
  }
  for (const upload of uploadsFromEvent(event)) await runImport(dependencies, upload)
}
