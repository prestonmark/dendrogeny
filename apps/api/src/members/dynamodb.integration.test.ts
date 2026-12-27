import { randomUUID } from 'node:crypto'
import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, describe, expect, it } from 'vitest'
import { createTestTable } from '../testing/dynamodb.ts'
import { createDynamoTreeRepository } from '../trees/dynamodb.ts'
import { createDynamoMembershipRepository } from './dynamodb.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const memberships = createDynamoMembershipRepository(table)
const trees = createDynamoTreeRepository(table)

/** A new tree with its owner, under fresh IDs so tests in this file don't meet. */
async function newTree(name = 'Tree') {
  const treeId = randomUUID()
  const ownerId = randomUUID()
  await trees.createTreeWithOwner({ treeId, name }, { treeId, userId: ownerId, role: 'owner' })
  return { treeId, ownerId }
}

describe('DynamoDB memberships, against DynamoDB Local', () => {
  it("finds a member's role, and nothing for anyone else or another tree", async () => {
    const tree = await newTree()
    const other = await newTree()
    const viewerId = randomUUID()
    await memberships.addMembership({ treeId: tree.treeId, userId: viewerId, role: 'viewer' })

    expect(await memberships.getMembership(tree.treeId, viewerId)).toEqual({
      treeId: tree.treeId,
      userId: viewerId,
      role: 'viewer',
    })
    expect(await memberships.getMembership(tree.treeId, randomUUID())).toBeUndefined()
    expect(await memberships.getMembership(other.treeId, viewerId)).toBeUndefined()
    expect(await memberships.getMembership(tree.treeId, other.ownerId)).toBeUndefined()
  })

  it('refuses to add someone to a tree twice, and keeps their first role', async () => {
    const tree = await newTree()
    const userId = randomUUID()
    await memberships.addMembership({ treeId: tree.treeId, userId, role: 'viewer' })

    await expect(
      memberships.addMembership({ treeId: tree.treeId, userId, role: 'owner' }),
    ).rejects.toThrow()
    expect((await memberships.getMembership(tree.treeId, userId))?.role).toBe('viewer')
  })

  it("lists a user's trees with names and roles, through the index", async () => {
    const userId = randomUUID()
    const first = await newTree('First tree')
    const second = await newTree('Second tree')
    await memberships.addMembership({ treeId: first.treeId, userId, role: 'editor' })
    await memberships.addMembership({ treeId: second.treeId, userId, role: 'viewer' })

    const listed = await memberships.listTreesForUser(userId)
    expect(listed).toHaveLength(2)
    expect(listed).toEqual(
      expect.arrayContaining([
        { treeId: first.treeId, name: 'First tree', role: 'editor' },
        { treeId: second.treeId, name: 'Second tree', role: 'viewer' },
      ]),
    )
    expect(await memberships.listTreesForUser(randomUUID())).toEqual([])
  })

  it('reads more tree names than one batch request holds', async () => {
    const userId = randomUUID()
    const created = await Promise.all(
      Array.from({ length: 120 }, (_, index) => newTree(`Tree ${String(index)}`)),
    )
    for (const tree of created) {
      await memberships.addMembership({ treeId: tree.treeId, userId, role: 'viewer' })
    }

    const listed = await memberships.listTreesForUser(userId)
    expect(listed).toHaveLength(120)
    expect(new Set(listed.map((tree) => tree.name)).size).toBe(120)
  })

  it('leaves out a membership whose tree has gone', async () => {
    const userId = randomUUID()
    const kept = await newTree('Kept')
    await memberships.addMembership({ treeId: kept.treeId, userId, role: 'viewer' })
    // A member item with no META item beside it, as if the tree had been deleted.
    const goneTreeId = randomUUID()
    await table.client.send(
      new PutCommand({
        TableName: table.tableName,
        Item: {
          PK: `TREE#${goneTreeId}`,
          SK: `MEMBER#${userId}`,
          GSI1PK: `USER#${userId}`,
          GSI1SK: `TREE#${goneTreeId}`,
          treeId: goneTreeId,
          userId,
          role: 'editor',
        },
      }),
    )

    expect(await memberships.listTreesForUser(userId)).toEqual([
      { treeId: kept.treeId, name: 'Kept', role: 'viewer' },
    ])
  })

  it('keeps the email, who invited them and when, and lists the members of a tree', async () => {
    const tree = await newTree()
    const viewerId = randomUUID()
    await memberships.addMembership({
      treeId: tree.treeId,
      userId: viewerId,
      role: 'viewer',
      email: 'viewer@example.com',
      invitedBy: tree.ownerId,
    })

    const members = await memberships.listMembers(tree.treeId)
    expect(members).toHaveLength(2)
    const viewer = members.find((member) => member.userId === viewerId)
    expect(viewer).toEqual({
      userId: viewerId,
      email: 'viewer@example.com',
      role: 'viewer',
      status: 'invited',
      invitedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as unknown,
    })
    // Who invited them is kept for the record, not shown.
    expect(Object.keys(viewer ?? {})).not.toContain('invitedBy')
  })

  it("records a member's first sign-in in each of their trees, once", async () => {
    const userId = randomUUID()
    const first = await newTree()
    const second = await newTree()
    await memberships.addMembership({ treeId: first.treeId, userId, role: 'viewer' })
    await memberships.addMembership({ treeId: second.treeId, userId, role: 'editor' })

    await memberships.recordFirstSignIn(userId)
    const joinedAt = async (treeId: string) =>
      (await memberships.listMembers(treeId)).find((member) => member.userId === userId)
    const before = await joinedAt(first.treeId)
    expect(before?.status).toBe('joined')
    expect((await joinedAt(second.treeId))?.status).toBe('joined')

    await memberships.recordFirstSignIn(userId)
    expect((await joinedAt(first.treeId))?.joinedAt).toBe(before?.joinedAt)
  })

  it('lists each new tree in the index of all trees, by its META item', async () => {
    const tree = await newTree('Indexed')
    const page = await table.client.send(
      new QueryCommand({
        TableName: table.tableName,
        IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :trees AND GSI1SK = :tree',
        ExpressionAttributeValues: { ':trees': 'TREES', ':tree': `TREE#${tree.treeId}` },
      }),
    )
    expect(page.Items).toEqual([expect.objectContaining({ SK: 'META', name: 'Indexed' })])
  })
})
