import { randomBytes, randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  changesResponseSchema,
  historyEntryDetailSchema,
  historyEditEntrySchema,
  historyPageSchema,
  recordHistoryPageSchema,
  type HistoryEditEntry,
  type HistoryEntry,
} from '@dendrogeny/domain'
import { afterAll, describe, expect, it } from 'vitest'
import { createLocalApp } from '../local/app.ts'
import { openLocalStream } from '../local/stream.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoNameRepository } from '../names/dynamodb.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { createDynamoHistoryRepository } from './dynamodb.ts'
import { saveCopies } from './save.ts'

const table = await createTestTable({ stream: true })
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

async function entryOf(
  world: TestWorld,
  caller: Caller,
  entryId: string,
): Promise<HistoryEditEntry> {
  const response = await callAs(
    app,
    world,
    caller,
    `/api/trees/${world.tree.treeId}/history/${entryId}`,
  )
  expect(response.status).toBe(200)
  return historyEditEntrySchema.parse(await response.json())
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

// One record's history, and the copies an entry gives (#196).

const history = createDynamoHistoryRepository(table.asRole('history'))
const stream = await openLocalStream(table)

/** Gives the history function everything written since it last ran. */
async function runHistoryFunction() {
  return saveCopies(history, await stream.drain())
}

/** A source's notes of random text, about 260 KB, which compression can't shrink. */
function bulkyNotes() {
  return Array.from({ length: 13 }, () => randomBytes(15_000).toString('base64'))
}

function recordHistory(
  world: TestWorld,
  caller: Caller,
  path: string,
  cursor?: string,
): Promise<Response> {
  const query = cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/${path}/history${query}`)
}

async function recordHistoryOf(world: TestWorld, path: string, cursor?: string) {
  const response = await recordHistory(world, 'viewer', path, cursor)
  expect(response.status).toBe(200)
  return recordHistoryPageSchema.parse(await response.json())
}

async function detailOf(world: TestWorld, entryId: string) {
  const response = await callAs(
    app,
    world,
    'viewer',
    `/api/trees/${world.tree.treeId}/history/${entryId}`,
  )
  expect(response.status).toBe(200)
  return historyEntryDetailSchema.parse(await response.json())
}

const copiesWorld = await seedWorld(table)
await names.setName(copiesWorld.users.editor, 'Hazel B.')
const ada = newPerson()
const adaBrown = { ...ada, names: [{ given: 'Ada', surname: 'Brown' }] }
const adaGrey = { ...ada, names: [{ given: 'Ada', surname: 'Grey' }] }
const union = { id: randomUUID(), partners: [ada.id], children: [] }
const register = { id: randomUUID(), title: 'Register' }
const madeAda = (
  await records.write(
    copiesWorld.tree.treeId,
    [
      { action: 'create', type: 'person', record: ada },
      { action: 'create', type: 'family', record: union },
      { action: 'create', type: 'source', record: register },
    ],
    { by: copiesWorld.users.editor },
  )
).entryId
const renamedAda = (
  await records.write(
    copiesWorld.tree.treeId,
    [{ action: 'update', type: 'person', record: adaBrown, version: 1 }],
    { by: copiesWorld.users.editor },
  )
).entryId
const renamedAgain = (
  await records.write(
    copiesWorld.tree.treeId,
    [{ action: 'update', type: 'person', record: adaGrey, version: 2 }],
    { by: copiesWorld.users.owner },
  )
).entryId
await runHistoryFunction()

describe("who may read a record's history", () => {
  const world = copiesWorld
  const paths = [
    ['people', `people/${ada.id}`],
    ['families', `families/${union.id}`],
    ['sources', `sources/${register.id}`],
  ] as const

  describe.each(paths)('%s', (_, path) => {
    it.each(accessCases('viewer'))('a %s gets %i', async (caller, status) => {
      expect((await recordHistory(world, caller, path)).status).toBe(status)
    })
  })

  it("finds no history here for another tree's record", async () => {
    const theirs = newPerson()
    await records.write(
      world.otherTree.treeId,
      [{ action: 'create', type: 'person', record: theirs }],
      { by: world.users.otherTreeMember },
    )
    await runHistoryFunction()
    expect(await recordHistoryOf(world, `people/${theirs.id}`)).toEqual({ changes: [] })
  })

  it('refuses an ID that is not a UUID', async () => {
    const response = await recordHistory(world, 'viewer', 'people/not-an-id')
    expect(response.status).toBe(400)
    expect(apiErrorSchema.parse(await response.json())).toEqual({
      error: 'invalid_request',
      issues: [{ path: ['id'], code: 'invalid_format' }],
    })
  })
})

describe("a record's history", () => {
  const world = copiesWorld

  it('lists its changes newest first, each with its entry and the copies before and after', async () => {
    const { changes, nextCursor } = await recordHistoryOf(world, `people/${ada.id}`)
    expect(nextCursor).toBeUndefined()
    expect(changes.map((change) => change.entry.entryId)).toEqual([
      renamedAgain,
      renamedAda,
      madeAda,
    ])
    expect(changes[0]).toMatchObject({
      entry: { by: { kind: 'member' }, kind: 'edit' },
      before: { ...adaBrown, version: 2 },
      after: { ...adaGrey, version: 3 },
    })
    expect(changes[1]?.entry.by).toEqual({ kind: 'member', name: 'Hazel B.' })
    expect(changes[2]).toEqual({
      entry: expect.objectContaining({ entryId: madeAda }) as HistoryEntry,
      after: { ...ada, version: 1 },
    })
  })

  it('is still there once the record has been deleted', async () => {
    const bea = newPerson()
    await records.write(world.tree.treeId, [{ action: 'create', type: 'person', record: bea }], {
      by: world.users.editor,
    })
    const { entryId } = await records.write(
      world.tree.treeId,
      [{ action: 'delete', type: 'person', id: bea.id, version: 1 }],
      { by: world.users.editor },
    )
    await runHistoryFunction()

    const { changes } = await recordHistoryOf(world, `people/${bea.id}`)
    expect(changes).toHaveLength(2)
    expect(changes[0]).toMatchObject({ entry: { entryId }, before: { ...bea, version: 1 } })
    expect(changes[0]?.after).toBeUndefined()
  })

  it('gives 20 changes a page, then the rest from the cursor', async () => {
    const often = newPerson()
    const written: string[] = []
    for (let version = 0; version <= 20; version += 1) {
      const write =
        version === 0
          ? ({ action: 'create', type: 'person', record: often } as const)
          : ({ action: 'update', type: 'person', record: often, version } as const)
      const { entryId = '' } = await clocked.write(world.tree.treeId, [write], {
        by: world.users.editor,
      })
      tick += 1
      written.push(entryId)
    }
    await runHistoryFunction()

    const first = await recordHistoryOf(world, `people/${often.id}`)
    expect(first.changes.map((change) => change.entry.entryId)).toEqual(written.slice(1).reverse())
    const second = await recordHistoryOf(world, `people/${often.id}`, first.nextCursor)
    expect(second.changes.map((change) => change.entry.entryId)).toEqual([written[0]])
    expect(second.nextCursor).toBeUndefined()
  })

  it('refuses a cursor it did not give', async () => {
    const response = await recordHistory(world, 'viewer', `people/${ada.id}`, 'nonsense')
    expect(response.status).toBe(400)
    expect(apiErrorSchema.parse(await response.json())).toEqual({
      error: 'invalid_request',
      issues: [{ path: ['cursor'], code: 'invalid_cursor' }],
    })
  })

  it('ends a page early once its copies come to more than 3 MB, going on from the cursor', async () => {
    const bulky = { id: randomUUID(), title: 'Bulky register', notes: bulkyNotes() }
    await records.write(world.tree.treeId, [{ action: 'create', type: 'source', record: bulky }], {
      by: world.users.editor,
    })
    for (let version = 1; version <= 7; version += 1) {
      await records.write(
        world.tree.treeId,
        [{ action: 'update', type: 'source', record: { ...bulky, notes: bulkyNotes() }, version }],
        { by: world.users.editor },
      )
    }
    await runHistoryFunction()

    const first = await recordHistoryOf(world, `sources/${bulky.id}`)
    expect(first.changes.length).toBeGreaterThan(0)
    expect(first.changes.length).toBeLessThan(8)
    expect(JSON.stringify(first).length).toBeLessThan(3_600_000)
    let seen = first.changes.length
    let cursor = first.nextCursor
    while (cursor !== undefined) {
      const next = await recordHistoryOf(world, `sources/${bulky.id}`, cursor)
      seen += next.changes.length
      cursor = next.nextCursor
    }
    expect(seen).toBe(8)
  })
})

describe('the copies one entry gives', () => {
  const world = copiesWorld

  it("gives each record's copies in the entry's order", async () => {
    const { copies } = await detailOf(world, madeAda ?? '')
    expect(copies).toEqual([
      { type: 'person', id: ada.id, after: { ...ada, version: 1 } },
      { type: 'family', id: union.id, after: { ...union, version: 1 } },
      { type: 'source', id: register.id, after: { ...register, version: 1 } },
    ])
  })

  it('says when a copy was not kept, as before the history function has run', async () => {
    const cy = newPerson()
    const { entryId = '' } = await records.write(
      world.tree.treeId,
      [{ action: 'create', type: 'person', record: cy }],
      { by: world.users.editor },
    )
    expect((await detailOf(world, entryId)).copies).toEqual([
      { type: 'person', id: cy.id, unavailable: 'not_kept' },
    ])
    await runHistoryFunction()
  })

  it('leaves out copies past 3 MB, saying they are too large', async () => {
    const sources = Array.from({ length: 12 }, () => ({
      id: randomUUID(),
      title: 'Bulky register',
      notes: bulkyNotes(),
    }))
    for (const batch of [sources.slice(0, 6), sources.slice(6)]) {
      await records.write(
        world.tree.treeId,
        batch.map((record) => ({ action: 'create' as const, type: 'source' as const, record })),
      )
    }
    const { entryId = '' } = await records.write(
      world.tree.treeId,
      sources.map(({ id }) => ({
        action: 'delete' as const,
        type: 'source' as const,
        id,
        version: 1,
      })),
      { by: world.users.editor },
    )
    await runHistoryFunction()

    const { copies } = await detailOf(world, entryId)
    expect(copies).toHaveLength(12)
    const sent = copies.filter((copy) => !('unavailable' in copy))
    expect(sent.length).toBeGreaterThan(0)
    expect(copies.slice(sent.length)).toEqual(
      sources
        .slice(sent.length)
        .map(({ id }) => ({ type: 'source', id, unavailable: 'too_large' })),
    )
    expect(JSON.stringify(sent).length).toBeLessThan(3_600_000)
  })
})
