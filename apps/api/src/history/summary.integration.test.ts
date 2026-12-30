import { randomUUID } from 'node:crypto'
import { historyPageSchema, type HistoryEntry } from '@dendrogeny/domain'
import { QueryCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, describe, expect, it } from 'vitest'
import { createMemoryAccountDirectory } from '../accounts/memory.ts'
import { createLocalApp } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import type { Caller, SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'

// The summary entries for actions other than edits (ADR 0014, #209), made through the API.
// Imports and clears are in their own run tests. Made-up people and addresses only.

const table = await createTestTable()
afterAll(() => table.drop())

const records = createDynamoRecordRepository(table)

/** A world of its own, and an app whose account directory knows its people's emails. */
async function newWorld(): Promise<TestWorld & { app: ReturnType<typeof createLocalApp> }> {
  const world = await seedWorld(table)
  const accounts = createMemoryAccountDirectory(
    Object.fromEntries(
      Object.entries(world.emails).map(([caller, email]) => [
        world.users[caller as SignedInCaller],
        email,
      ]),
    ),
  )
  accounts.admins.add(world.users.admin)
  return { ...world, app: createLocalApp(table, { accounts }) }
}

type World = Awaited<ReturnType<typeof newWorld>>

function send(world: World, caller: Caller, method: string, path: string, body?: unknown) {
  return callAs(world.app, world, caller, path, {
    method,
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
}

async function historyOf(world: World, caller: Caller = 'viewer'): Promise<HistoryEntry[]> {
  const response = await callAs(world.app, world, caller, `/api/trees/${world.tree.treeId}/history`)
  expect(response.status).toBe(200)
  return historyPageSchema.parse(await response.json()).entries
}

/** The text of every item in the tree's history partition, as stored. */
async function storedHistory(treeId: string): Promise<string> {
  const { Items = [] } = await table.client.send(
    new QueryCommand({
      TableName: table.tableName,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': `HIST#${treeId}` },
      ConsistentRead: true,
    }),
  )
  return JSON.stringify(Items)
}

function person() {
  return { id: randomUUID(), sex: 'female' as const, names: [{ given: 'Ada' }] }
}

describe('the home person', () => {
  it('records setting and clearing it, by whom', async () => {
    const world = await newWorld()
    const ada = person()
    await records.putMany(world.tree.treeId, [{ type: 'person', record: ada }])
    const path = `/api/trees/${world.tree.treeId}/home-person`
    expect((await send(world, 'owner', 'PUT', path, { personId: ada.id })).status).toBe(200)
    expect((await send(world, 'owner', 'PUT', path, { personId: null })).status).toBe(200)

    const entries = await historyOf(world)
    expect(entries).toHaveLength(2)
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'home_person', personId: ada.id, by: { kind: 'member' } }),
        expect.objectContaining({ kind: 'home_person', by: { kind: 'member' } }),
      ]),
    )
    expect(entries.filter((entry) => 'personId' in entry)).toHaveLength(1)
  })

  it('records nothing for a refused change, or for "This is me"', async () => {
    const world = await newWorld()
    const ada = person()
    await records.putMany(world.tree.treeId, [{ type: 'person', record: ada }])
    const tree = `/api/trees/${world.tree.treeId}`
    const missing = await send(world, 'owner', 'PUT', `${tree}/home-person`, {
      personId: randomUUID(),
    })
    expect(missing.status).toBe(400)
    const mine = await send(world, 'viewer', 'PUT', `${tree}/my-person`, { personId: ada.id })
    expect(mine.status).toBe(200)
    expect(await historyOf(world)).toEqual([])
  })
})

describe('renaming the tree', () => {
  it('records the rename and who made it, but never the name', async () => {
    const world = await newWorld()
    const response = await send(world, 'owner', 'PUT', `/api/trees/${world.tree.treeId}/name`, {
      name: 'The Fernsby branch',
    })
    expect(response.status).toBe(200)

    expect(await historyOf(world, 'owner')).toEqual([
      expect.objectContaining({
        kind: 'rename',
        by: { kind: 'member', email: world.emails.owner, you: true },
      }),
    ])
    expect(await storedHistory(world.tree.treeId)).not.toContain('Fernsby')
  })

  it('records nothing for a refused rename', async () => {
    const world = await newWorld()
    const path = `/api/trees/${world.tree.treeId}/name`
    expect((await send(world, 'owner', 'PUT', path, { name: '' })).status).toBe(400)
    expect((await send(world, 'editor', 'PUT', path, { name: 'Ours' })).status).toBe(403)
    expect(await historyOf(world)).toEqual([])
  })
})

