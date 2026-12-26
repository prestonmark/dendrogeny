import { describe, expect, it } from 'vitest'
import { LocalConfigError, localDynamoClient, readLocalConfig } from './config.ts'

describe('readLocalConfig', () => {
  it('defaults to DynamoDB Local on this machine', () => {
    expect(readLocalConfig({})).toEqual({
      endpoint: 'http://localhost:8000',
      tableName: 'dendrogeny-local-main',
      port: 3001,
      transfersUrl: 'http://127.0.0.1:3001',
    })
  })

  it('reads the endpoint, table name and port from the environment', () => {
    expect(
      readLocalConfig({
        DYNAMODB_ENDPOINT: 'http://127.0.0.1:8100',
        TABLE_NAME: 'dendrogeny-local-other',
        PORT: '4000',
        LOCAL_TRANSFERS_URL: 'http://127.0.0.1:4173',
      }),
    ).toEqual({
      endpoint: 'http://127.0.0.1:8100',
      tableName: 'dendrogeny-local-other',
      port: 4000,
      transfersUrl: 'http://127.0.0.1:4173',
    })
  })

  // Upload and download links name the local server itself, unless the web app's server
  // passes them on from its own address, as the end-to-end tests' does.
  it('links transfers to the local server on its own port by default', () => {
    expect(readLocalConfig({ PORT: '4000' }).transfersUrl).toBe('http://127.0.0.1:4000')
  })

  it.each(['http://localhost:4173', 'http://127.0.0.1:4173', 'http://[::1]:4173'])(
    'accepts the loopback transfers address %s',
    (address) => {
      expect(readLocalConfig({ LOCAL_TRANSFERS_URL: address }).transfersUrl).toBe(address)
    },
  )

  it.each([
    'https://example.com',
    'http://192.168.1.20:4173',
    'http://127.0.0.1:4173/files',
    'http://127.0.0.1:4173/',
    'not a url',
  ])('refuses the transfers address %s', (address) => {
    expect(() => readLocalConfig({ LOCAL_TRANSFERS_URL: address })).toThrow(LocalConfigError)
  })

  it.each(['http://localhost:8000', 'http://127.0.0.1:8000', 'http://[::1]:8000'])(
    'accepts the loopback endpoint %s',
    (endpoint) => {
      expect(readLocalConfig({ DYNAMODB_ENDPOINT: endpoint }).endpoint).toBe(endpoint)
    },
  )

  // The test sign-in lets anyone act as anyone, so it must never reach a real table.
  it.each([
    'https://dynamodb.us-east-2.amazonaws.com',
    'http://dynamodb.us-east-2.amazonaws.com',
    'http://192.168.1.20:8000',
    'http://localhost.example.com:8000',
    'not a url',
  ])('refuses the endpoint %s', (endpoint) => {
    expect(() => readLocalConfig({ DYNAMODB_ENDPOINT: endpoint })).toThrow(LocalConfigError)
  })

  it.each(['0', '-1', '70000', '3001x', ''])('refuses the port %j', (port) => {
    expect(() => readLocalConfig({ PORT: port })).toThrow(LocalConfigError)
  })

  it('refuses a table name that belongs to a deployed environment', () => {
    expect(() => readLocalConfig({ TABLE_NAME: 'dendrogeny-dev-main' })).toThrow(LocalConfigError)
    expect(() => readLocalConfig({ TABLE_NAME: 'dendrogeny-prod-main' })).toThrow(LocalConfigError)
  })
})

describe('localDynamoClient', () => {
  it('uses fake credentials, never the ones in your AWS profile', async () => {
    const client = localDynamoClient(readLocalConfig({}))
    const credentials = await client.config.credentials()
    expect(credentials.accessKeyId).toBe('local')
    expect(credentials.secretAccessKey).toBe('local')
    expect(credentials.sessionToken).toBeUndefined()
  })

  it('talks to the configured endpoint', async () => {
    const client = localDynamoClient(
      readLocalConfig({ DYNAMODB_ENDPOINT: 'http://127.0.0.1:8100' }),
    )
    const endpoint = await client.config.endpoint?.()
    expect(endpoint?.hostname).toBe('127.0.0.1')
    expect(endpoint?.port).toBe(8100)
  })
})
