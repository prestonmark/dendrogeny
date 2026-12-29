import {
  DeleteTableCommand,
  DescribeContinuousBackupsCommand,
  DescribeTableCommand,
  RestoreTableToPointInTimeCommand,
  ScanCommand,
  type DeleteTableCommandOutput,
  type DescribeContinuousBackupsCommandOutput,
  type DescribeTableCommandOutput,
  type RestoreTableToPointInTimeCommandOutput,
  type ScanCommandOutput,
} from '@aws-sdk/client-dynamodb'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RestoreTables, TableKey } from './restore-test.ts'

interface SendOptions {
  abortSignal?: AbortSignal
}

/** The DynamoDB client, as the restore test uses it. */
export interface RestoreClient {
  send(command: DescribeContinuousBackupsCommand): Promise<DescribeContinuousBackupsCommandOutput>
  send(command: RestoreTableToPointInTimeCommand): Promise<RestoreTableToPointInTimeCommandOutput>
  send(command: DescribeTableCommand, options?: SendOptions): Promise<DescribeTableCommandOutput>
  send(command: ScanCommand, options?: SendOptions): Promise<ScanCommandOutput>
  send(command: DeleteTableCommand): Promise<DeleteTableCommandOutput>
}

/** How often to look, and for how long, while a table is restored. */
const POLL_MS = 20_000
const MAX_WAIT_MS = 4 * 60 * 60 * 1000

/**
 * The restore test's tables in DynamoDB (#127). Run from a workstation with the owner's own
 * credentials: the deploy role has none of these permissions.
 */
export function createDynamoDbRestoreTables(client: RestoreClient): RestoreTables {
  /** Resolves once the table is active, looking every 20 seconds for up to four hours. */
  async function waitUntilActive(table: string, signal?: AbortSignal) {
    const giveUp = Date.now() + MAX_WAIT_MS
    for (;;) {
      const { Table } = await client.send(
        new DescribeTableCommand({ TableName: table }),
        signal ? { abortSignal: signal } : undefined,
      )
      if (Table?.TableStatus === 'ACTIVE') return
      if (Date.now() > giveUp) {
        throw Object.assign(new Error(`${table} wasn't ready after four hours`), {
          name: 'TimeoutError',
        })
      }
      await sleep(POLL_MS, undefined, signal ? { signal } : undefined)
    }
  }

  return {
    recoveryWindow: async (table) => {
      const { ContinuousBackupsDescription } = await client.send(
        new DescribeContinuousBackupsCommand({ TableName: table }),
      )
      const pitr = ContinuousBackupsDescription?.PointInTimeRecoveryDescription
      if (pitr?.PointInTimeRecoveryStatus !== 'ENABLED') return undefined
      const { EarliestRestorableDateTime: earliest, LatestRestorableDateTime: latest } = pitr
      return earliest && latest ? { earliest, latest } : undefined
    },

    restore: async ({ source, target, time }) => {
      const { TableDescription } = await client.send(
        new RestoreTableToPointInTimeCommand({
          SourceTableName: source,
          TargetTableName: target,
          ...(time ? { RestoreDateTime: time } : { UseLatestRestorableTime: true }),
          BillingModeOverride: 'PAY_PER_REQUEST',
        }),
      )
      return TableDescription?.RestoreSummary?.RestoreDateTime
    },

    waitUntilReady: waitUntilActive,

    scanKeys: async function* (table, signal) {
      let startKey: ScanCommandOutput['LastEvaluatedKey']
      do {
        const page = await client.send(
          new ScanCommand({
            TableName: table,
            ProjectionExpression: 'PK, SK',
            ...(startKey && { ExclusiveStartKey: startKey }),
          }),
          signal ? { abortSignal: signal } : undefined,
        )
        for (const item of page.Items ?? []) {
          const key: TableKey = { pk: item.PK?.S ?? '', sk: item.SK?.S ?? '' }
          yield key
        }
        startKey = page.LastEvaluatedKey
      } while (startKey)
    },

    // A table still being restored can't be deleted, so wait for it first.
    deleteTable: async (table, signal) => {
      await waitUntilActive(table, signal)
      await client.send(new DeleteTableCommand({ TableName: table }))
    },
  }
}
