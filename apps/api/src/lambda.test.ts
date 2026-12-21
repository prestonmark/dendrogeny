import type { APIGatewayProxyResult, LambdaContext, LambdaEvent } from '@hono/aws-lambda'
import { describe, expect, it } from 'vitest'
import { handler } from './lambda.ts'

/** A minimal API Gateway HTTP API (payload format 2.0) event. */
function httpApiEvent(method: string, path: string): LambdaEvent {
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
      authorizer: {},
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
})
