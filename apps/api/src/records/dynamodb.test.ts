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
import { createDynamoRecordRepository, type RecordDocumentClient } from './dynamodb.ts'
import { ConflictError } from './repository.ts'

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

  it('gives up when items stay unprocessed, naming only a count', async () => {
    const { client } = fakeClient((command) =>
      command instanceof BatchWriteCommand
        ? { UnprocessedItems: { [TABLE]: command.input.RequestItems?.[TABLE] ?? [] } }
        : {},
    )
    const { records, wait } = repository(client)

    await expect(records.putMany(TREE, [person()])).rejects.toThrow(/1 item/)
    expect(wait).toHaveBeenCalledTimes(4)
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

describe('clearTree, when deleting fails partway', () => {
  it('still increases the tree version, then reports the failure', async () => {
    const keys = Array.from({ length: 60 }, (_, index) => ({
      PK: `TREE#${TREE}`,
      SK: `PERSON#${String(index)}`,
    }))
    let batches = 0
    const { client, send } = fakeClient((command) => {
      if (command instanceof GetCommand) return { Item: { version: 3 } }
      if (command instanceof QueryCommand) {
        return {
          Items: command.input.ExpressionAttributeValues?.[':prefix'] === 'PERSON#' ? keys : [],
        }
      }
      if (command instanceof BatchWriteCommand) {
        batches += 1
        return batches === 2 ? new Error('Throttled') : {}
      }
      if (command instanceof UpdateCommand) return { Attributes: { version: 4 } }
      return {}
    })

    await expect(repository(client).records.clearTree(TREE)).rejects.toThrow('Throttled')
    const updates = send.mock.calls
      .map(([command]) => command)
      .filter((command) => command instanceof UpdateCommand)
    expect(updates).toHaveLength(1)
    expect(updates[0]?.input.UpdateExpression).toContain('#version = #version + :one')
  })
})
