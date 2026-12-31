import { randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  changesResponseSchema,
  historyEntryDetailSchema,
  meSchema,
  mergeRequest,
  parseDate,
  undoRequest,
  type ChangesRequest,
  type Family,
  type Person,
  type RecordType,
} from '@dendrogeny/domain'
import { afterAll, describe, expect, it } from 'vitest'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { saveCopies } from '../history/save.ts'
import { createDynamoLinkRepository } from '../links/dynamodb.ts'
import { createLocalApp } from '../local/app.ts'
import { openLocalStream } from '../local/stream.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller, type SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'

// Merging two people (ADR 0014, #201), as the web app does: read both and their families, build
// the changes with the shared rules, and post them to the changes endpoint. Made-up people only.

const table = await createTestTable({ stream: true })
afterAll(() => table.drop())

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const links = createDynamoLinkRepository(table)
const history = createDynamoHistoryRepository(table.asRole('history'))
const stream = await openLocalStream(table)

type Content<T> = Omit<T, 'version'>

const person = (given: string, rest: Partial<Person> = {}): Content<Person> => ({
  id: randomUUID(),
  sex: 'unknown',
  names: [{ given, surname: 'Newcombe' }],
  ...rest,
})
const family = (partners: Content<Person>[], ...children: Content<Person>[]): Content<Family> => ({
  id: randomUUID(),
  partners: partners.map(({ id }) => id),
  children: children.map(({ id }) => ({ personId: id })),
})

/**
 * Ada, entered twice with the same husband: once with a birth, once with an occupation and a
 * second child.
 */
async function twoAdas() {
  const world = await seedWorld(table)
  const { treeId } = world.tree
  const born = { type: 'birth' as const, date: parseDate('3 MAY 1850').date }
  const ada = person('Ada', { events: [born] })
  const again = person('Ada', { attributes: [{ type: 'occupation', value: 'Weaver' }] })
  const [hugh, lucy, tom] = [person('Hugh'), person('Lucy'), person('Tom')]
  const own = family([ada, hugh], lucy)
  const theirs = family([again, hugh], lucy, tom)
  await records.write(
    treeId,
    [
      ...[ada, again, hugh, lucy, tom].map((record) => ({
        action: 'create' as const,
        type: 'person' as const,
        record,
      })),
      ...[own, theirs].map((record) => ({
        action: 'create' as const,
        type: 'family' as const,
        record,
      })),
    ],
    { by: world.users.owner },
  )
  await stream.drain()
  return { world, ada, again, hugh, lucy, tom, own, theirs }
}

const stored = (world: TestWorld, type: RecordType, id: string) =>
  records.get(world.tree.treeId, type, id)

/** The request that merges one stored person into another. */
async function mergeOf(world: TestWorld, keptId: string, mergedId: string) {
  const { treeId } = world.tree
  const [kept, merged, families] = await Promise.all([
    records.get(treeId, 'person', keptId),
    records.get(treeId, 'person', mergedId),
    records.list(treeId, 'family'),
  ])
  if (!kept || !merged) throw new Error('Nobody to merge')
  const merge = mergeRequest({ kept, merged, families })
  if (!merge.ok) throw new Error(`Can't merge: ${merge.reason}`)
  return merge.request
}

