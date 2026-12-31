import { randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  historyEntryDetailSchema,
  historyPageSchema,
  recordHistoryPageSchema,
  type RecordType,
} from '@dendrogeny/domain'
import { QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, describe, expect, it } from 'vitest'
import { createLocalApp } from '../local/app.ts'
import { openLocalStream } from '../local/stream.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import type { RecordWrite } from '../records/repository.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { createDynamoHistoryRepository } from './dynamodb.ts'
import { saveCopies } from './save.ts'

// Removing one record's copies from a tree's history (ADR 0014, #211). Made-up people only.

const table = await createTestTable({ stream: true })
afterAll(() => table.drop())

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const history = createDynamoHistoryRepository(table.asRole('history'))
const stream = await openLocalStream(table)

const COLLECTIONS = {
  person: 'people',
  family: 'families',
  source: 'sources',
  media: 'media',
} as const

/** Gives the history function everything written since it last ran. */
async function runHistoryFunction() {
  return saveCopies(history, await stream.drain())
}

function person(given: string) {
  return { id: randomUUID(), sex: 'female' as const, names: [{ given, surname: 'Newcombe' }] }
}

async function write(world: TestWorld, ...writes: RecordWrite[]): Promise<string> {
  const { entryId = '' } = await records.write(world.tree.treeId, writes, {
    by: world.users.editor,
  })
  return entryId
}

function remove(world: TestWorld, type: RecordType, id: string, caller: Caller = 'owner') {
  const path = `/api/trees/${world.tree.treeId}/${COLLECTIONS[type]}/${id}/history`
  return callAs(app, world, caller, path, { method: 'DELETE' })
}

async function get(world: TestWorld, path: string): Promise<unknown> {
  const response = await callAs(app, world, 'viewer', `/api/trees/${world.tree.treeId}/${path}`)
  expect(response.status).toBe(200)
  return response.json()
}

const changesOf = async (world: TestWorld, type: RecordType, id: string) =>
  recordHistoryPageSchema.parse(await get(world, `${COLLECTIONS[type]}/${id}/history`)).changes

const copiesOf = async (world: TestWorld, entryId: string) =>
  historyEntryDetailSchema.parse(await get(world, `history/${entryId}`)).copies

const entriesOf = async (world: TestWorld) =>
  historyPageSchema.parse(await get(world, 'history')).entries

/** Every item in a tree's history that holds a copy of a record. */
async function storedCopies(treeId: string): Promise<{ id: unknown }[]> {
  const { Items = [] } = await table.client.send(
    new QueryCommand({
      TableName: table.tableName,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': `HIST#${treeId}` },
      ConsistentRead: true,
    }),
  )
  return Items.filter((item) => 'copy' in item) as { id: unknown }[]
}

/** Ada, added with Bea, a family and a source, then renamed: with every copy saved. */
async function familyWorld() {
  const world = await seedWorld(table)
  const [ada, bea] = [person('Ada'), person('Bea')]
  const family = { id: randomUUID(), partners: [ada.id, bea.id], children: [] }
  const source = { id: randomUUID(), title: 'Mossbury register' }
  const added = await write(
    world,
    { action: 'create', type: 'person', record: ada },
    { action: 'create', type: 'person', record: bea },
    { action: 'create', type: 'family', record: family },
    { action: 'create', type: 'source', record: source },
  )
  const renamed = await write(world, {
    action: 'update',
    type: 'person',
    version: 1,
    record: { ...ada, names: [{ given: 'Ava' }] },
  })
  await runHistoryFunction()
  return { world, ada, bea, family, source, added, renamed }
}

