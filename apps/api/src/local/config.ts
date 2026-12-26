import { DynamoDBClient } from '@aws-sdk/client-dynamodb'

/**
 * Settings for the local API server and integration tests. The test sign-in lets any caller
 * act as anyone, so these only ever point at DynamoDB Local on this machine.
 */
export interface LocalConfig {
  /** DynamoDB Local's address: loopback only. */
  endpoint: string
  tableName: string
  port: number
  /**
   * The address upload and download links name, where the local server stands in for the
   * transfers bucket: the server itself by default, or a web server that passes them on to it.
   */
  transfersUrl: string
}

export class LocalConfigError extends Error {
  override name = 'LocalConfigError'
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const DEPLOYED_TABLE = /^dendrogeny-(dev|prod)-/
const TABLE_NAME = /^[A-Za-z0-9_.-]{3,255}$/

export function readLocalConfig(env: Record<string, string | undefined>): LocalConfig {
  const endpoint = env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000'
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    throw new LocalConfigError('DYNAMODB_ENDPOINT is not a URL')
  }
  if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new LocalConfigError(
      'DYNAMODB_ENDPOINT must be DynamoDB Local on this machine, such as http://localhost:8000',
    )
  }

  const tableName = env.TABLE_NAME ?? 'dendrogeny-local-main'
  if (!TABLE_NAME.test(tableName) || DEPLOYED_TABLE.test(tableName)) {
    throw new LocalConfigError('TABLE_NAME must be a local table, not a dev or prod one')
  }

  const portText = env.PORT ?? '3001'
  const port = Number(portText)
  if (!/^\d+$/.test(portText) || port < 1 || port > 65_535) {
    throw new LocalConfigError('PORT must be a number from 1 to 65535')
  }

  const transfersUrl = env.LOCAL_TRANSFERS_URL ?? `http://127.0.0.1:${portText}`
  if (!isLoopbackOrigin(transfersUrl)) {
    throw new LocalConfigError(
      'LOCAL_TRANSFERS_URL must be an address on this machine with no path, such as http://127.0.0.1:4174',
    )
  }

  return { endpoint, tableName, port, transfersUrl }
}

/** Whether the text is exactly an http origin on this machine, such as http://localhost:5173. */
export function isLoopbackOrigin(text: string): boolean {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return false
  }
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname) && url.origin === text
}

/** A DynamoDB client for DynamoDB Local, with fake credentials so your AWS profile is unused. */
export function localDynamoClient(config: LocalConfig): DynamoDBClient {
  return new DynamoDBClient({
    endpoint: config.endpoint,
    region: 'us-east-2',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  })
}
