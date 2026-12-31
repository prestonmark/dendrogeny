import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { LambdaClient } from '@aws-sdk/client-lambda'
import { S3Client } from '@aws-sdk/client-s3'
import { SESv2Client } from '@aws-sdk/client-sesv2'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { handle } from '@hono/aws-lambda'
import { z } from 'zod'
import { createCognitoAccountDirectory } from './accounts/cognito.ts'
import { createApp } from './app.ts'
import { createDynamoClearRepository } from './clear/dynamodb.ts'
import { createLambdaClearStarter } from './clear/starter.ts'
import { createDynamoCloneRepository } from './clones/dynamodb.ts'
import { createLambdaCloneStarter } from './clones/starter.ts'
import { createDynamoDistinctRepository } from './duplicates/dynamodb.ts'
import { createSesMailer } from './email/ses.ts'
import { createS3ExportStore } from './exports/files.ts'
import { createDynamoImportRepository } from './imports/dynamodb.ts'
import { createS3ImportFileStore } from './imports/files.ts'
import { createLambdaImportStarter } from './imports/starter.ts'
import { createS3UploadSigner } from './imports/uploads.ts'
import { createDynamoLinkRepository } from './links/dynamodb.ts'
import { createDynamoFileRepository } from './media/dynamodb.ts'
import { createS3MediaStorage } from './media/storage.ts'
import { createDynamoMembershipRepository } from './members/dynamodb.ts'
import { createDynamoRecordRepository } from './records/dynamodb.ts'
import { createDynamoNameRepository } from './names/dynamodb.ts'
import { createDynamoHistoryRepository } from './history/dynamodb.ts'
import { createDynamoSignInRepository } from './sign-in/dynamodb.ts'
import { createDynamoTreeRepository } from './trees/dynamodb.ts'

const authorizerSchema = z.object({
  authorizer: z.object({ jwt: z.object({ claims: z.record(z.string(), z.unknown()) }) }),
})

/**
 * The claims API Gateway's JWT authorizer verified, from an HTTP API (payload 2.0) request
 * context. Undefined when the route had no authorizer.
 */
export function claimsFromRequestContext(requestContext: unknown): unknown {
  const parsed = authorizerSchema.safeParse(requestContext)
  return parsed.success ? parsed.data.authorizer.jwt.claims : undefined
}

const tableName = process.env.TABLE_NAME
if (!tableName) throw new Error('TABLE_NAME is not set')
const transfersBucket = process.env.TRANSFERS_BUCKET
if (!transfersBucket) throw new Error('TRANSFERS_BUCKET is not set')
const mediaBucket = process.env.MEDIA_BUCKET
if (!mediaBucket) throw new Error('MEDIA_BUCKET is not set')
const clearFunctionName = process.env.CLEAR_FUNCTION_NAME
if (!clearFunctionName) throw new Error('CLEAR_FUNCTION_NAME is not set')
const importFunctionName = process.env.IMPORT_FUNCTION_NAME
if (!importFunctionName) throw new Error('IMPORT_FUNCTION_NAME is not set')
const userPoolId = process.env.USER_POOL_ID
if (!userPoolId) throw new Error('USER_POOL_ID is not set')
const siteName = process.env.SITE_NAME
if (!siteName) throw new Error('SITE_NAME is not set')
const siteUrl = process.env.SITE_URL
if (!siteUrl) throw new Error('SITE_URL is not set')
const emailFrom = process.env.EMAIL_FROM
if (!emailFrom) throw new Error('EMAIL_FROM is not set')

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const s3 = new S3Client({})
const lambda = new LambdaClient({})

const app = createApp({
  memberships: createDynamoMembershipRepository({ client, tableName }),
  records: createDynamoRecordRepository({ client, tableName }),
  trees: createDynamoTreeRepository({ client, tableName }),
  imports: createDynamoImportRepository({ client, tableName }),
  uploads: createS3UploadSigner({ client: s3, bucket: transfersBucket }),
  proposals: createS3ImportFileStore({ client: s3, bucket: transfersBucket }),
  files: createDynamoFileRepository({ client, tableName }),
  mediaStorage: createS3MediaStorage({ client: s3, bucket: mediaBucket }),
  importStarter: createLambdaImportStarter({ client: lambda, functionName: importFunctionName }),
  exportStore: createS3ExportStore({ client: s3, bucket: transfersBucket }),
  clears: createDynamoClearRepository({ client, tableName }),
  clearStarter: createLambdaClearStarter({
    client: lambda,
    functionName: clearFunctionName,
  }),
  clones: createDynamoCloneRepository({ client, tableName }),
  cloneStarter: createLambdaCloneStarter({
    client: lambda,
    functionName: importFunctionName,
  }),
  links: createDynamoLinkRepository({ client, tableName }),
  distinct: createDynamoDistinctRepository({ client, tableName }),
  accounts: createCognitoAccountDirectory({
    client: new CognitoIdentityProviderClient({}),
    userPoolId,
  }),
  signIns: createDynamoSignInRepository({ client, tableName }),
  names: createDynamoNameRepository({ client, tableName }),
  history: createDynamoHistoryRepository({ client, tableName }),
  mailer: createSesMailer({ client: new SESv2Client({}), from: emailFrom }),
  site: { name: siteName, url: siteUrl },
  getClaims: (c) =>
    claimsFromRequestContext((c.env as { requestContext?: unknown } | undefined)?.requestContext),
})

/** Entry point for the API Lambda, invoked by API Gateway HTTP API (payload format 2.0). */
export const handler = handle(app)