describe("removing a record's history", () => {
  it("deletes every copy of that record, and no other record's", async () => {
    const { world, ada, bea, family, source } = await familyWorld()
    expect(await storedCopies(world.tree.treeId)).toHaveLength(5)

    expect((await remove(world, 'person', ada.id)).status).toBe(204)

    const left = await storedCopies(world.tree.treeId)
    expect(left.map((item) => item.id).sort()).toEqual([bea.id, family.id, source.id].sort())
    // The record itself stays as it is.
    expect(await records.get(world.tree.treeId, 'person', ada.id)).toMatchObject({ version: 2 })
  })

  it('works for a family and a source too', async () => {
    const { world, family, source } = await familyWorld()
    for (const [type, id] of [
      ['family', family.id],
      ['source', source.id],
    ] as const) {
      expect((await remove(world, type, id)).status).toBe(204)
      expect(await changesOf(world, type, id)).toMatchObject([{ removed: true }])
    }
    expect(await storedCopies(world.tree.treeId)).toHaveLength(3)
  })

  it('keeps the entries, and shows the copies as removed in each and in its history', async () => {
    const { world, ada, bea, added, renamed } = await familyWorld()
    await remove(world, 'person', ada.id)

    const copies = await copiesOf(world, added)
    expect(copies[0]).toEqual({ type: 'person', id: ada.id, unavailable: 'removed' })
    expect(copies[1]).toEqual({ type: 'person', id: bea.id, after: { ...bea, version: 1 } })
    expect(await copiesOf(world, renamed)).toEqual([
      { type: 'person', id: ada.id, unavailable: 'removed' },
    ])

    const changes = await changesOf(world, 'person', ada.id)
    expect(changes.map((change) => change.entry.entryId)).toEqual([renamed, added])
    for (const change of changes) {
      expect(change).toEqual({ entry: change.entry, removed: true })
      expect(change.entry.by).toMatchObject({ kind: 'member' })
    }
  })

  it('covers a record already deleted from the tree', async () => {
    const { world, ada } = await familyWorld()
    const deleted = await write(world, {
      action: 'delete',
      type: 'person',
      id: ada.id,
      version: 2,
    })
    await runHistoryFunction()

    expect((await remove(world, 'person', ada.id)).status).toBe(204)

    expect((await storedCopies(world.tree.treeId)).some((item) => item.id === ada.id)).toBe(false)
    expect((await copiesOf(world, deleted))[0]).toEqual({
      type: 'person',
      id: ada.id,
      unavailable: 'removed',
    })
  })

  it('removes more copies than one batch holds, split copies included', async () => {
    const world = await seedWorld(table)
    const ada = person('Ada')
    await write(world, { action: 'create', type: 'person', record: ada })
    for (let version = 1; version <= 30; version += 1) {
      await write(world, { action: 'update', type: 'person', version, record: ada })
    }
    await runHistoryFunction()
    // One copy kept in two items, as a very large one is.
    const key = { type: 'person' as const, id: ada.id }
    const big = (seed: string) =>
      JSON.stringify({
        ...ada,
        notes: Array.from({ length: 8_000 }, (_, n) => `${seed}${String(n)}${randomUUID()}`),
      })
    const entryId = await write(world, {
      action: 'update',
      type: 'person',
      version: 31,
      record: ada,
    })
    expect(
      await history.saveCopy(
        world.tree.treeId,
        entryId,
        key,
        { before: { version: 31, data: big('a') }, after: { version: 32, data: big('b') } },
        '1',
      ),
    ).toBe('saved')
    expect(await storedCopies(world.tree.treeId)).toHaveLength(33)

    expect((await remove(world, 'person', ada.id)).status).toBe(204)

    expect(await storedCopies(world.tree.treeId)).toEqual([])
    const first = await changesOf(world, 'person', ada.id)
    expect(first).toHaveLength(20)
    expect(new Set(first.map((change) => change.entry.entryId)).size).toBe(20)
    await runHistoryFunction()
  })

  it('is recorded, by whoever removed it, with the record type and ID only', async () => {
    const { world, ada } = await familyWorld()
    await remove(world, 'person', ada.id)
    const [latest] = await entriesOf(world)
    expect(latest).toEqual({
      entryId: expect.any(String) as string,
      at: expect.any(String) as string,
      by: { kind: 'member' },
      kind: 'history_removed',
      record: { type: 'person', id: ada.id },
    })
  })
})

