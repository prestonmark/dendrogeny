import { BatchGetCommand, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb'
import { describe, expect, it, vi } from 'vitest'
import { createDynamoMembershipRepository, type DocumentClient } from './dynamodb.ts'

const TABLE = 'test-table'

type Command = GetCommand | QueryCommand | BatchGetCommand | PutCommand
type Responder = (command: Command) => unknown

/** A fake document client that records commands and answers them with `respond`. */
function fakeClient(respond: Responder) {
  const send = vi.fn((command: Command) => Promise.resolve(respond(command)))
  // The real client's send is overloaded per command; the fake answers them all.
  const client = { send } as unknown as DocumentClient
  return { client, send }
}

const NOW = new Date('2026-12-25T12:00:00.000Z')

function repository(client: DocumentClient, wait = vi.fn(() => Promise.resolve())) {
  return createDynamoMembershipRepository({ client, tableName: TABLE, wait, now: () => NOW })
}

function memberItem(treeId: string, userId: string, role: string) {
  return {
    PK: `TREE#${treeId}`,
    SK: `MEMBER#${userId}`,
    GSI1PK: `USER#${userId}`,
    GSI1SK: `TREE#${treeId}`,
    treeId,
    userId,
    role,
  }
}

function metaItem(treeId: string, name: string) {
  return { treeId, name }
}

/** Answers BatchGet with the META items it asks for, from `trees`. */
function answerBatchGet(command: BatchGetCommand, trees: Map<string, string>) {
  const keys = command.input.RequestItems?.[TABLE]?.Keys ?? []
  const items = keys.flatMap((key) => {
    const treeId = String(key.PK).replace('TREE#', '')
    const name = trees.get(treeId)
    return name === undefined ? [] : [metaItem(treeId, name)]
  })
  return { Responses: { [TABLE]: items } }
}

describe('getMembership', () => {
  it("reads the member item from the tree's partition", async () => {
    const { client, send } = fakeClient(() => ({ Item: memberItem('tree-a', 'user-1', 'editor') }))
    const membership = await repository(client).getMembership('tree-a', 'user-1')

    expect(membership).toEqual({ treeId: 'tree-a', userId: 'user-1', role: 'editor' })
    const command = send.mock.calls[0]?.[0]
    expect(command).toBeInstanceOf(GetCommand)
    expect(command?.input).toEqual({
      TableName: TABLE,
      Key: { PK: 'TREE#tree-a', SK: 'MEMBER#user-1' },
    })
  })

  it('returns undefined when the user is not a member', async () => {
    const { client } = fakeClient(() => ({}))
    expect(await repository(client).getMembership('tree-a', 'user-1')).toBeUndefined()
  })

  it('rejects a stored item with an unknown role', async () => {
    const { client } = fakeClient(() => ({ Item: memberItem('tree-a', 'user-1', 'admin') }))
    await expect(repository(client).getMembership('tree-a', 'user-1')).rejects.toThrow()
  })
})

describe('listTreesForUser', () => {
  it("queries the user's memberships, then reads each tree's name", async () => {
    const trees = new Map([
      ['tree-a', 'Tree A'],
      ['tree-b', 'Tree B'],
    ])
    const { client, send } = fakeClient((command) => {
      if (command instanceof QueryCommand) {
        return {
          Items: [
            memberItem('tree-a', 'user-1', 'owner'),
            memberItem('tree-b', 'user-1', 'viewer'),
          ],
        }
      }
      if (command instanceof BatchGetCommand) return answerBatchGet(command, trees)
      throw new Error('unexpected command')
    })

    const result = await repository(client).listTreesForUser('user-1')

    expect(result).toEqual(
      expect.arrayContaining([
        { treeId: 'tree-a', name: 'Tree A', role: 'owner' },
        { treeId: 'tree-b', name: 'Tree B', role: 'viewer' },
      ]),
    )
    expect(result).toHaveLength(2)
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: TABLE,
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :user AND begins_with(GSI1SK, :tree)',
      ExpressionAttributeValues: { ':user': 'USER#user-1', ':tree': 'TREE#' },
    })
    expect(send.mock.calls[1]?.[0].input).toEqual({
      RequestItems: {
        [TABLE]: {
          Keys: [
            { PK: 'TREE#tree-a', SK: 'META' },
            { PK: 'TREE#tree-b', SK: 'META' },
          ],
          ProjectionExpression: 'treeId, #name, homePersonId',
          ExpressionAttributeNames: { '#name': 'name' },
        },
      },
    })
  })

  it('makes no tree reads for a user with no memberships', async () => {
    const { client, send } = fakeClient(() => ({ Items: [] }))
    expect(await repository(client).listTreesForUser('user-1')).toEqual([])
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('follows query pages', async () => {
    const trees = new Map([
      ['tree-a', 'Tree A'],
      ['tree-b', 'Tree B'],
    ])
    const { client, send } = fakeClient((command) => {
      if (command instanceof QueryCommand) {
        return command.input.ExclusiveStartKey === undefined
          ? { Items: [memberItem('tree-a', 'user-1', 'owner')], LastEvaluatedKey: { page: 2 } }
          : { Items: [memberItem('tree-b', 'user-1', 'viewer')] }
      }
      if (command instanceof BatchGetCommand) return answerBatchGet(command, trees)
      throw new Error('unexpected command')
    })

    const result = await repository(client).listTreesForUser('user-1')

    expect(result.map((tree) => tree.treeId).sort()).toEqual(['tree-a', 'tree-b'])
    expect(send.mock.calls[1]?.[0].input).toMatchObject({ ExclusiveStartKey: { page: 2 } })
  })

  it('leaves out a membership whose tree no longer exists', async () => {
    const { client } = fakeClient((command) => {
      if (command instanceof QueryCommand) {
        return {
          Items: [memberItem('tree-a', 'user-1', 'owner'), memberItem('gone', 'user-1', 'viewer')],
        }
      }
      if (command instanceof BatchGetCommand) {
        return answerBatchGet(command, new Map([['tree-a', 'Tree A']]))
      }
      throw new Error('unexpected command')
    })

    expect(await repository(client).listTreesForUser('user-1')).toEqual([
      { treeId: 'tree-a', name: 'Tree A', role: 'owner' },
    ])
  })

  it('reads more than 100 trees in batches of at most 100', async () => {
    const ids = Array.from({ length: 250 }, (_, index) => `tree-${String(index)}`)
    const trees = new Map(ids.map((id) => [id, `Name ${id}`]))
    const { client, send } = fakeClient((command) => {
      if (command instanceof QueryCommand) {
        return { Items: ids.map((id) => memberItem(id, 'user-1', 'viewer')) }
      }
      if (command instanceof BatchGetCommand) return answerBatchGet(command, trees)
      throw new Error('unexpected command')
    })

    const result = await repository(client).listTreesForUser('user-1')

    expect(result).toHaveLength(250)
    const batchSizes = send.mock.calls
      .map(([command]) => command)
      .filter((command) => command instanceof BatchGetCommand)
      .map((command) => command.input.RequestItems?.[TABLE]?.Keys?.length)
    expect(batchSizes).toEqual([100, 100, 50])
  })

  it('retries keys DynamoDB did not process, waiting between tries', async () => {
    const trees = new Map([
      ['tree-a', 'Tree A'],
      ['tree-b', 'Tree B'],
    ])
    let batchCalls = 0
    const { client, send } = fakeClient((command) => {
      if (command instanceof QueryCommand) {
        return {
          Items: [
            memberItem('tree-a', 'user-1', 'owner'),
            memberItem('tree-b', 'user-1', 'viewer'),
          ],
        }
      }
      if (command instanceof BatchGetCommand) {
        batchCalls += 1
        if (batchCalls === 1) {
          return {
            Responses: { [TABLE]: [metaItem('tree-a', 'Tree A')] },
            UnprocessedKeys: {
              [TABLE]: {
                ...command.input.RequestItems?.[TABLE],
                Keys: [{ PK: 'TREE#tree-b', SK: 'META' }],
              },
            },
          }
        }
        return answerBatchGet(command, trees)
      }
      throw new Error('unexpected command')
    })
    const wait = vi.fn(() => Promise.resolve())

    const result = await repository(client, wait).listTreesForUser('user-1')

    expect(result.map((tree) => tree.treeId).sort()).toEqual(['tree-a', 'tree-b'])
    expect(wait).toHaveBeenCalledTimes(1)
    const retry = send.mock.calls[2]?.[0]
    expect(retry).toBeInstanceOf(BatchGetCommand)
    expect((retry as BatchGetCommand).input.RequestItems?.[TABLE]?.Keys).toEqual([
      { PK: 'TREE#tree-b', SK: 'META' },
    ])
  })

  it('gives up when keys stay unprocessed', async () => {
    const { client } = fakeClient((command) => {
      if (command instanceof QueryCommand) {
        return { Items: [memberItem('tree-a', 'user-1', 'owner')] }
      }
      if (command instanceof BatchGetCommand) {
        return { Responses: { [TABLE]: [] }, UnprocessedKeys: command.input.RequestItems }
      }
      throw new Error('unexpected command')
    })

    await expect(repository(client).listTreesForUser('user-1')).rejects.toThrow(/unprocessed/i)
  })

  it('rejects a stored membership with an unknown role', async () => {
    const { client } = fakeClient((command) => {
      if (command instanceof QueryCommand) {
        return { Items: [memberItem('tree-a', 'user-1', 'superuser')] }
      }
      return { Responses: { [TABLE]: [metaItem('tree-a', 'Tree A')] } }
    })

    await expect(repository(client).listTreesForUser('user-1')).rejects.toThrow()
  })
})

describe('addMembership', () => {
  it('writes the member item with its GSI1 keys, only if it does not exist', async () => {
    const { client, send } = fakeClient(() => ({}))
    await repository(client).addMembership({ treeId: 'tree-a', userId: 'user-1', role: 'viewer' })

    const command = send.mock.calls[0]?.[0]
    expect(command).toBeInstanceOf(PutCommand)
    expect(command?.input).toEqual({
      TableName: TABLE,
      Item: { ...memberItem('tree-a', 'user-1', 'viewer'), createdAt: NOW.toISOString() },
      ConditionExpression: 'attribute_not_exists(PK)',
    })
  })
})
