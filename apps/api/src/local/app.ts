import { S3Client } from '@aws-sdk/client-s3'
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { serve } from '@hono/node-server'
import { createApp } from '../app.ts'
import type { AccountDirectory } from '../accounts/directory.ts'
import { createMemoryAccountDirectory } from '../accounts/memory.ts'
import { createDynamoClearRepository } from '../clear/dynamodb.ts'
import type { Site } from '../email/invitation.ts'
import type { Mailer } from '../email/mailer.ts'
import { createMemoryMailer } from '../email/memory.ts'
import type { ClearRequest } from '../clear/event.ts'
import { runClear } from '../clear/run.ts'
import { createDynamoCloneRepository } from '../clones/dynamodb.ts'
import type { CloneRequest } from '../clones/event.ts'
import { runClone } from '../clones/run.ts'
import { createDynamoDistinctRepository } from '../duplicates/dynamodb.ts'
import type { ExportStore } from '../exports/files.ts'
import { createS3ExportStore } from '../exports/files.ts'
import { createDynamoImportRepository } from '../imports/dynamodb.ts'
import { createDynamoLinkRepository } from '../links/dynamodb.ts'
import type { ImportStepRequest } from '../imports/event.ts'
import { createS3ImportFileStore, type ProposalStore } from '../imports/files.ts'
import { runImportStep } from '../imports/run-merge.ts'
import { createS3UploadSigner } from '../imports/uploads.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { createDynamoNameRepository } from '../names/dynamodb.ts'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { createDynamoSignInRepository } from '../sign-in/dynamodb.ts'
import { createDynamoTreeRepository } from '../trees/dynamodb.ts'
import { readTestSignIn } from './test-sign-in.ts'
import { localTransferRoutes } from './transfers.ts'

/** A table in DynamoDB Local, and a client for it. */
export interface LocalTable {
  client: DynamoDBDocumentClient
  tableName: string
  /**
   * The table as one function's role reaches it. Tests give this, so that what a role doesn't
   * allow is refused as in AWS (testing/roles.ts); the local server's functions share a client.
   */
  asRole?: (role: 'api' | 'clear' | 'import') => LocalTable
}

/**
 * The bucket local upload and download links name. The local server stands in for it at
 * `<transfersUrl>/local-transfers/`, checking the links as S3 does (transfers.ts).
 */
export const LOCAL_TRANSFERS_BUCKET = 'local-transfers'

/** The local server's own address, where its links point unless told otherwise. */
export const DEFAULT_TRANSFERS_URL = 'http://127.0.0.1:3001'

const LOCAL_CREDENTIALS = { accessKeyId: 'local', secretAccessKey: 'local' }

/** Exports saved by the local server, by key, in memory: there is no local S3. */
export type LocalExportFiles = Map<string, { bytes: Uint8Array; fileName: string }>

/** What merged imports keep for review, by key and compressed, in memory as exports are. */
export type LocalProposalFiles = Map<string, Uint8Array>

export interface LocalAppOptions {
  /**
   * The address upload and download links name: the local server itself, or a web server
   * that passes `/local-transfers/` on to it. Defaults to DEFAULT_TRANSFERS_URL.
   */
  transfersUrl?: string
  /** Where exports go; tests pass their own to read them. */
  exportFiles?: LocalExportFiles
  /** Where merged imports keep their files; tests pass their own to read them. */
  proposalFiles?: LocalProposalFiles
  /**
   * Starts a stored clear job. By default the clear runs within the request, so the job is
   * done when the response comes; tests pass their own to see it running.
   */
  startClear?: (request: ClearRequest) => Promise<void>
  /** Starts a stored clone, which by default runs within the request, as a clear does. */
  startClone?: (request: CloneRequest) => Promise<void>
  /** Starts a merged import's next step, which by default runs within the request too. */
  startImport?: (request: ImportStepRequest) => Promise<void>
  /** Sign-in accounts. There is no local Cognito, so by default an empty one in memory. */
  accounts?: AccountDirectory
  /** Sends email. By default one that keeps it in memory: the local server sends none. */
  mailer?: Mailer
  /** The site's name and address, for emails. Defaults to LOCAL_SITE. */
  site?: Site
  /** How many accounts or trees one page of the admin's lists holds; tests make it small. */
  adminPageSize?: number
}

/** The site as the local server names it in emails. */
export const LOCAL_SITE: Site = { name: 'Dendrogeny (local)', url: 'http://localhost:5173' }

