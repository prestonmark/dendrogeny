import { randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  changesResponseSchema,
  fileLinksResponseSchema,
  historyEntryDetailSchema,
  mediaListSchema,
  mergeRequest,
  treeGraphSchema,
  undoRequest,
  withoutLostMainPhotos,
  type Change,
  type ChangesRequest,
  type Person,
} from '@dendrogeny/domain'
import { afterAll, describe, expect, it } from 'vitest'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { saveCopies } from '../history/save.ts'
import { createLocalApp } from '../local/app.ts'
import { openLocalStream } from '../local/stream.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import type { Unversioned } from '../records/repository.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { addFile, fileState, newPhoto } from '../testing/files.ts'

// A person's main photo (ADR 0015, #240): a small file of its own, through the changes endpoint.
// Made-up records only (CLAUDE.md).

const table = await createTestTable({ stream: true })
const stream = await openLocalStream(table)
afterAll(async () => {
  stream.close()
  await table.drop()
})

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const history = createDynamoHistoryRepository(table.asRole('history'))

type Main = NonNullable<Person['mainPhoto']>

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})
const post = (world: TestWorld, body: ChangesRequest, caller: Caller = 'editor') =>
  callAs(app, world, caller, `/api/trees/${world.tree.treeId}/changes`, json(body))

/** Makes changes that must succeed, and gives their entry in the history. */
async function change(world: TestWorld, body: ChangesRequest) {
  const response = await post(world, body)
  expect(response.status).toBe(200)
  return changesResponseSchema.parse(await response.json()).entryId ?? ''
}

const conflictsOf = async (response: Response) => {
  expect(response.status).toBe(409)
  return apiErrorSchema.parse(await response.json()).conflicts
}

/** A cropped picture that was uploaded and checked, for a change to use. */
async function newMain(world: TestWorld, expiresIn?: number): Promise<Main> {
  const main = { fileId: randomUUID(), size: 30_000, mediaId: randomUUID() }
  await addFile(table, world.tree.treeId, { ...main, format: 'jpeg' }, expiresIn)
  return main
}

async function addPerson(world: TestWorld, mainPhoto?: Main): Promise<Unversioned<Person>> {
  const record: Unversioned<Person> = {
    id: randomUUID(),
    sex: 'female',
    names: [{ given: 'Ada', surname: 'Newcombe' }],
    ...(mainPhoto && { mainPhoto }),
  }
  await change(world, { changes: [{ action: 'create', type: 'person', record }] })
  return record
}

const update = (record: Unversioned<Person>, version = 1): Change => ({
  action: 'update',
  type: 'person',
  version,
  record,
})
const remove = (id: string, version = 1): Change => ({
  action: 'delete',
  type: 'person',
  id,
  version,
})

async function personIn(world: TestWorld, id: string) {
  const person = await records.get(world.tree.treeId, 'person', id)
  if (!person) throw new Error('No such person')
  return person
}
const fileIn = (world: TestWorld, { fileId }: Main) => fileState(table, world.tree.treeId, fileId)

const IN_USE = { exists: true }
const GOES_IN_30_DAYS = { exists: true, days: 30 }

/** Undoes an entry as its page does, from the copies the history function saved. */
async function undoOf(world: TestWorld, entryId: string): Promise<ChangesRequest> {
  await saveCopies(history, await stream.drain())
  const path = `/api/trees/${world.tree.treeId}/history/${entryId}`
  const response = await callAs(app, world, 'viewer', path)
  const undo = undoRequest(historyEntryDetailSchema.parse(await response.json()))
  if (!undo.ok) throw new Error(`Can't undo: ${undo.reason}`)
  return undo.request
}

