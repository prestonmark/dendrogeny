import { randomUUID } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import type { Family, Person } from '@dendrogeny/domain'
import { treeGraphSchema } from '@dendrogeny/domain'
import {
  handle,
  type APIGatewayProxyResult,
  type LambdaContext,
  type LambdaEvent,
} from '@hono/aws-lambda'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { createMemoryMembershipRepository } from '../members/memory.ts'
import type { RecordRepository } from '../records/repository.ts'
import { unusedDependencies } from '../testing/records.ts'

// What the integration tests can't show: how a compressed graph leaves Lambda, and a tree
// whose META item has gone.

const TREE = randomUUID()
const USER = 'user-1'

function fakeRecords(
  treeVersion: number | undefined,
  people: Person[],
  families: Family[],
): RecordRepository {
  const unused = () => Promise.reject(new Error('Not used by the graph'))
  return {
    getTreeVersion: () => Promise.resolve(treeVersion),
    list: (_treeId, type) =>
      Promise.resolve((type === 'person' ? people : type === 'family' ? families : []) as never),
    listMedia: unused,
    get: unused,
    hasRecords: unused,
    write: unused,
    putMany: unused,
    applyImport: unused,
    deleteMany: unused,
    putRawRecords: unused,
    listRawRecords: unused,
    deleteRawRecords: unused,
    runningJob: unused,
    getTreeState: unused,
    deleteAll: unused,
  }
}

function appWith(records: RecordRepository) {
  return createApp({
    memberships: createMemoryMembershipRepository({
      trees: [{ treeId: TREE, name: 'Tree' }],
      memberships: [{ treeId: TREE, userId: USER, role: 'viewer' }],
    }),
    records,
    ...unusedDependencies(),
    getClaims: () => ({ sub: USER, token_use: 'access' }),
  })
}

/** A minimal API Gateway HTTP API (payload format 2.0) event. */
function httpApiEvent(path: string, headers: Record<string, string>): LambdaEvent {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers: { host: 'example.test', ...headers },
    body: null,
    isBase64Encoded: false,
    requestContext: {
      accountId: '000000000000',
      authentication: null,
      authorizer: {},
      apiId: 'test',
      domainName: 'example.test',
      domainPrefix: 'example',
      http: {
        method: 'GET',
        path,
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'request-1',
      routeKey: '$default',
      stage: '$default',
      time: '26/Dec/2026:00:00:00 +0000',
      timeEpoch: 0,
    },
  }
}

const people: Person[] = Array.from({ length: 200 }, () => ({
  id: randomUUID(),
  sex: 'female',
  names: [{ given: 'Ada', surname: 'Example' }],
  version: 1,
}))

describe('the graph in Lambda', () => {
  it('leaves compressed and base64-encoded, and reads back as the graph', async () => {
    const handler = handle(appWith(fakeRecords(4, people, [])))
    const result = (await handler(
      httpApiEvent(`/api/trees/${TREE}/graph`, { 'accept-encoding': 'gzip' }),
      {} as LambdaContext,
    )) as APIGatewayProxyResult

    expect(result.statusCode).toBe(200)
    expect(result.isBase64Encoded).toBe(true)
    expect(result.headers?.['content-encoding']).toBe('gzip')
    const json: unknown = JSON.parse(
      gunzipSync(Buffer.from(result.body, 'base64')).toString('utf8'),
    )
    expect(treeGraphSchema.parse(json).people).toHaveLength(200)
  })
})

describe('a tree whose details have gone', () => {
  it('has no graph', async () => {
    const response = await appWith(fakeRecords(undefined, [], [])).request(
      `/api/trees/${TREE}/graph`,
    )
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found' })
  })
})
