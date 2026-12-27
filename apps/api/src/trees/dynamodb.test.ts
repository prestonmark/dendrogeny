import { GetCommand, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb'
import { describe, expect, it, vi } from 'vitest'
import { createDynamoTreeRepository, type TreeDocumentClient } from './dynamodb.ts'

const TABLE = 'test-table'
const NOW = new Date('2026-12-25T12:00:00.000Z')

type Command = GetCommand | ScanCommand | TransactWriteCommand

function fakeClient(respond: (command: Command) => unknown) {
  const send = vi.fn((command: Command) => Promise.resolve(respond(command)))
  return { client: { send } as unknown as TreeDocumentClient, send }
}

function repository(client: TreeDocumentClient) {
  return createDynamoTreeRepository({ client, tableName: TABLE, now: () => NOW })
}

describe('listTreeIds', () => {
  it('scans for tree META items, page by page', async () => {
    const { client, send } = fakeClient((command) => {
      if (!(command instanceof ScanCommand)) throw new Error('unexpected')
      return command.input.ExclusiveStartKey === undefined
        ? { Items: [{ treeId: 'tree-1' }], LastEvaluatedKey: { page: 2 } }
        : { Items: [{ treeId: 'tree-2' }] }
    })
    expect(await repository(client).listTreeIds()).toEqual(['tree-1', 'tree-2'])
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: TABLE,
      FilterExpression: 'SK = :meta',
      ExpressionAttributeValues: { ':meta': 'META' },
      ProjectionExpression: 'treeId',
    })
    expect(send.mock.calls[1]?.[0].input).toMatchObject({ ExclusiveStartKey: { page: 2 } })
  })
})

describe('getTree', () => {
  it("reads the tree's META item", async () => {
    const { client, send } = fakeClient(() => ({
      Item: { PK: 'TREE#tree-1', SK: 'META', treeId: 'tree-1', name: 'Test Tree' },
    }))
    expect(await repository(client).getTree('tree-1')).toEqual({
      treeId: 'tree-1',
      name: 'Test Tree',
    })
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: TABLE,
      Key: { PK: 'TREE#tree-1', SK: 'META' },
    })
  })

  it('returns undefined for a tree that does not exist', async () => {
    const { client } = fakeClient(() => ({}))
    expect(await repository(client).getTree('missing')).toBeUndefined()
  })
})

describe('createTreeWithOwner', () => {
  it('writes the tree and its owner together, only if neither exists', async () => {
    const { client, send } = fakeClient(() => ({}))
    await repository(client).createTreeWithOwner(
      { treeId: 'tree-1', name: 'Test Tree' },
      { treeId: 'tree-1', userId: 'user-1', role: 'owner' },
    )
    const command = send.mock.calls[0]?.[0]
    expect(command).toBeInstanceOf(TransactWriteCommand)
    expect(command?.input).toEqual({
      TransactItems: [
        {
          Put: {
            TableName: TABLE,
            Item: {
              PK: 'TREE#tree-1',
              SK: 'META',
              GSI1PK: 'TREES',
              GSI1SK: 'TREE#tree-1',
              treeId: 'tree-1',
              name: 'Test Tree',
              version: 0,
              createdAt: NOW.toISOString(),
            },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
        {
          Put: {
            TableName: TABLE,
            Item: {
              PK: 'TREE#tree-1',
              SK: 'MEMBER#user-1',
              GSI1PK: 'USER#user-1',
              GSI1SK: 'TREE#tree-1',
              treeId: 'tree-1',
              userId: 'user-1',
              role: 'owner',
              createdAt: NOW.toISOString(),
            },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
      ],
    })
  })

  it.each([
    ['of a different tree', { treeId: 'tree-2', userId: 'user-1', role: 'owner' as const }],
    ['who is not an owner', { treeId: 'tree-1', userId: 'user-1', role: 'editor' as const }],
  ])('refuses a first member %s', async (_case, member) => {
    const { client, send } = fakeClient(() => ({}))
    await expect(
      repository(client).createTreeWithOwner({ treeId: 'tree-1', name: 'Test Tree' }, member),
    ).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
  })
})
