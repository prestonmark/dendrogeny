import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import { serve } from '@hono/node-server'
import { createApp } from '../app.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { readTestSignIn } from './test-sign-in.ts'

/** A table in DynamoDB Local, and a client for it. */
export interface LocalTable {
  client: DynamoDBDocumentClient
  tableName: string
}

/** The same app as Lambda runs, but signing callers in with the test header. */
export function createLocalApp({ client, tableName }: LocalTable) {
  return createApp({
    memberships: createDynamoMembershipRepository({ client, tableName }),
    records: createDynamoRecordRepository({ client, tableName }),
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
