import { randomUUID } from 'node:crypto'
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb'
import {
  BatchWriteCommand,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb'
import { describe, expect, it, vi } from 'vitest'
import {
  BATCH_RETRY_LIMIT_MS,
  batchRetryDelayLimit,
  createDynamoRecordRepository,
  type RecordDocumentClient,
} from './dynamodb.ts'
import { BatchWriteIncompleteError, ConflictError, DeadlineReachedError } from './repository.ts'

// What DynamoDB Local can't be made to do: leave batch items unprocessed, or lose races
// over and over. The integration tests cover everything else.

const TABLE = 'test-table'
const TREE = 'tree-a'

type Command = GetCommand | QueryCommand | TransactWriteCommand | BatchWriteCommand | UpdateCommand

function fakeClient(respond: (command: Command) => unknown) {
  const send = vi.fn(async (command: Command) => {
    const answer = respond(command)
    if (answer instanceof Error) throw answer
    return Promise.resolve(answer)
  })
  return { client: { send } as unknown as RecordDocumentClient, send }
}

function repository(client: RecordDocumentClient, wait = vi.fn(() => Promise.resolve())) {
  return { records: createDynamoRecordRepository({ client, tableName: TABLE, wait }), wait }
}

function person() {
  return {
    type: 'person' as const,
    record: { id: randomUUID(), sex: 'unknown' as const, names: [] },
  }
}

/** BatchWrite requests in the order sent, as the number of items in each. */
function batchSizes(send: ReturnType<typeof fakeClient>['send']): number[] {
  return send.mock.calls
    .map(([command]) => command)
    .filter((command) => command instanceof BatchWriteCommand)
    .map((command) => command.input.RequestItems?.[TABLE]?.length ?? 0)
}

describe('putMany', () => {
  it('writes in batches of 25', async () => {
    const { client, send } = fakeClient(() => ({}))
    await repository(client).records.putMany(TREE, Array.from({ length: 60 }, person))
    expect(batchSizes(send)).toEqual([25, 25, 10])
  })

  it('retries unprocessed items with backoff until they are written', async () => {
    let calls = 0
    const { client, send } = fakeClient((command) => {
      calls += 1
      if (!(command instanceof BatchWriteCommand)) return {}
      // The first two answers leave the last three items unprocessed.
      const items = command.input.RequestItems?.[TABLE] ?? []
      return calls <= 2 ? { UnprocessedItems: { [TABLE]: items.slice(-3) } } : {}
    })
    const { records, wait } = repository(client)

    await records.putMany(TREE, Array.from({ length: 5 }, person))

    expect(batchSizes(send)).toEqual([5, 3, 3])
    expect(wait.mock.calls).toEqual([[1], [2]])
  })

  it('gives up after 10 tries when items stay unprocessed, naming only a count', async () => {
    const { client } = fakeClient((command) =>
      command instanceof BatchWriteCommand
        ? { UnprocessedItems: { [TABLE]: command.input.RequestItems?.[TABLE] ?? [] } }
        : {},
    )
    const { records, wait } = repository(client)

    const writing = records.putMany(TREE, [person()])
    await expect(writing).rejects.toBeInstanceOf(BatchWriteIncompleteError)
    await expect(writing).rejects.toThrow(/1 item/)
    expect(wait).toHaveBeenCalledTimes(9)
  })
})

describe('the pause between batch tries', () => {
  it('doubles from 100 ms, up to a second, so throttling one tree has time to pass', () => {
    expect([1, 2, 3, 4, 5, 9].map(batchRetryDelayLimit)).toEqual([100, 200, 400, 800, 1000, 1000])
    expect(BATCH_RETRY_LIMIT_MS).toBe(1000)
  })
})

describe('deleteMany', () => {
  it('deletes in batches of 25, by key only', async () => {
    const { client, send } = fakeClient(() => ({}))
    const ids = Array.from({ length: 30 }, () => randomUUID())
    await repository(client).records.deleteMany(
      TREE,
      ids.map((id) => ({ type: 'family', id })),
    )

    expect(batchSizes(send)).toEqual([25, 5])
    const first = send.mock.calls[0]?.[0] as BatchWriteCommand
    expect(first.input.RequestItems?.[TABLE]?.[0]).toEqual({
      DeleteRequest: { Key: { PK: `TREE#${TREE}`, SK: `FAMILY#${String(ids[0])}` } },
    })
  })
})

describe('write, when it keeps losing races for the tree version', () => {
  /** Each transaction fails only on the tree's META item, the last in the transaction. */
  function losingClient(reason: 'ConditionalCheckFailed' | 'TransactionConflict') {
    let version = 3
    return fakeClient((command) => {
      if (command instanceof GetCommand) return { Item: { version } }
      if (command instanceof TransactWriteCommand) {
        version += 1
        const items = command.input.TransactItems ?? []
        return new TransactionCanceledException({
          message: 'Transaction cancelled',
          $metadata: {},
          CancellationReasons: items.map((_, index) =>
            index === items.length - 1 ? { Code: reason } : { Code: 'None' },
          ),
        })
      }
      return {}
    })
  }

  it.each(['ConditionalCheckFailed', 'TransactionConflict'] as const)(
    'retries after %s, then reports the tree as changed',
    async (reason) => {
      const { client, send } = losingClient(reason)
      const { records } = repository(client)
      const { record } = person()

      const error = await records
        .write(TREE, [{ action: 'create', type: 'person', record }])
        .catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(ConflictError)
      expect((error as ConflictError).treeChanged).toBe(true)
      const transactions = send.mock.calls.filter(([c]) => c instanceof TransactWriteCommand)
      // Five tries: enough for five editors saving at the same moment.
      expect(transactions).toHaveLength(5)
    },
  )

  it("doesn't retry when the caller gave the tree version", async () => {
    const { client, send } = losingClient('ConditionalCheckFailed')
    const { records } = repository(client)

    await expect(
      records.write(TREE, [{ action: 'create', type: 'person', record: person().record }], {
        treeVersion: 3,
      }),
    ).rejects.toBeInstanceOf(ConflictError)
    expect(send.mock.calls.filter(([c]) => c instanceof TransactWriteCommand)).toHaveLength(1)
  })
})

describe('deleteAll', () => {
  const keysFor = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      PK: `TREE#${TREE}`,
      SK: `${prefix}${String(index)}`,
    }))
  const found: Record<string, number> = {
    'PERSON#': 30,
    'FAMILY#': 10,
    'SOURCE#': 2,
    'RAW#': 1,
    'IMPORT#': 1,
  }

  function treeClient() {
    return fakeClient((command) => {
      if (command instanceof QueryCommand) {
        const prefix = String(command.input.ExpressionAttributeValues?.[':prefix'])
        return { Items: keysFor(prefix, found[prefix] ?? 0) }
      }
      return {}
    })
  }

  it('deletes records, records kept raw and import jobs by key, and counts each kind', async () => {
    const { client, send } = treeClient()
    const counts = await repository(client).records.deleteAll(TREE, {
      stopAt: new Date(Date.now() + 60_000),
    })

    expect(counts).toEqual({ people: 30, families: 10, sources: 2, rawRecords: 1, imports: 1 })
    expect(batchSizes(send).reduce((sum, size) => sum + size, 0)).toBe(44)
    const prefixes = send.mock.calls
      .map(([command]) => command)
      .filter((command) => command instanceof QueryCommand)
      .map((command) => String(command.input.ExpressionAttributeValues?.[':prefix']))
    // Members are read only to unlink their own person; never META, members or clear jobs
    // are deleted. "Not the same person" marks (DISTINCT#) go too, uncounted (#201).
    expect(prefixes.sort()).toEqual([
      'DISTINCT#',
      'FAMILY#',
      'FILE#',
      'IMPORT#',
      'MEDIA#',
      'MEMBER#',
      'PERSON#',
      'RAW#',
      'SOURCE#',
    ])
  })

  it('deletes what says which files there are last, so no record is left without its file (#236)', async () => {
    const { client, send } = fakeClient((command) => {
      if (!(command instanceof QueryCommand)) return {}
      const prefix = String(command.input.ExpressionAttributeValues?.[':prefix'])
      return { Items: keysFor(prefix, { 'MEDIA#': 60, 'FILE#': 30 }[prefix] ?? 0) }
    })
    await repository(client).records.deleteAll(TREE, { stopAt: new Date(Date.now() + 60_000) })
    const deleted = send.mock.calls
      .map(([command]) => command)
      .filter((command) => command instanceof BatchWriteCommand)
      .flatMap((command) => command.input.RequestItems?.[TABLE] ?? [])
      .map(({ DeleteRequest }) => String(DeleteRequest?.Key?.SK).split('#')[0])
    expect(deleted).toHaveLength(90)
    expect(deleted.lastIndexOf('MEDIA')).toBeLessThan(deleted.indexOf('FILE'))
  })

  it('only removes the home person from META, leaving its version and mark to the clear job', async () => {
    const { client, send } = treeClient()
    await repository(client).records.deleteAll(TREE, { stopAt: new Date(Date.now() + 60_000) })
    const writes = send.mock.calls
      .map(([command]) => command)
      .filter(
        (command) => command instanceof UpdateCommand || command instanceof TransactWriteCommand,
      )
    expect(writes.map((command) => command.input)).toEqual([
      {
        TableName: TABLE,
        Key: { PK: `TREE#${TREE}`, SK: 'META' },
        UpdateExpression: 'REMOVE homePersonId',
        ConditionExpression: 'attribute_exists(PK)',
      },
    ])
  })

  it('stops before a batch once the stop time has come, naming no records', async () => {
    const { client, send } = treeClient()
    const stopAt = new Date('2026-12-26T10:04:40.000Z')
    let calls = 0
    // The stop time comes after the first batch.
    const now = () => new Date(stopAt.getTime() + (calls++ < 1 ? -1000 : 0))
    const records = createDynamoRecordRepository({ client, tableName: TABLE, wait: vi.fn(), now })

    await expect(records.deleteAll(TREE, { stopAt })).rejects.toBeInstanceOf(DeadlineReachedError)
    expect(batchSizes(send)).toEqual([25])
  })
})
