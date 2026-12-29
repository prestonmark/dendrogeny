import {
  DeleteTableCommand,
  DescribeContinuousBackupsCommand,
  DescribeTableCommand,
  RestoreTableToPointInTimeCommand,
  ScanCommand,
} from '@aws-sdk/client-dynamodb'
import { describe, expect, it } from 'vitest'
import { createDynamoDbRestoreTables, type RestoreClient } from './dynamodb.ts'
import type { TableKey } from './restore-test.ts'

// The restore test's tables in DynamoDB (#127), with a fake client recording what it's sent.

type Sent =
  | DescribeContinuousBackupsCommand
  | RestoreTableToPointInTimeCommand
  | DescribeTableCommand
  | ScanCommand
  | DeleteTableCommand

const EARLIEST = new Date('2026-11-23T15:00:00Z')
const LATEST = new Date('2026-12-28T14:59:00Z')

function fakeClient({
  pointInTime = 'ENABLED',
  pages = [] as TableKey[][],
}: { pointInTime?: 'ENABLED' | 'DISABLED'; pages?: TableKey[][] } = {}) {
  const sent: Sent[] = []
  const options: unknown[] = []
  const client: RestoreClient = {
    send(command: Sent, sendOptions?: unknown) {
      sent.push(command)
      options.push(sendOptions)
      if (command instanceof DescribeContinuousBackupsCommand) {
        return Promise.resolve({
          ContinuousBackupsDescription: {
            ContinuousBackupsStatus: 'ENABLED',
            PointInTimeRecoveryDescription: {
              PointInTimeRecoveryStatus: pointInTime,
              ...(pointInTime === 'ENABLED' && {
                EarliestRestorableDateTime: EARLIEST,
                LatestRestorableDateTime: LATEST,
              }),
            },
          },
          $metadata: {},
        })
      }
      if (command instanceof RestoreTableToPointInTimeCommand) {
        return Promise.resolve({
          TableDescription: {
            TableName: command.input.TargetTableName,
            TableStatus: 'CREATING',
            RestoreSummary: {
              RestoreDateTime: command.input.RestoreDateTime ?? LATEST,
              RestoreInProgress: true,
            },
          },
          $metadata: {},
        })
      }
      if (command instanceof DescribeTableCommand) {
        return Promise.resolve({ Table: { TableStatus: 'ACTIVE' }, $metadata: {} })
      }
      if (command instanceof ScanCommand) {
        const start = command.input.ExclusiveStartKey?.page?.N
        const index = start === undefined ? 0 : Number(start)
        const items = (pages[index] ?? []).map(({ pk, sk }) => ({ PK: { S: pk }, SK: { S: sk } }))
        return Promise.resolve({
          Items: items,
          ...(index + 1 < pages.length && {
            LastEvaluatedKey: { page: { N: String(index + 1) } },
          }),
          $metadata: {},
        })
      }
      return Promise.resolve({ $metadata: {} })
    },
  }
  return { client, sent, options }
}

describe('createDynamoDbRestoreTables', () => {
  it('reads the window point-in-time recovery can restore from', async () => {
    const { client, sent } = fakeClient()
    const tables = createDynamoDbRestoreTables(client)
    expect(await tables.recoveryWindow('dendrogeny-dev-main')).toEqual({
      earliest: EARLIEST,
      latest: LATEST,
    })
    expect(sent[0]?.input).toEqual({ TableName: 'dendrogeny-dev-main' })
  })

  it('finds no window when point-in-time recovery is off', async () => {
    const { client } = fakeClient({ pointInTime: 'DISABLED' })
    expect(
      await createDynamoDbRestoreTables(client).recoveryWindow('dendrogeny-dev-main'),
    ).toBeUndefined()
  })

  it('restores the latest restorable time, on demand, returning the time restored', async () => {
    const { client, sent } = fakeClient()
    const restored = await createDynamoDbRestoreTables(client).restore({
      source: 'dendrogeny-dev-main',
      target: 'dendrogeny-dev-restore-20261228-150405',
    })
    expect(sent[0]).toBeInstanceOf(RestoreTableToPointInTimeCommand)
    expect(sent[0]?.input).toEqual({
      SourceTableName: 'dendrogeny-dev-main',
      TargetTableName: 'dendrogeny-dev-restore-20261228-150405',
      UseLatestRestorableTime: true,
      BillingModeOverride: 'PAY_PER_REQUEST',
    })
    expect(restored).toEqual(LATEST)
  })

  it('restores a time asked for', async () => {
    const time = new Date('2026-12-27T12:00:00Z')
    const { client, sent } = fakeClient()
    const restored = await createDynamoDbRestoreTables(client).restore({
      source: 'dendrogeny-dev-main',
      target: 'dendrogeny-dev-restore-20261228-150405',
      time,
    })
    expect(sent[0]?.input).toEqual({
      SourceTableName: 'dendrogeny-dev-main',
      TargetTableName: 'dendrogeny-dev-restore-20261228-150405',
      RestoreDateTime: time,
      BillingModeOverride: 'PAY_PER_REQUEST',
    })
    expect(restored).toEqual(time)
  })

  it('waits until the table is active', async () => {
    const { client, sent } = fakeClient()
    await createDynamoDbRestoreTables(client).waitUntilReady('dendrogeny-dev-restore-x')
    expect(sent.at(-1)).toBeInstanceOf(DescribeTableCommand)
    expect(sent.at(-1)?.input).toEqual({ TableName: 'dendrogeny-dev-restore-x' })
  })

  it('scans every page for keys only, passing on the signal to stop', async () => {
    const { client, sent, options } = fakeClient({
      pages: [
        [
          { pk: 'TREE#t-1', sk: 'META' },
          { pk: 'TREE#t-1', sk: 'PERSON#p-1' },
        ],
        [{ pk: 'USER#u-1', sk: 'ACCOUNT' }],
      ],
    })
    const stop = new AbortController()
    const keys: TableKey[] = []
    for await (const key of createDynamoDbRestoreTables(client).scanKeys(
      'dendrogeny-dev-main',
      stop.signal,
    )) {
      keys.push(key)
    }
    expect(keys).toEqual([
      { pk: 'TREE#t-1', sk: 'META' },
      { pk: 'TREE#t-1', sk: 'PERSON#p-1' },
      { pk: 'USER#u-1', sk: 'ACCOUNT' },
    ])
    expect(sent.map((command) => command.input)).toEqual([
      { TableName: 'dendrogeny-dev-main', ProjectionExpression: 'PK, SK' },
      {
        TableName: 'dendrogeny-dev-main',
        ProjectionExpression: 'PK, SK',
        ExclusiveStartKey: { page: { N: '1' } },
      },
    ])
    expect(options).toEqual([{ abortSignal: stop.signal }, { abortSignal: stop.signal }])
  })

  it('waits for a table still being restored to be active, then deletes it', async () => {
    const { client, sent } = fakeClient()
    await createDynamoDbRestoreTables(client).deleteTable('dendrogeny-dev-restore-x')
    expect(sent.map((command) => command.constructor.name)).toEqual([
      'DescribeTableCommand',
      'DeleteTableCommand',
    ])
    expect(sent.at(-1)?.input).toEqual({ TableName: 'dendrogeny-dev-restore-x' })
  })
})