describe('edits around the removal', () => {
  it('never saves copies of an edit made before it, which show as removed once handled', async () => {
    const { world, ada } = await familyWorld()
    const late = await write(world, {
      action: 'update',
      type: 'person',
      version: 2,
      record: { ...ada, names: [{ given: 'Late' }] },
    })
    // The history function hasn't handled the edit when the owner removes the history.
    await remove(world, 'person', ada.id)
    expect((await runHistoryFunction()).counts).toMatchObject({ saved: 0, removed: 1 })

    expect((await storedCopies(world.tree.treeId)).some((item) => item.id === ada.id)).toBe(false)
    expect(await copiesOf(world, late)).toEqual([
      { type: 'person', id: ada.id, unavailable: 'removed' },
    ])
    expect(await changesOf(world, 'person', ada.id)).toHaveLength(3)
  })

  it('never saves the copy of a deletion made before it', async () => {
    const { world, ada } = await familyWorld()
    await write(world, { action: 'delete', type: 'person', id: ada.id, version: 2 })
    await remove(world, 'person', ada.id)
    await runHistoryFunction()
    expect((await storedCopies(world.tree.treeId)).some((item) => item.id === ada.id)).toBe(false)
  })

  it('keeps copies of edits made after it, which a second removal removes', async () => {
    const { world, ada } = await familyWorld()
    await remove(world, 'person', ada.id)
    const later = await write(world, {
      action: 'update',
      type: 'person',
      version: 2,
      record: ada,
    })
    await runHistoryFunction()

    const [latest, ...earlier] = await changesOf(world, 'person', ada.id)
    expect(latest).toMatchObject({ entry: { entryId: later }, after: { ...ada, version: 3 } })
    expect(earlier.map((change) => change.removed)).toEqual([true, true])

    await remove(world, 'person', ada.id)
    expect((await changesOf(world, 'person', ada.id)).map((change) => change.removed)).toEqual([
      true,
      true,
      true,
    ])
  })
})

describe('who may remove it, and what', () => {
  it.each(accessCases('owner', 204))('a %s gets %i', async (caller, status) => {
    const { world, ada } = await familyWorld()
    expect((await remove(world, 'person', ada.id, caller)).status).toBe(status)
    const kept = (await storedCopies(world.tree.treeId)).filter((item) => item.id === ada.id)
    expect(kept).toHaveLength(status === 204 ? 0 : 2)
    expect((await entriesOf(world)).some((entry) => entry.kind === 'history_removed')).toBe(
      status === 204,
    )
  })

  it("answers 404 for another tree's record, or an unknown one, and changes nothing", async () => {
    const { world } = await familyWorld()
    const theirs = person('Una')
    await records.write(
      world.otherTree.treeId,
      [{ action: 'create', type: 'person', record: theirs }],
      { by: world.users.otherTreeMember },
    )
    await runHistoryFunction()
    const before = await entriesOf(world)

    for (const id of [theirs.id, randomUUID()]) {
      const response = await remove(world, 'person', id)
      expect(response.status).toBe(404)
      expect(apiErrorSchema.parse(await response.json())).toEqual({ error: 'not_found' })
    }
    expect(await storedCopies(world.otherTree.treeId)).toHaveLength(1)
    expect(await entriesOf(world)).toEqual(before)
  })

  it('refuses an ID that is not a UUID', async () => {
    const { world } = await familyWorld()
    const response = await remove(world, 'person', 'not-an-id')
    expect(response.status).toBe(400)
    expect(apiErrorSchema.parse(await response.json()).issues).toEqual([
      { path: ['id'], code: 'invalid_format' },
    ])
  })

  it('refuses while a clear holds the tree, and removes nothing', async () => {
    const { world, ada } = await familyWorld()
    await table.client.send(
      new UpdateCommand({
        TableName: table.tableName,
        Key: { PK: `TREE#${world.tree.treeId}`, SK: 'META' },
        UpdateExpression: 'SET runningUntil = :until, runningJobKind = :kind',
        ExpressionAttributeValues: { ':until': Date.now() + 60_000, ':kind': 'clear' },
      }),
    )
    const response = await remove(world, 'person', ada.id)
    expect(response.status).toBe(409)
    expect(apiErrorSchema.parse(await response.json()).error).toBe('clear_in_progress')
    expect(await storedCopies(world.tree.treeId)).toHaveLength(5)
  })
})