describe('choosing a main photo', () => {
  it.each(accessCases('editor'))('a %s gets %i', async (caller, status) => {
    const world = await seedWorld(table)
    const ada = await addPerson(world)
    const main = await newMain(world)
    const response = await post(world, { changes: [update({ ...ada, mainPhoto: main })] }, caller)
    expect(response.status).toBe(status)
    expect((await personIn(world, ada.id)).mainPhoto).toEqual(status === 200 ? main : undefined)
    // Refused, its file still goes in a day.
    expect(await fileIn(world, main)).toEqual(status === 200 ? IN_USE : { exists: true, days: 1 })
  })

  it('shows it to any member: in the graph, in its photo’s summary, and by a link', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const photo = newPhoto()
    await addFile(table, treeId, photo)
    await change(world, { changes: [{ action: 'create', type: 'media', record: photo }] })
    const main = { ...(await newMain(world)), mediaId: photo.id }
    const ada = await addPerson(world, main)

    const get = async (path: string, init?: RequestInit) => {
      const response = await callAs(app, world, 'viewer', `/api/trees/${treeId}/${path}`, init)
      expect(response.status).toBe(200)
      return response.json()
    }
    expect(treeGraphSchema.parse(await get('graph')).people).toMatchObject([
      { id: ada.id, mainPhoto: main.fileId },
    ])
    expect(mediaListSchema.parse(await get('media')).media).toMatchObject([
      { id: photo.id, mainPhotoOf: [ada.id] },
    ])
    const files = [{ fileId: main.fileId, version: 'small' }]
    const { links } = fileLinksResponseSchema.parse(await get('file-links', json({ files })))
    expect(links).toMatchObject(files)
  })

  it.each([
    ['was never checked', () => Promise.resolve({ fileId: randomUUID() })],
    ['has passed its time', (world: TestWorld) => newMain(world, -60)],
    ['is another size', async (world: TestWorld) => ({ ...(await newMain(world)), size: 29_999 })],
    [
      "is another tree's",
      async (world: TestWorld) => {
        const fileId = randomUUID()
        await addFile(table, world.otherTree.treeId, { fileId, size: 30_000, format: 'jpeg' })
        return { fileId }
      },
    ],
    [
      'is another person’s',
      async (world: TestWorld) => {
        const main = await newMain(world)
        await addPerson(world, main)
        return main
      },
    ],
  ])('refuses one whose file %s, and changes nothing', async (_, make) => {
    const world = await seedWorld(table)
    const ada = await addPerson(world)
    const mainPhoto = { size: 30_000, mediaId: randomUUID(), ...(await make(world)) }
    const response = await post(world, { changes: [update({ ...ada, mainPhoto })] })
    expect(await conflictsOf(response)).toEqual([
      { type: 'person', id: ada.id, reason: 'file_missing' },
    ])
    expect(await personIn(world, ada.id)).toEqual({ ...ada, version: 1 })
  })

  it('gives the second of two editors a conflict, and leaves their file to go', async () => {
    const world = await seedWorld(table)
    const ada = await addPerson(world)
    const [first, second] = [await newMain(world), await newMain(world)]
    await change(world, { changes: [update({ ...ada, mainPhoto: first })] })
    const response = await post(world, { changes: [update({ ...ada, mainPhoto: second })] })
    expect(await conflictsOf(response)).toEqual([
      { type: 'person', id: ada.id, reason: 'changed', currentVersion: 2 },
    ])
    expect(await fileIn(world, first)).toEqual(IN_USE)
    expect(await fileIn(world, second)).toEqual({ exists: true, days: 1 })
  })
})

