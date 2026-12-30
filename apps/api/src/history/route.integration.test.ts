import { randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  changesResponseSchema,
  historyEntrySchema,
  historyPageSchema,
  type HistoryEntry,
} from '@dendrogeny/domain'
import { afterAll, describe, expect, it } from 'vitest'
import { createLocalApp } from '../local/app.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoNameRepository } from '../names/dynamodb.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const memberships = createDynamoMembershipRepository(table)
const names = createDynamoNameRepository(table)

// Made-up people and names (CLAUDE.md).

function newPerson() {
  return { id: randomUUID(), sex: 'female' as const, names: [{ given: 'Ada' }] }
}

/** Posts changes as a caller, through the API as the web app does. */
function post(world: TestWorld, caller: Caller, changes: unknown[], treeId = world.tree.treeId) {
  return callAs(app, world, caller, `/api/trees/${treeId}/changes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ changes }),
  })
}

/** Adds a person as a caller, and gives the changes response. */
async function edit(world: TestWorld, caller: Caller = 'editor', treeId = world.tree.treeId) {
  const response = await post(
    world,
    caller,
    [{ action: 'create', type: 'person', record: newPerson() }],
    treeId,
  )
  expect(response.status).toBe(200)
  return changesResponseSchema.parse(await response.json())
}

function getHistory(world: TestWorld, caller: Caller, cursor?: string) {
  const query = cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/history${query}`)
}

async function historyOf(world: TestWorld, caller: Caller = 'viewer', cursor?: string) {
  const response = await getHistory(world, caller, cursor)
  expect(response.status).toBe(200)
  return historyPageSchema.parse(await response.json())
}

async function entryOf(world: TestWorld, caller: Caller, entryId: string): Promise<HistoryEntry> {
  const response = await callAs(
    app,
    world,
    caller,
    `/api/trees/${world.tree.treeId}/history/${entryId}`,
  )
  expect(response.status).toBe(200)
  return historyEntrySchema.parse(await response.json())
}

// Each group of tests gets trees of its own.
const accessWorld = await seedWorld(table)
const { entryId: accessEntry } = await edit(accessWorld)

describe('who may read the history', () => {
  const world = accessWorld
  const entryId = accessEntry

  it.each(accessCases('viewer'))('a %s gets %i for the list', async (caller, status) => {
    expect((await getHistory(world, caller)).status).toBe(status)
  })

  it.each(accessCases('viewer'))('a %s gets %i for one entry', async (caller, status) => {
    const response = await callAs(
      app,
      world,
      caller,
      `/api/trees/${world.tree.treeId}/history/${entryId ?? ''}`,
    )
    expect(response.status).toBe(status)
  })

  it("can't read another tree's entries through their own tree", async () => {
    const theirs = await edit(world, 'otherTreeMember', world.otherTree.treeId)
    const response = await callAs(
      app,
      world,
      'owner',
      `/api/trees/${world.tree.treeId}/history/${theirs.entryId ?? ''}`,
    )
    expect(response.status).toBe(404)
    const listed = (await historyOf(world, 'owner')).entries.map((entry) => entry.entryId)
    expect(listed).not.toContain(theirs.entryId)
  })
})

describe('what an entry holds', () => {
  it('records each edit: who, when, the tree version it made and each record changed', async () => {
    const world = await seedWorld(table)
    const ada = newPerson()
    const before = Date.now()
    const response = await post(world, 'editor', [
      { action: 'create', type: 'person', record: ada },
    ])
    const result = changesResponseSchema.parse(await response.json())

    const { entries } = await historyOf(world)
    expect(entries).toEqual([
      {
        entryId: result.entryId,
        at: expect.any(String) as string,
        kind: 'edit',
        by: { kind: 'member' },
        treeVersion: result.treeVersion,
        records: [{ type: 'person', id: ada.id, action: 'create', version: 1 }],
      },
    ])
    expect(Date.parse(entries[0]?.at ?? '')).toBeGreaterThanOrEqual(before - 1000)
  })

  it("includes the server's cascades, and a deletion's version", async () => {
    const world = await seedWorld(table)
    const ada = newPerson()
    const bea = newPerson()
    // Two partners, so the family outlasts Ada and is updated, not deleted.
    const family = { id: randomUUID(), partners: [ada.id, bea.id], children: [] }
    await post(world, 'editor', [
      { action: 'create', type: 'person', record: ada },
      { action: 'create', type: 'person', record: bea },
      { action: 'create', type: 'family', record: family },
    ])
    const deleted = await post(world, 'editor', [
      { action: 'delete', type: 'person', id: ada.id, version: 1 },
    ])
    const { entryId } = changesResponseSchema.parse(await deleted.json())

    expect((await entryOf(world, 'viewer', entryId ?? '')).records).toEqual(
      expect.arrayContaining([
        { type: 'person', id: ada.id, action: 'delete', version: 1 },
        { type: 'family', id: family.id, action: 'update', version: 2 },
      ]),
    )
  })

  it('records nothing for an edit that is refused', async () => {
    const world = await seedWorld(table)
    const ada = newPerson()
    await post(world, 'editor', [{ action: 'create', type: 'person', record: ada }])
    // A stale version, and a family naming a person who isn't in the tree.
    const stale = await post(world, 'editor', [
      { action: 'update', type: 'person', record: ada, version: 5 },
    ])
    expect(stale.status).toBe(409)
    const missing = await post(world, 'editor', [
      {
        action: 'create',
        type: 'family',
        record: { id: randomUUID(), partners: [randomUUID()], children: [] },
      },
    ])
    expect(missing.status).toBe(409)
    expect((await historyOf(world)).entries).toHaveLength(1)
  })

  it('gives one entry by its ID, as the list does', async () => {
    const world = await seedWorld(table)
    const { entryId } = await edit(world)
    const [listed] = (await historyOf(world)).entries
    expect(await entryOf(world, 'viewer', entryId ?? '')).toEqual(listed)
  })

  it('answers 404 for an entry the tree never had, and 400 for an ID that is not a UUID', async () => {
    const world = await seedWorld(table)
    const path = `/api/trees/${world.tree.treeId}/history`
    const unknown = await callAs(app, world, 'viewer', `${path}/${randomUUID()}`)
    expect(unknown.status).toBe(404)
    const malformed = await callAs(app, world, 'viewer', `${path}/not-an-id`)
    expect(malformed.status).toBe(400)
    expect(apiErrorSchema.parse(await malformed.json())).toEqual({
      error: 'invalid_request',
      issues: [{ path: ['entryId'], code: 'invalid_format' }],
    })
  })

  it('is an empty page for a tree with no history yet', async () => {
    const world = await seedWorld(table)
    expect(await historyOf(world)).toEqual({ entries: [] })
  })
})

