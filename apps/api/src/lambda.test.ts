import type { APIGatewayProxyResult, LambdaContext, LambdaEvent } from '@hono/aws-lambda'
import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.TABLE_NAME = 'test-table'
  process.env.TRANSFERS_BUCKET = 'test-transfers'
  process.env.MEDIA_BUCKET = 'test-media'
  process.env.CLEAR_FUNCTION_NAME = 'test-clear'
  process.env.IMPORT_FUNCTION_NAME = 'test-import'
  process.env.USER_POOL_ID = 'us-east-2_test'
  process.env.SITE_NAME = 'Example Family Tree'
  process.env.SITE_URL = 'https://tree.example.com'
  process.env.EMAIL_FROM = 'Example Family Tree <noreply@tree.example.com>'
})

const { claimsFromRequestContext, handler } = await import('./lambda.ts')

/** A minimal API Gateway HTTP API (payload format 2.0) event. */
function httpApiEvent(method: string, path: string, authorizer: object = {}): LambdaEvent {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers: { host: 'example.test' },
    body: null,
    isBase64Encoded: false,
    requestContext: {
      accountId: '000000000000',
      authentication: null,
      authorizer,
      apiId: 'test',
      domainName: 'example.test',
      domainPrefix: 'example',
      http: { method, path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'vitest' },
      requestId: 'request-1',
      routeKey: '$default',
      stage: '$default',
      time: '20/Dec/2026:00:00:00 +0000',
      timeEpoch: 0,
    },
  }
}

describe('Lambda handler', () => {
  it('serves an API Gateway HTTP API request', async () => {
    const result = (await handler(
      httpApiEvent('GET', '/api/health'),
      {} as LambdaContext,
    )) as APIGatewayProxyResult
    expect(result.statusCode).toBe(200)
    expect(JSON.parse(result.body)).toEqual({ status: 'ok' })
  })

  it('returns 401 when API Gateway passed no token claims', async () => {
    const result = (await handler(
      httpApiEvent('GET', '/api/me'),
      {} as LambdaContext,
    )) as APIGatewayProxyResult
    expect(result.statusCode).toBe(401)
  })
})

describe('claimsFromRequestContext', () => {
  it("returns the JWT authorizer's claims", () => {
    const claims = { sub: 'user-1', token_use: 'access' }
    expect(claimsFromRequestContext({ authorizer: { jwt: { claims, scopes: null } } })).toEqual(
      claims,
    )
  })

  it.each([
    ['no authorizer', {}],
    ['an empty authorizer', { authorizer: {} }],
    ['a Lambda authorizer', { authorizer: { lambda: { sub: 'user-1' } } }],
    ['no request context', undefined],
  ])('returns undefined for %s', (_case, requestContext) => {
    expect(claimsFromRequestContext(requestContext)).toBeUndefined()
  })
})