describe('changing, removing and deleting', () => {
  it('keeps the old file for 30 days when one is replaced or removed', async () => {
    const world = await seedWorld(table)
    const [first, second] = [await newMain(world), await newMain(world)]
    const ada = await addPerson(world, first)

    await change(world, { changes: [update({ ...ada, mainPhoto: second })] })
    expect(await fileIn(world, first)).toEqual(GOES_IN_30_DAYS)
    expect(await fileIn(world, second)).toEqual(IN_USE)

    const without = { id: ada.id, sex: ada.sex, names: ada.names }
    await change(world, { changes: [update(without, 2)] })
    expect(await fileIn(world, second)).toEqual(GOES_IN_30_DAYS)
  })

  it('stays when the photo it came from is deleted', async () => {
    const world = await seedWorld(table)
    const photo = newPhoto()
    await addFile(table, world.tree.treeId, photo)
    await change(world, { changes: [{ action: 'create', type: 'media', record: photo }] })
    const main = { ...(await newMain(world)), mediaId: photo.id }
    const ada = await addPerson(world, main)
    await change(world, { changes: [update({ ...ada, media: [photo.id] })] })

    await change(world, {
      changes: [{ action: 'delete', type: 'media', id: photo.id, version: 1 }],
    })
    const after = await personIn(world, ada.id)
    expect(after.media).toBeUndefined()
    expect(after.mainPhoto).toEqual(main)
    expect(await fileIn(world, main)).toEqual(IN_USE)
  })

  it('goes with its person, and comes back with them', async () => {
    const world = await seedWorld(table)
    const main = await newMain(world)
    const ada = await addPerson(world, main)
    const entryId = await change(world, { changes: [remove(ada.id)] })
    expect(await fileIn(world, main)).toEqual(GOES_IN_30_DAYS)

    await change(world, await undoOf(world, entryId))
    expect((await personIn(world, ada.id)).mainPhoto).toEqual(main)
    expect(await fileIn(world, main)).toEqual(IN_USE)
  })

  it('no longer stops a person coming back once its file has gone', async () => {
    const world = await seedWorld(table)
    const main = await newMain(world)
    const ada = await addPerson(world, main)
    const undo = await undoOf(world, await change(world, { changes: [remove(ada.id)] }))
    // As if 30 days had passed.
    await addFile(table, world.tree.treeId, { ...main, format: 'jpeg' }, -60)

    const conflicts = (await conflictsOf(await post(world, undo))) ?? []
    expect(conflicts).toEqual([{ type: 'person', id: ada.id, reason: 'file_missing' }])
    const without = withoutLostMainPhotos(undo, conflicts)
    if (!without) throw new Error('Nothing to try instead')
    await change(world, without)
    expect(await personIn(world, ada.id)).toMatchObject({ names: ada.names })
    expect(await personIn(world, ada.id)).not.toHaveProperty('mainPhoto')
  })
})

describe('merging two people', () => {
  async function merge(world: TestWorld, keptMain?: Main, mergedMain?: Main) {
    const ada = await addPerson(world, keptMain)
    const again = await addPerson(world, mergedMain)
    const request = mergeRequest({
      kept: await personIn(world, ada.id),
      merged: await personIn(world, again.id),
      families: [],
    })
    if (!request.ok) throw new Error(`Can't merge: ${request.reason}`)
    return { ada, again, entryId: await change(world, request.request) }
  }

  it("keeps the kept person's, and the other's file for 30 days", async () => {
    const world = await seedWorld(table)
    const [own, theirs] = [await newMain(world), await newMain(world)]
    const { ada } = await merge(world, own, theirs)
    expect((await personIn(world, ada.id)).mainPhoto).toEqual(own)
    expect(await fileIn(world, own)).toEqual(IN_USE)
    expect(await fileIn(world, theirs)).toEqual(GOES_IN_30_DAYS)
  })

  it("takes the other's when they have none, and gives it back when undone", async () => {
    const world = await seedWorld(table)
    const theirs = await newMain(world)
    const { ada, again, entryId } = await merge(world, undefined, theirs)
    expect((await personIn(world, ada.id)).mainPhoto).toEqual(theirs)
    expect(await fileIn(world, theirs)).toEqual(IN_USE)

    await change(world, await undoOf(world, entryId))
    expect(await personIn(world, ada.id)).not.toHaveProperty('mainPhoto')
    expect((await personIn(world, again.id)).mainPhoto).toEqual(theirs)
    expect(await fileIn(world, theirs)).toEqual(IN_USE)
  })
})
