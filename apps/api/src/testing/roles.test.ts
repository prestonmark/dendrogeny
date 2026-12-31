import {
  GetCommand,
  TransactWriteCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb'
import { describe, expect, it, vi } from 'vitest'
import { actionsOf, allowedActions, asRole, TABLE_ROLES } from './roles.ts'

// What each function's role allows on the main table, as the integration tests apply it (#230).

const TableName = 'test'
const Key = { PK: 'TREE#1', SK: 'META' }
const get = new GetCommand({ TableName, Key })
const deletion = new TransactWriteCommand({ TransactItems: [{ Delete: { TableName, Key } }] })

describe('the actions a command needs', () => {
  it('needs those of each kind of item in a transaction, once', () => {
    const command = new TransactWriteCommand({
      TransactItems: [
        { Update: { TableName, Key, UpdateExpression: 'REMOVE a' } },
        { Put: { TableName, Item: Key } },
        { Put: { TableName, Item: Key } },
        { ConditionCheck: { TableName, Key, ConditionExpression: 'attribute_exists(PK)' } },
        { Delete: { TableName, Key } },
      ],
    })
    expect(actionsOf(command)).toEqual([
      'dynamodb:UpdateItem',
      'dynamodb:PutItem',
      'dynamodb:ConditionCheckItem',
      'dynamodb:DeleteItem',
    ])
    expect(actionsOf(get)).toEqual(['dynamodb:GetItem'])
  })

  it("refuses to guess for a command it doesn't know", () => {
    expect(() => actionsOf(new Date())).toThrow('Unknown DynamoDB command: Date')
  })
})

describe("a function's role", () => {
  it.each(TABLE_ROLES)('is read from Terraform for the %s function', (role) => {
    const allowed = allowedActions(role)
    expect(allowed).toContain('dynamodb:GetItem')
    // Every function writes history entries or copies.
    expect(allowed).toContain('dynamodb:PutItem')
    // No table management or scans.
    expect(allowed).not.toContain('dynamodb:Scan')
    expect([...allowed].filter((action) => action.endsWith('Table'))).toEqual([])
  })

  it('refuses what the role leaves out, as AWS does, and passes on the rest', async () => {
    const send = vi.fn(() => Promise.resolve({}))
    const client = { send } as unknown as DynamoDBDocumentClient
    // The history function saves copies, and never deletes.
    const history = asRole({ client, tableName: TableName }, 'history')
    await expect(history.client.send(deletion)).rejects.toMatchObject({
      name: 'AccessDeniedException',
      message: "The history function's role is not authorized to perform: dynamodb:DeleteItem",
    })
    expect(send).not.toHaveBeenCalled()
    await history.client.send(get)
    expect(send).toHaveBeenCalledWith(get)
  })
})