const namesWorld = await seedWorld(table)
await names.setName(namesWorld.users.editor, 'Hazel B.')
const byEditor = await edit(namesWorld, 'editor')
const byOwner = await edit(namesWorld, 'owner')
// Someone who made an edit and is no longer a member, though their name is still set.
const former = randomUUID()
await memberships.addMembership({ treeId: namesWorld.tree.treeId, userId: former, role: 'editor' })
await names.setName(former, 'Juniper Q.')
const byFormer = await records.write(
  namesWorld.tree.treeId,
  [{ action: 'create', type: 'person', record: newPerson() }],
  { by: former },
)
await memberships.removeMembership(namesWorld.tree.treeId, former, namesWorld.users.owner)

describe("who's shown", () => {
  const world = namesWorld

  async function byOf(caller: Caller, entryId: string | undefined) {
    const { entries } = await historyOf(world, caller)
    return entries.find((entry) => entry.entryId === entryId)?.by
  }

  it('shows members their display names, never their email addresses', async () => {
    expect(await byOf('viewer', byEditor.entryId)).toEqual({ kind: 'member', name: 'Hazel B.' })
    expect(await byOf('viewer', byOwner.entryId)).toEqual({ kind: 'member' })
  })

  it('shows owners the email address too, as on the Members page', async () => {
    expect(await byOf('owner', byEditor.entryId)).toEqual({
      kind: 'member',
      name: 'Hazel B.',
      email: world.emails.editor,
    })
    expect(await byOf('owner', byOwner.entryId)).toEqual({
      kind: 'member',
      email: world.emails.owner,
      you: true,
    })
  })

  it('marks the caller’s own edits', async () => {
    expect(await byOf('editor', byEditor.entryId)).toEqual({
      kind: 'member',
      name: 'Hazel B.',
      you: true,
    })
  })

  it('shows someone no longer a member as a former member, without their name', async () => {
    expect(await byOf('viewer', byFormer.entryId)).toEqual({ kind: 'former' })
    expect(await byOf('owner', byFormer.entryId)).toEqual({ kind: 'former' })
  })

  it('shows one entry the same way', async () => {
    expect((await entryOf(world, 'owner', byEditor.entryId ?? '')).by).toEqual({
      kind: 'member',
      name: 'Hazel B.',
      email: world.emails.editor,
    })
  })
})

const pagingWorld = await seedWorld(table)
// One write a millisecond, so the order is certain.
const start = Date.parse('2026-12-30T10:00:00.000Z')
let tick = 0
const clocked = createDynamoRecordRepository({ ...table, now: () => new Date(start + tick) })
const written: string[] = []
for (; tick < 51; tick += 1) {
  const { entryId } = await clocked.write(
    pagingWorld.tree.treeId,
    [{ action: 'create', type: 'person', record: newPerson() }],
    { by: pagingWorld.users.editor },
  )
  written.push(entryId ?? '')
}

describe('paging', () => {
  const world = pagingWorld

  it('gives 50 entries a page, newest first, then the rest from the cursor', async () => {
    const first = await historyOf(world)
    expect(first.entries.map((entry) => entry.entryId)).toEqual(written.slice(1).reverse())
    expect(first.nextCursor).toEqual(expect.any(String))

    const second = await historyOf(world, 'viewer', first.nextCursor)
    expect(second.entries.map((entry) => entry.entryId)).toEqual([written[0]])
    expect(second.nextCursor).toBeUndefined()
  })

  it('refuses a cursor it did not give', async () => {
    for (const cursor of ['nonsense', Buffer.from('{"entryId":1}').toString('base64url'), '']) {
      const response = await getHistory(world, 'viewer', cursor)
      expect(response.status).toBe(400)
      expect(apiErrorSchema.parse(await response.json())).toEqual({
        error: 'invalid_request',
        issues: [{ path: ['cursor'], code: 'invalid_cursor' }],
      })
    }
  })
})