describe("the tree's members", () => {
  it('records an invitation with the role, showing the member as the caller may see them', async () => {
    const world = await newWorld()
    const email = `juniper-${randomUUID().slice(0, 8)}@example.com`
    const response = await send(
      world,
      'owner',
      'POST',
      `/api/trees/${world.tree.treeId}/invitations`,
      { email, role: 'viewer' },
    )
    expect(response.status).toBe(201)

    expect(await historyOf(world, 'owner')).toEqual([
      expect.objectContaining({
        kind: 'member_invited',
        role: 'viewer',
        member: { kind: 'member', email },
      }),
    ])
    expect(await historyOf(world, 'viewer')).toEqual([
      expect.objectContaining({ kind: 'member_invited', member: { kind: 'member' } }),
    ])
    expect(await storedHistory(world.tree.treeId)).not.toContain(email)
  })

  it('records nothing for a refused invitation', async () => {
    const world = await newWorld()
    const response = await send(
      world,
      'owner',
      'POST',
      `/api/trees/${world.tree.treeId}/invitations`,
      { email: world.emails.editor, role: 'viewer' },
    )
    expect(response.status).toBe(409)
    expect(await historyOf(world)).toEqual([])
  })

  it('records a role change, and nothing for one that would leave no owner', async () => {
    const world = await newWorld()
    const members = `/api/trees/${world.tree.treeId}/members`
    const changed = await send(world, 'owner', 'PUT', `${members}/${world.users.editor}/role`, {
      role: 'viewer',
    })
    expect(changed.status).toBe(200)
    const refused = await send(world, 'owner', 'PUT', `${members}/${world.users.owner}/role`, {
      role: 'viewer',
    })
    expect(refused.status).toBe(409)

    expect(await historyOf(world, 'owner')).toEqual([
      expect.objectContaining({
        kind: 'member_role',
        role: 'viewer',
        member: { kind: 'member', email: world.emails.editor },
        by: { kind: 'member', email: world.emails.owner, you: true },
      }),
    ])
  })

  it('records a removal, showing them as a former member', async () => {
    const world = await newWorld()
    const path = `/api/trees/${world.tree.treeId}/members/${world.users.viewer}`
    expect((await send(world, 'owner', 'DELETE', path)).status).toBe(204)

    expect(await historyOf(world, 'editor')).toEqual([
      expect.objectContaining({ kind: 'member_removed', member: { kind: 'former' } }),
    ])
  })

  it('records a member leaving, by themselves', async () => {
    const world = await newWorld()
    const path = `/api/trees/${world.tree.treeId}/membership`
    expect((await send(world, 'editor', 'DELETE', path)).status).toBe(204)

    expect(await historyOf(world)).toEqual([
      expect.objectContaining({ kind: 'member_left', by: { kind: 'former' } }),
    ])
  })

  it("marks the site admin's member changes as the site admin's", async () => {
    const world = await newWorld()
    const admin = `/api/admin/trees/${world.tree.treeId}`
    const email = `juniper-${randomUUID().slice(0, 8)}@example.com`
    expect(
      (await send(world, 'admin', 'POST', `${admin}/invitations`, { email, role: 'viewer' }))
        .status,
    ).toBe(201)
    expect(
      (
        await send(world, 'admin', 'PUT', `${admin}/members/${world.users.editor}/role`, {
          role: 'owner',
        })
      ).status,
    ).toBe(200)
    expect(
      (await send(world, 'admin', 'DELETE', `${admin}/members/${world.users.viewer}`)).status,
    ).toBe(204)

    const entries = await historyOf(world, 'owner')
    expect(entries.map((entry) => entry.kind).sort()).toEqual([
      'member_invited',
      'member_removed',
      'member_role',
    ])
    for (const entry of entries) expect(entry.by).toEqual({ kind: 'admin' })
  })
})

describe('downloads', () => {
  it('records a download by any member', async () => {
    const world = await newWorld()
    const response = await send(world, 'viewer', 'POST', `/api/trees/${world.tree.treeId}/exports`)
    expect(response.status).toBe(200)

    expect(await historyOf(world, 'viewer')).toEqual([
      expect.objectContaining({ kind: 'download', by: { kind: 'member', you: true } }),
    ])
  })
})

describe('what summary entries hold', () => {
  it('gives no copies for one', async () => {
    const world = await newWorld()
    await send(world, 'viewer', 'POST', `/api/trees/${world.tree.treeId}/exports`)
    const [entry] = await historyOf(world)
    const response = await callAs(
      world.app,
      world,
      'viewer',
      `/api/trees/${world.tree.treeId}/history/${entry?.entryId ?? ''}`,
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ kind: 'download', copies: [] })
  })
})
