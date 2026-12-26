import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { handle } from '@hono/aws-lambda'
import { z } from 'zod'
import { createApp } from './app.ts'
import { createDynamoMembershipRepository } from './members/dynamodb.ts'
import { createDynamoRecordRepository } from './records/dynamodb.ts'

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

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}))

const app = createApp({
  memberships: createDynamoMembershipRepository({ client, tableName }),
  records: createDynamoRecordRepository({ client, tableName }),
  getClaims: (c) =>
    claimsFromRequestContext((c.env as { requestContext?: unknown } | undefined)?.requestContext),
})

/** Entry point for the API Lambda, invoked by API Gateway HTTP API (payload format 2.0). */
export const handler = handle(app)
