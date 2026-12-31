import { randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  changesResponseSchema,
  historyEntryDetailSchema,
  recordHistoryPageSchema,
  restoreRequest,
  undoRequest,
  type ChangesRequest,
  type HistoryEntryDetail,
  type RecordType,
} from '@dendrogeny/domain'
import { afterAll, describe, expect, it } from 'vitest'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { saveCopies } from '../history/save.ts'
import { createLocalApp } from '../local/app.ts'
import { openLocalStream } from '../local/stream.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'

// Undoing a change and restoring a version (ADR 0014, #198), as the web app does: read the
// entry's copies, build the request, and post it to the changes endpoint. Made-up people only.

const table = await createTestTable({ stream: true })
afterAll(() => table.drop())

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const history = createDynamoHistoryRepository(table.asRole('history'))
const stream = await openLocalStream(table)

function person(given = 'Ada') {
  return { id: randomUUID(), sex: 'female' as const, names: [{ given, surname: 'Newcombe' }] }
}

function post(world: TestWorld, body: unknown, caller: Caller = 'editor') {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/changes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** Makes an edit, which must succeed, and saves its copies as the history function would. */
async function edit(world: TestWorld, body: unknown): Promise<string> {
  const response = await post(world, body)
  expect(response.status).toBe(200)
  await saveCopies(history, await stream.drain())
  return changesResponseSchema.parse(await response.json()).entryId ?? ''
}

async function detailOf(world: TestWorld, entryId: string): Promise<HistoryEntryDetail> {
  const path = `/api/trees/${world.tree.treeId}/history/${entryId}`
  const response = await callAs(app, world, 'viewer', path)
  expect(response.status).toBe(200)
  return historyEntryDetailSchema.parse(await response.json())
}

async function undoOf(world: TestWorld, entryId: string): Promise<ChangesRequest> {
  const undo = undoRequest(await detailOf(world, entryId))
  if (!undo.ok) throw new Error(`Can't undo: ${undo.reason}`)
  return undo.request
}

const stored = (world: TestWorld, type: RecordType, id: string) =>
  records.get(world.tree.treeId, type, id)

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

describe('undoing a change', () => {
  it('puts an edited record back, as a new version and a new entry linked to the one undone', async () => {
    const world = await seedWorld(table)
    const ada = person()
    const renamed = { ...ada, names: [{ given: 'Ava' }] }
    await edit(world, { changes: [{ action: 'create', type: 'person', record: ada }] })
    const edited = await edit(world, {
      changes: [{ action: 'update', type: 'person', version: 1, record: renamed }],
    })

    const undone = await edit(world, await undoOf(world, edited))

    expect(await stored(world, 'person', ada.id)).toEqual({ ...ada, version: 3 })
    expect(await detailOf(world, undone)).toMatchObject({
      kind: 'edit',
      about: { kind: 'undo', entryId: edited },
      records: [{ type: 'person', id: ada.id, action: 'update', version: 3 }],
    })
  })

  it('brings a deleted person back with their ID, and into their families', async () => {
    const world = await seedWorld(table)
    const [ada, bea, cal] = [person('Ada'), person('Bea'), person('Cal')]
    const union = {
      id: randomUUID(),
      partners: [ada.id, bea.id],
      children: [{ personId: cal.id, relationships: { [ada.id]: 'adopted' } }],
    }
    const single = { id: randomUUID(), partners: [ada.id], children: [] }
    await edit(world, {
      changes: [
        ...[ada, bea, cal].map((record) => ({ action: 'create', type: 'person', record })),
        ...[union, single].map((record) => ({ action: 'create', type: 'family', record })),
      ],
    })
    const deleted = await edit(world, {
      changes: [{ action: 'delete', type: 'person', id: ada.id, version: 1 }],
    })
    expect(await stored(world, 'family', single.id)).toBeUndefined()

    await edit(world, await undoOf(world, deleted))

    // A record made again goes on from the version deleted, never back to version 1.
    expect(await stored(world, 'person', ada.id)).toEqual({ ...ada, version: 2 })
    expect(await stored(world, 'family', union.id)).toEqual({ ...union, version: 3 })
    expect(await stored(world, 'family', single.id)).toEqual({ ...single, version: 2 })
  })

  it('undoes a link between two people', async () => {
    const world = await seedWorld(table)
    const [ada, bea] = [person('Ada'), person('Bea')]
    const family = { id: randomUUID(), partners: [ada.id], children: [] }
    await edit(world, {
      changes: [
        { action: 'create', type: 'person', record: ada },
        { action: 'create', type: 'person', record: bea },
        { action: 'create', type: 'family', record: family },
      ],
    })
    const linked = await edit(world, {
      changes: [
        {
          action: 'update',
          type: 'family',
          version: 1,
          record: { ...family, partners: [ada.id, bea.id] },
        },
      ],
    })

    await edit(world, await undoOf(world, linked))

    expect(await stored(world, 'family', family.id)).toEqual({ ...family, version: 3 })
    expect(await stored(world, 'person', bea.id)).toEqual({ ...bea, version: 1 })
  })

  it('can itself be undone, so the deletion happens again', async () => {
    const world = await seedWorld(table)
    const ada = person()
    await edit(world, { changes: [{ action: 'create', type: 'person', record: ada }] })
    const deleted = await edit(world, {
      changes: [{ action: 'delete', type: 'person', id: ada.id, version: 1 }],
    })
    const undone = await edit(world, await undoOf(world, deleted))
    expect(await stored(world, 'person', ada.id)).toBeDefined()

    await edit(world, await undoOf(world, undone))
    expect(await stored(world, 'person', ada.id)).toBeUndefined()
  })
})

describe('when something has changed since', () => {
  it('refuses the whole undo, listing the records changed or deleted since', async () => {
    const world = await seedWorld(table)
    const [ada, bea, cal] = [person('Ada'), person('Bea'), person('Cal')]
    const added = await edit(world, {
      changes: [ada, bea, cal].map((record) => ({ action: 'create', type: 'person', record })),
    })
    await edit(world, { changes: [{ action: 'update', type: 'person', version: 1, record: ada }] })
    await edit(world, {
      changes: [{ action: 'delete', type: 'person', id: bea.id, version: 1 }],
    })

    const error = await errorOf(await post(world, await undoOf(world, added)), 409)

    expect(error.error).toBe('conflict')
    expect(error.conflicts).toHaveLength(2)
    expect(error.conflicts).toEqual(
      expect.arrayContaining([
        { type: 'person', id: ada.id, reason: 'changed', currentVersion: 2 },
        { type: 'person', id: bea.id, reason: 'deleted' },
      ]),
    )
    expect(await stored(world, 'person', cal.id)).toBeDefined()
  })

  it('refuses to undo the same change twice', async () => {
    const world = await seedWorld(table)
    const ada = person()
    await edit(world, { changes: [{ action: 'create', type: 'person', record: ada }] })
    const deleted = await edit(world, {
      changes: [{ action: 'delete', type: 'person', id: ada.id, version: 1 }],
    })
    const request = await undoOf(world, deleted)
    await edit(world, request)

    expect((await errorOf(await post(world, request), 409)).conflicts).toEqual([
      { type: 'person', id: ada.id, reason: 'exists', currentVersion: 2 },
    ])
  })

  it('never takes a person deleted and brought back for the version an old change left', async () => {
    const world = await seedWorld(table)
    const ada = person()
    const added = await edit(world, {
      changes: [{ action: 'create', type: 'person', record: ada }],
    })
    const deleted = await edit(world, {
      changes: [{ action: 'delete', type: 'person', id: ada.id, version: 1 }],
    })
    await edit(world, await undoOf(world, deleted))

    // Were she back at version 1, undoing her creation would delete her unnoticed.
    const error = await errorOf(await post(world, await undoOf(world, added)), 409)
    expect(error.conflicts).toEqual([
      { type: 'person', id: ada.id, reason: 'changed', currentVersion: 2 },
    ])
  })

  it('refuses, naming them, when it needs a person who has gone', async () => {
    const world = await seedWorld(table)
    const [ada, bea] = [person('Ada'), person('Bea')]
    const family = { id: randomUUID(), partners: [ada.id, bea.id], children: [] }
    await edit(world, {
      changes: [
        { action: 'create', type: 'person', record: ada },
        { action: 'create', type: 'person', record: bea },
        { action: 'create', type: 'family', record: family },
      ],
    })
    const unlinked = await edit(world, {
      changes: [{ action: 'delete', type: 'family', id: family.id, version: 1 }],
    })
    await edit(world, {
      changes: [{ action: 'delete', type: 'person', id: bea.id, version: 1 }],
    })

    const error = await errorOf(await post(world, await undoOf(world, unlinked)), 409)
    expect(error.conflicts).toEqual([{ type: 'person', id: bea.id, reason: 'missing' }])
    expect(await stored(world, 'family', family.id)).toBeUndefined()
  })
})

describe('restoring a version', () => {
  async function firstVersion(world: TestWorld, id: string) {
    const path = `/api/trees/${world.tree.treeId}/people/${id}/history`
    const { changes } = recordHistoryPageSchema.parse(
      await (await callAs(app, world, 'viewer', path)).json(),
    )
    const first = changes.at(-1)
    if (!first?.after) throw new Error('No first version')
    return { entryId: first.entry.entryId, copy: first.after }
  }

  it('makes an earlier version current, over any changes since', async () => {
    const world = await seedWorld(table)
    const ada = person()
    await edit(world, { changes: [{ action: 'create', type: 'person', record: ada }] })
    for (const version of [1, 2]) {
      const record = { ...ada, names: [{ given: `Ada ${String(version)}` }] }
      await edit(world, { changes: [{ action: 'update', type: 'person', version, record }] })
    }
    const { entryId, copy } = await firstVersion(world, ada.id)

    const restored = await edit(world, restoreRequest(entryId, 'person', copy, { version: 3 }))

    expect(await stored(world, 'person', ada.id)).toEqual({ ...ada, version: 4 })
    expect(await detailOf(world, restored)).toMatchObject({
      about: { kind: 'restore', entryId, type: 'person', id: ada.id },
    })
  })

  it('makes a deleted person again, and refuses when they changed meanwhile', async () => {
    const world = await seedWorld(table)
    const ada = person()
    await edit(world, { changes: [{ action: 'create', type: 'person', record: ada }] })
    await edit(world, {
      changes: [{ action: 'delete', type: 'person', id: ada.id, version: 1 }],
    })
    const { entryId, copy } = await firstVersion(world, ada.id)

    await edit(world, restoreRequest(entryId, 'person', copy, { deletedVersion: 1 }))
    expect(await stored(world, 'person', ada.id)).toEqual({ ...ada, version: 2 })

    const stale = restoreRequest(entryId, 'person', copy, { version: 1 })
    expect((await errorOf(await post(world, stale), 409)).error).toBe('conflict')
  })
})

describe('who may put things back, and what', () => {
  it.each(accessCases('editor'))('a %s gets %i', async (caller, status) => {
    const world = await seedWorld(table)
    const ada = person()
    const added = await edit(world, {
      changes: [{ action: 'create', type: 'person', record: ada }],
    })
    const response = await post(world, await undoOf(world, added), caller)
    expect(response.status).toBe(status)
    expect((await stored(world, 'person', ada.id)) === undefined).toBe(status === 200)
  })

  it("refuses a label naming another tree's entry, an unknown one, or a summary entry", async () => {
    const world = await seedWorld(table)
    const theirs = await records.write(
      world.otherTree.treeId,
      [{ action: 'create', type: 'person', record: person() }],
      { by: world.users.owner },
    )
    const summary = {
      entryId: randomUUID(),
      at: new Date().toISOString(),
      userId: world.users.owner,
      kind: 'download' as const,
    }
    await history.add(world.tree.treeId, summary)

    for (const entryId of [theirs.entryId, randomUUID(), summary.entryId]) {
      const ada = person()
      const response = await post(world, {
        changes: [{ action: 'create', type: 'person', record: ada }],
        about: { kind: 'undo', entryId },
      })
      expect(await errorOf(response, 400)).toEqual({
        error: 'invalid_request',
        issues: [{ path: ['about', 'entryId'], code: 'unknown_entry' }],
      })
      expect(await stored(world, 'person', ada.id)).toBeUndefined()
    }
  })

  it('refuses a restore label naming a record its entry did not change', async () => {
    const world = await seedWorld(table)
    const ada = person()
    const entryId = await edit(world, {
      changes: [{ action: 'create', type: 'person', record: ada }],
    })
    const response = await post(world, {
      changes: [{ action: 'update', type: 'person', version: 1, record: ada }],
      about: { kind: 'restore', entryId, type: 'person', id: randomUUID() },
    })
    expect((await errorOf(response, 400)).issues).toEqual([
      { path: ['about', 'id'], code: 'unknown_record' },
    ])
  })
})
