import { randomUUID } from 'node:crypto'
import { GetCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, describe, expect, it } from 'vitest'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createTestTable } from '../testing/dynamodb.ts'
import { createDynamoTreeRepository } from './dynamodb.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const trees = createDynamoTreeRepository(table)
const memberships = createDynamoMembershipRepository(table)

describe('DynamoDB trees, against DynamoDB Local', () => {
  it('creates a tree together with its owner, at tree version 0', async () => {
    const treeId = randomUUID()
    const ownerId = randomUUID()
    await trees.createTreeWithOwner(
      { treeId, name: 'New tree' },
      { treeId, userId: ownerId, role: 'owner' },
    )

    expect(await trees.getTree(treeId)).toEqual({ treeId, name: 'New tree' })
    expect(await memberships.getMembership(treeId, ownerId)).toEqual({
      treeId,
      userId: ownerId,
      role: 'owner',
    })
    const meta = await table.client.send(
      new GetCommand({ TableName: table.tableName, Key: { PK: `TREE#${treeId}`, SK: 'META' } }),
    )
    expect(meta.Item?.version).toBe(0)
  })

  it('creates nothing when the tree already exists', async () => {
    const treeId = randomUUID()
    const firstOwner = randomUUID()
    const secondOwner = randomUUID()
    await trees.createTreeWithOwner(
      { treeId, name: 'Original' },
      { treeId, userId: firstOwner, role: 'owner' },
    )

    await expect(
      trees.createTreeWithOwner(
        { treeId, name: 'Replacement' },
        { treeId, userId: secondOwner, role: 'owner' },
      ),
    ).rejects.toThrow()
    expect(await trees.getTree(treeId)).toEqual({ treeId, name: 'Original' })
    expect(await memberships.getMembership(treeId, secondOwner)).toBeUndefined()
  })

  it("finds no tree that doesn't exist", async () => {
    expect(await trees.getTree(randomUUID())).toBeUndefined()
  })

  it('lists the ID of every tree, and nothing else', async () => {
    const treeId = randomUUID()
    const ownerId = randomUUID()
    await trees.createTreeWithOwner(
      { treeId, name: 'Listed' },
      { treeId, userId: ownerId, role: 'owner' },
    )

    const ids = await trees.listTreeIds()
    expect(ids).toContain(treeId)
    expect(ids).not.toContain(ownerId)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