/** The same app as Lambda runs, but signing callers in with the test header. */
export function createLocalApp(
  table: LocalTable,
  {
    transfersUrl = DEFAULT_TRANSFERS_URL,
    exportFiles = new Map(),
    proposalFiles = new Map(),
    startClear,
    startClone,
    startImport,
    accounts = createMemoryAccountDirectory(),
    mailer = createMemoryMailer(),
    site = LOCAL_SITE,
    adminPageSize,
  }: LocalAppOptions = {},
) {
  // Links are signed as for S3, with the bucket in the path, at the local server's address.
  const s3 = new S3Client({
    region: 'us-east-2',
    credentials: LOCAL_CREDENTIALS,
    endpoint: transfersUrl,
    forcePathStyle: true,
  })
  const signer = createS3ExportStore({ client: s3, bucket: LOCAL_TRANSFERS_BUCKET })
  const exportStore: ExportStore = {
    save(key, bytes, fileName) {
      exportFiles.set(key, { bytes, fileName })
      return Promise.resolve()
    },
    signDownload: (key, expiresInSeconds) => signer.signDownload(key, expiresInSeconds),
  }
  const proposalSigner = createS3ImportFileStore({ client: s3, bucket: LOCAL_TRANSFERS_BUCKET })
  const proposals: ProposalStore = {
    read(key) {
      const file = proposalFiles.get(key)
      return file ? Promise.resolve(file) : Promise.reject(new Error('No such file'))
    },
    save(key, gzipped) {
      proposalFiles.set(key, gzipped)
      return Promise.resolve()
    },
    delete(key) {
      proposalFiles.delete(key)
      return Promise.resolve()
    },
    signDownload: (key, expiresInSeconds) => proposalSigner.signDownload(key, expiresInSeconds),
  }
  const { client, tableName } = table.asRole?.('api') ?? table
  const records = createDynamoRecordRepository({ client, tableName })
  const imports = createDynamoImportRepository({ client, tableName })
  const clears = createDynamoClearRepository({ client, tableName })
  const clones = createDynamoCloneRepository({ client, tableName })
  const distinct = createDynamoDistinctRepository({ client, tableName })

  // What the clear and import functions run, with what their own entry points build.
  const clearTable = table.asRole?.('clear') ?? table
  const clearing = {
    records: createDynamoRecordRepository(clearTable),
    clears: createDynamoClearRepository(clearTable),
  }
  const importTable = table.asRole?.('import') ?? table
  const importing = {
    records: createDynamoRecordRepository(importTable),
    imports: createDynamoImportRepository(importTable),
    clones: createDynamoCloneRepository(importTable),
    distinct: createDynamoDistinctRepository(importTable),
  }
  const cloneInRequest = async (request: CloneRequest) => {
    await runClone(importing, request)
  }
  const runInRequest = async (request: ClearRequest) => {
    await runClear(clearing, request)
  }
  const stepInRequest = async (request: ImportStepRequest) => {
    await runImportStep({ ...importing, files: proposals }, request)
  }
  const app = createApp({
    memberships: createDynamoMembershipRepository({ client, tableName }),
    records,
    trees: createDynamoTreeRepository({ client, tableName }),
    imports,
    uploads: createS3UploadSigner({ client: s3, bucket: LOCAL_TRANSFERS_BUCKET }),
    proposals,
    importStarter: { start: startImport ?? stepInRequest },
    exportStore,
    clears,
    clearStarter: { start: startClear ?? runInRequest },
    clones,
    cloneStarter: { start: startClone ?? cloneInRequest },
    links: createDynamoLinkRepository({ client, tableName }),
    distinct,
    accounts,
    signIns: createDynamoSignInRepository({ client, tableName }),
    names: createDynamoNameRepository({ client, tableName }),
    history: createDynamoHistoryRepository({ client, tableName }),
    mailer,
    site,
    getClaims: readTestSignIn,
    ...(adminPageSize !== undefined && { adminPageSize }),
  })
  app.route(
    `/${LOCAL_TRANSFERS_BUCKET}`,
    localTransferRoutes({
      s3,
      bucket: LOCAL_TRANSFERS_BUCKET,
      secretAccessKey: LOCAL_CREDENTIALS.secretAccessKey,
      exportFiles,
      proposals,
      proposalFiles,
      importer: importing,
    }),
  )
  return app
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