function post(world: TestWorld, body: ChangesRequest, caller: Caller = 'editor') {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/changes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function saved(response: Response) {
  expect(response.status).toBe(200)
  await saveCopies(history, await stream.drain())
  return changesResponseSchema.parse(await response.json())
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

async function entryOf(world: TestWorld, entryId = '') {
  const path = `/api/trees/${world.tree.treeId}/history/${entryId}`
  return historyEntryDetailSchema.parse(await (await callAs(app, world, 'viewer', path)).json())
}

/** The tree's home person and the caller's own, as GET /api/me gives them. */
async function linksOf(world: TestWorld, caller: SignedInCaller) {
  const me = meSchema.parse(await (await callAs(app, world, caller, '/api/me')).json())
  const tree = me.trees.find(({ treeId }) => treeId === world.tree.treeId)
  return { home: tree?.homePersonId, own: tree?.personId }
}

describe('merging two people', () => {
  it('leaves one person with the facts and families of both, in one change', async () => {
    const { world, ada, again, hugh, lucy, tom, own, theirs } = await twoAdas()

    const { treeVersion } = await saved(await post(world, await mergeOf(world, ada.id, again.id)))

    expect(treeVersion).toBe(2)
    expect(await stored(world, 'person', ada.id)).toMatchObject({
      events: ada.events,
      attributes: again.attributes,
      version: 2,
    })
    expect(await stored(world, 'person', again.id)).toBeUndefined()
    expect(await stored(world, 'family', theirs.id)).toBeUndefined()
    expect(await stored(world, 'family', own.id)).toEqual({
      ...own,
      partners: [ada.id, hugh.id],
      children: [{ personId: lucy.id }, { personId: tom.id }],
      version: 2,
    })
  })

  it('is one entry in the history, labelled with both, and undoing it brings both back', async () => {
    const { world, ada, again, own, theirs } = await twoAdas()
    const { entryId } = await saved(await post(world, await mergeOf(world, ada.id, again.id)))

    const entry = await entryOf(world, entryId)
    expect(entry).toMatchObject({
      kind: 'edit',
      about: { kind: 'merge', kept: ada.id, merged: again.id },
    })

    const undo = undoRequest(entry)
    if (!undo.ok) throw new Error(undo.reason)
    await saved(await post(world, undo.request))
    expect(await stored(world, 'person', ada.id)).toEqual({ ...ada, version: 3 })
    expect(await stored(world, 'person', again.id)).toEqual({ ...again, version: 2 })
    expect(await stored(world, 'family', own.id)).toEqual({ ...own, version: 3 })
    expect(await stored(world, 'family', theirs.id)).toEqual({ ...theirs, version: 2 })
  })

  it('moves the home person and every "This is me" to the person kept', async () => {
    const { world, ada, again, hugh } = await twoAdas()
    const { treeId } = world.tree
    await links.setHomePerson(treeId, again.id, { userId: world.users.owner })
    await links.setOwnPerson(treeId, world.users.owner, hugh.id)
    await links.setOwnPerson(treeId, world.users.editor, again.id)
    await links.setOwnPerson(treeId, world.users.viewer, again.id)

    await saved(await post(world, await mergeOf(world, ada.id, again.id)))

    expect(await linksOf(world, 'owner')).toEqual({ home: ada.id, own: hugh.id })
    expect(await linksOf(world, 'editor')).toEqual({ home: ada.id, own: ada.id })
    expect(await linksOf(world, 'viewer')).toEqual({ home: ada.id, own: ada.id })
  })

  it('still unlinks someone deleted without a merge', async () => {
    const { world, again } = await twoAdas()
    await links.setHomePerson(world.tree.treeId, again.id, { userId: world.users.owner })
    const changes = [
      { action: 'delete' as const, type: 'person' as const, id: again.id, version: 1 },
    ]
    await saved(await post(world, { changes }))
    expect(await linksOf(world, 'owner')).toEqual({ home: undefined, own: undefined })
  })
})

describe('when something has changed since', () => {
  it('refuses, and changes nothing, when either person was edited', async () => {
    const { world, ada, again } = await twoAdas()
    const request = await mergeOf(world, ada.id, again.id)
    const change = { action: 'update' as const, type: 'person' as const, version: 1, record: again }
    await saved(await post(world, { changes: [change] }))

    const error = await errorOf(await post(world, request), 409)
    expect(error.conflicts).toEqual([
      { type: 'person', id: again.id, reason: 'changed', currentVersion: 2 },
    ])
    expect(await stored(world, 'person', ada.id)).toEqual({ ...ada, version: 1 })
  })

  it('refuses when the other person joined a family meanwhile, rather than leave it', async () => {
    const { world, ada, again, tom } = await twoAdas()
    const request = await mergeOf(world, ada.id, again.id)
    const joined = family([tom], again)
    const change = { action: 'create' as const, type: 'family' as const, record: joined }
    await saved(await post(world, { changes: [change] }))

    const error = await errorOf(await post(world, request), 409)
    expect(error).toMatchObject({
      error: 'conflict',
      conflicts: [{ type: 'family', id: joined.id, reason: 'changed', currentVersion: 1 }],
    })
    expect(await stored(world, 'person', again.id)).toBeDefined()
    expect(await stored(world, 'family', joined.id)).toEqual({ ...joined, version: 1 })
  })
})

describe('who may merge, and what', () => {
  it.each(accessCases('editor'))('a %s gets %i', async (caller, status) => {
    const { world, ada, again } = await twoAdas()
    const response = await post(world, await mergeOf(world, ada.id, again.id), caller)
    expect(response.status).toBe(status)
    expect((await stored(world, 'person', again.id)) === undefined).toBe(status === 200)
    await stream.drain()
  })

  it('refuses a label that isn’t what the changes do', async () => {
    const { world, ada, again, hugh } = await twoAdas()
    const { changes } = await mergeOf(world, ada.id, again.id)
    const cases = [
      { about: { kind: 'merge' as const, kept: hugh.id, merged: again.id }, field: 'kept' },
      { about: { kind: 'merge' as const, kept: ada.id, merged: hugh.id }, field: 'merged' },
    ]
    for (const { about, field } of cases) {
      expect(await errorOf(await post(world, { changes, about }), 400)).toEqual({
        error: 'invalid_request',
        issues: [{ path: ['about', field], code: 'unknown_record' }],
      })
    }
    expect(await stored(world, 'person', again.id)).toBeDefined()
  })

  it("can't reach another tree's people", async () => {
    const { world, ada, again } = await twoAdas()
    const request = await mergeOf(world, ada.id, again.id)
    const path = `/api/trees/${world.otherTree.treeId}/changes`
    const response = await callAs(app, world, 'otherTreeMember', path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
    expect((await errorOf(response, 409)).conflicts).toContainEqual({
      type: 'person',
      id: again.id,
      reason: 'deleted',
    })
    expect(await stored(world, 'person', again.id)).toBeDefined()
  })
})
