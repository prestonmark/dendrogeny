import { S3Client } from '@aws-sdk/client-s3'
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { serve } from '@hono/node-server'
import { createApp } from '../app.ts'
import { createDynamoClearRepository } from '../clear/dynamodb.ts'
import type { ClearRequest } from '../clear/event.ts'
import { runClear } from '../clear/run.ts'
import type { ExportStore } from '../exports/files.ts'
import { createS3ExportStore } from '../exports/files.ts'
import { createDynamoImportRepository } from '../imports/dynamodb.ts'
import { createS3UploadSigner } from '../imports/uploads.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { createDynamoTreeRepository } from '../trees/dynamodb.ts'
import { readTestSignIn } from './test-sign-in.ts'

/** A table in DynamoDB Local, and a client for it. */
export interface LocalTable {
  client: DynamoDBDocumentClient
  tableName: string
}

/**
 * The bucket local upload and download links name. They are signed with fake credentials, so
 * they show what a link limits but don't work: that needs a local S3, not set up yet.
 */
export const LOCAL_TRANSFERS_BUCKET = 'local-transfers'

/** Exports saved by the local server, by key, in memory: there is no local S3. */
export type LocalExportFiles = Map<string, { bytes: Uint8Array; fileName: string }>

export interface LocalAppOptions {
  /** Where exports go; tests pass their own to read them. */
  exportFiles?: LocalExportFiles
  /**
   * Starts a stored clear job. By default the clear runs within the request, so the job is
   * done when the response comes; tests pass their own to see it running.
   */
  startClear?: (request: ClearRequest) => Promise<void>
}

/** The same app as Lambda runs, but signing callers in with the test header. */
export function createLocalApp(
  { client, tableName }: LocalTable,
  { exportFiles = new Map(), startClear }: LocalAppOptions = {},
) {
  const s3 = new S3Client({
    region: 'us-east-2',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  })
  // Links are signed as for S3, so they show what a link names, but they don't download.
  const signer = createS3ExportStore({ client: s3, bucket: LOCAL_TRANSFERS_BUCKET })
  const exportStore: ExportStore = {
    save(key, bytes, fileName) {
      exportFiles.set(key, { bytes, fileName })
      return Promise.resolve()
    },
    signDownload: (key, expiresInSeconds) => signer.signDownload(key, expiresInSeconds),
  }
  const records = createDynamoRecordRepository({ client, tableName })
  const clears = createDynamoClearRepository({ client, tableName })
  const runInRequest = async (request: ClearRequest) => {
    await runClear({ records, clears }, request)
  }
  return createApp({
    memberships: createDynamoMembershipRepository({ client, tableName }),
    records,
    trees: createDynamoTreeRepository({ client, tableName }),
    imports: createDynamoImportRepository({ client, tableName }),
    uploads: createS3UploadSigner({ client: s3, bucket: LOCAL_TRANSFERS_BUCKET }),
    exportStore,
    clears,
    clearStarter: { start: startClear ?? runInRequest },
    getClaims: readTestSignIn,
  })
}

export interface LocalServer {
  url: string
  close(): Promise<void>
}

/** Serves an app over HTTP on this machine only. Port 0 picks a free one. */
export function startLocalServer(
  app: { fetch: (request: Request) => Response | Promise<Response> },
  port: number,
): Promise<LocalServer> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
      resolve({
        url: `http://127.0.0.1:${info.port}`,
        close: () =>
          new Promise((closed, failed) => {
            server.close((error) => {
              if (error) failed(error)
              else closed()
            })
          }),
      })
    })
    server.once('error', reject)
  })
}
