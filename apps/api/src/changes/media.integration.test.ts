import { randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  changesResponseSchema,
  historyEntryDetailSchema,
  historyPageSchema,
  undoRequest,
  type Media,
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

// Photos and documents through the changes endpoint (ADR 0015, #233). Files are put in the
// table as if checked, until upload routes exist (#235). Made-up records only (CLAUDE.md).

const table = await createTestTable({ stream: true })
afterAll(() => table.drop())

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const history = createDynamoHistoryRepository(table.asRole('history'))
const stream = await openLocalStream(table)

function newPerson(media?: string[]): Unversioned<Person> {
  return {
    id: randomUUID(),
    sex: 'female',
    names: [{ given: 'Ada', surname: 'Newcombe' }],
    ...(media && { media }),
  }
}

function post(world: TestWorld, changes: unknown[], caller: Caller = 'editor', about?: unknown) {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/changes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ changes, ...(about !== undefined && { about }) }),
  })
}

async function ok(response: Response) {
  expect(response.status).toBe(200)
  return changesResponseSchema.parse(await response.json())
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

const create = (type: string, record: object) => ({ action: 'create', type, record })
const update = (type: string, record: object, version = 1) => ({
  action: 'update',
  type,
  version,
  record,
})
const remove = (type: string, id: string, version = 1) => ({ action: 'delete', type, id, version })

/** A photo in the tree, with its file, linked to nothing. */
async function addPhoto(world: TestWorld, details: Partial<Media> = {}) {
  const photo = newPhoto(details)
  await addFile(table, world.tree.treeId, photo)
  await ok(await post(world, [create('media', photo)]))
  return photo
}

const personIn = (world: TestWorld, id: string) => records.get(world.tree.treeId, 'person', id)
const mediaIn = (world: TestWorld, id: string) => records.get(world.tree.treeId, 'media', id)
const fileIn = (world: TestWorld, { fileId }: { fileId: string }) =>
  fileState(table, world.tree.treeId, fileId)

describe('who may add photos', () => {
  it.each(accessCases('editor'))('a %s gets %i', async (caller, status) => {
    const world = await seedWorld(table)
    const photo = newPhoto()
    await addFile(table, world.tree.treeId, photo)
    const response = await post(world, [create('media', photo)], caller)
    expect(response.status).toBe(status)
    expect((await mediaIn(world, photo.id)) === undefined).toBe(status !== 200)
    // Refused, its file still goes in a day.
    expect((await fileIn(world, photo)).days).toBe(status === 200 ? undefined : 1)
  })
})

describe('adding, editing and linking', () => {
  it('adds a photo and links it to a person, family and source in one change', async () => {
    const world = await seedWorld(table)
    const photo = newPhoto({ title: 'The mill' })
    await addFile(table, world.tree.treeId, photo)
    const ada = newPerson([photo.id])
    const union = { id: randomUUID(), partners: [ada.id], children: [], media: [photo.id] }
    const register = { id: randomUUID(), title: 'Register', media: [photo.id] }

    const result = await ok(
      await post(world, [
        create('media', photo),
        create('person', ada),
        create('family', union),
        create('source', register),
      ]),
    )

    expect(result.treeVersion).toBe(1)
    expect(result.records[0]).toEqual({ type: 'media', id: photo.id, version: 1 })
    expect(await mediaIn(world, photo.id)).toEqual({ ...photo, version: 1 })
    expect((await personIn(world, ada.id))?.media).toEqual([photo.id])
    expect(await fileIn(world, photo)).toEqual({ exists: true })
  })

  it('edits its details, and gives the second of two editors a conflict', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    await ok(await post(world, [update('media', { ...photo, title: 'First' })]))

    const second = await post(world, [update('media', { ...photo, title: 'Second' })])
    expect(await errorOf(second, 409)).toEqual({
      error: 'conflict',
      conflicts: [{ type: 'media', id: photo.id, reason: 'changed', currentVersion: 2 }],
    })
    expect((await mediaIn(world, photo.id))?.title).toBe('First')
    expect(await fileIn(world, photo)).toEqual({ exists: true })
  })

  it('links a photo already there to more people, and unlinks it, without changing it', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    const ada = newPerson()
    await ok(await post(world, [create('person', ada)]))

    await ok(await post(world, [update('person', { ...ada, media: [photo.id] })]))
    expect((await personIn(world, ada.id))?.media).toEqual([photo.id])

    await ok(await post(world, [update('person', ada, 2)]))
    expect((await personIn(world, ada.id))?.media).toBeUndefined()
    expect((await mediaIn(world, photo.id))?.version).toBe(1)
    expect(await fileIn(world, photo)).toEqual({ exists: true })
  })

  it('allows 50 links to one photo, and refuses the next', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    await records.putMany(
      world.tree.treeId,
      Array.from({ length: 49 }, () => ({
        type: 'person' as const,
        record: newPerson([photo.id]),
      })),
    )
    await ok(await post(world, [create('person', newPerson([photo.id]))]))

    const error = await errorOf(await post(world, [create('person', newPerson([photo.id]))]), 400)
    expect(error).toEqual({
      error: 'invalid_reference',
      issues: [{ path: ['changes', 0, 'record', 'media', 0], code: 'too_many_links' }],
    })
  })

  it('never passes 50 when several editors link the same photo at once', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    await records.putMany(
      world.tree.treeId,
      Array.from({ length: 49 }, () => ({
        type: 'person' as const,
        record: newPerson([photo.id]),
      })),
    )
    const responses = await Promise.all(
      Array.from({ length: 4 }, () => post(world, [create('person', newPerson([photo.id]))])),
    )
    expect(responses.filter((response) => response.status === 200)).toHaveLength(1)
    expect(await records.list(world.tree.treeId, 'person')).toHaveLength(50)
  })
})

describe('files a photo may use', () => {
  it.each([
    ['was never checked', () => Promise.resolve()],
    [
      "is another tree's",
      (world: TestWorld, photo: Unversioned<Media>) =>
        addFile(table, world.otherTree.treeId, photo),
    ],
    [
      'has passed its time, though DynamoDB has yet to delete it',
      (world: TestWorld, photo: Unversioned<Media>) =>
        addFile(table, world.tree.treeId, photo, -60),
    ],
    [
      'is another format than the photo says',
      (world: TestWorld, photo: Unversioned<Media>) =>
        addFile(table, world.tree.treeId, { ...photo, format: 'png' }),
    ],
    [
      'is another size than the photo says',
      (world: TestWorld, photo: Unversioned<Media>) =>
        addFile(table, world.tree.treeId, { ...photo, size: 2_000 }),
    ],
  ])('refuses one whose file %s, and writes nothing', async (_, prepare) => {
    const world = await seedWorld(table)
    const photo = newPhoto()
    await prepare(world, photo)
    const ada = newPerson([photo.id])

    const response = await post(world, [create('media', photo), create('person', ada)])
    expect(await errorOf(response, 409)).toEqual({
      error: 'conflict',
      conflicts: [{ type: 'media', id: photo.id, reason: 'file_missing' }],
    })
    expect(await personIn(world, ada.id)).toBeUndefined()
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(0)
  })

  it('refuses a file another photo is using, so deleting one never takes it from the other', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    const response = await post(world, [create('media', newPhoto({ fileId: photo.fileId }))])
    expect((await errorOf(response, 409)).conflicts).toMatchObject([{ reason: 'file_missing' }])
    expect(await fileIn(world, photo)).toEqual({ exists: true })
  })

  it('refuses to change the file of a photo', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    const other = newPhoto()
    await addFile(table, world.tree.treeId, other)
    const response = await post(world, [update('media', { ...photo, fileId: other.fileId })])
    expect(await errorOf(response, 400)).toEqual({
      error: 'invalid_reference',
      issues: [{ path: ['changes', 0, 'record', 'fileId'], code: 'file_changed' }],
    })
  })
})

describe('links to photos that are not there', () => {
  it.each(['person', 'family', 'source'] as const)(
    "refuses a %s linked to another tree's photo, or none",
    async (type) => {
      const world = await seedWorld(table)
      const theirs = newPhoto()
      await records.putMany(world.otherTree.treeId, [{ type: 'media', record: theirs }])
      const content = {
        person: newPerson(),
        family: { id: randomUUID(), partners: [], children: [] },
        source: { id: randomUUID(), title: 'Register' },
      }[type]

      for (const id of [theirs.id, randomUUID()]) {
        const response = await post(world, [create(type, { ...content, media: [id] })])
        expect(await errorOf(response, 409)).toEqual({
          error: 'conflict',
          conflicts: [{ type: 'media', id, reason: 'missing' }],
        })
      }
      expect(await records.getTreeVersion(world.tree.treeId)).toBe(0)
    },
  )

  it("can't edit or delete another tree's photo", async () => {
    const world = await seedWorld(table)
    const theirs = newPhoto()
    await records.putMany(world.otherTree.treeId, [{ type: 'media', record: theirs }])
    for (const change of [update('media', theirs), remove('media', theirs.id)]) {
      expect((await post(world, [change], 'owner')).status).toBe(409)
    }
    expect(await records.get(world.otherTree.treeId, 'media', theirs.id)).toBeDefined()
  })
})

describe('deleting', () => {
  it('takes a photo off everything it was linked to, and keeps its file for 30 days', async () => {
    const world = await seedWorld(table)
    const [gone, kept] = [await addPhoto(world), await addPhoto(world)]
    const ada = newPerson([gone.id, kept.id])
    const union = { id: randomUUID(), partners: [ada.id], children: [], media: [gone.id] }
    const register = { id: randomUUID(), title: 'Register', media: [gone.id] }
    await ok(
      await post(world, [
        create('person', ada),
        create('family', union),
        create('source', register),
      ]),
    )

    const result = await ok(await post(world, [remove('media', gone.id)]))

    expect(result.records).toHaveLength(4)
    expect(await mediaIn(world, gone.id)).toBeUndefined()
    expect((await personIn(world, ada.id))?.media).toEqual([kept.id])
    expect(await records.get(world.tree.treeId, 'family', union.id)).not.toHaveProperty('media')
    expect(await records.get(world.tree.treeId, 'source', register.id)).not.toHaveProperty('media')
    expect(await fileIn(world, gone)).toEqual({ exists: true, days: 30 })
    expect(await fileIn(world, kept)).toEqual({ exists: true })
  })

  it('deletes a photo with 50 links in one change', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    await records.putMany(
      world.tree.treeId,
      Array.from({ length: 50 }, () => ({
        type: 'person' as const,
        record: newPerson([photo.id]),
      })),
    )
    await ok(await post(world, [remove('media', photo.id)]))
    const people = await records.list(world.tree.treeId, 'person')
    expect(people.every(({ media }) => media === undefined)).toBe(true)
  })

  it('leaves no link behind when a photo is deleted while someone links it', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    const ada = newPerson([photo.id])
    await Promise.all([
      post(world, [remove('media', photo.id)]),
      post(world, [create('person', ada)]),
    ])
    const stillThere = (await mediaIn(world, photo.id)) !== undefined
    const linked = ((await personIn(world, ada.id))?.media ?? []).length > 0
    expect(linked && !stillThere).toBe(false)
  })

  it('deletes a person with 500 photos in one change, and none of the photos', async () => {
    const world = await seedWorld(table)
    const photos = Array.from({ length: 500 }, () => newPhoto())
    const ada = newPerson(photos.map(({ id }) => id))
    await records.putMany(world.tree.treeId, [
      ...photos.map((record) => ({ type: 'media' as const, record })),
      { type: 'person', record: ada },
    ])

    const result = await ok(await post(world, [remove('person', ada.id)]))
    expect(result.records).toEqual([{ type: 'person', id: ada.id, deleted: true }])
    expect(await records.list(world.tree.treeId, 'media')).toHaveLength(500)

    // And puts them back, links and all, as undoing it does.
    await ok(await post(world, [{ ...create('person', ada), deletedVersion: 1 }]))
    expect((await personIn(world, ada.id))?.media).toHaveLength(500)
  })
})

describe('the history', () => {
  /** Saves copies as the history function would, then reads the entry. */
  async function detailOf(world: TestWorld, entryId = '') {
    await saveCopies(history, await stream.drain())
    const path = `/api/trees/${world.tree.treeId}/history/${entryId}`
    const response = await callAs(app, world, 'viewer', path)
    expect(response.status).toBe(200)
    return historyEntryDetailSchema.parse(await response.json())
  }

  async function deleteLinkedPhoto(world: TestWorld) {
    const photo = await addPhoto(world, { title: 'The mill' })
    const ada = newPerson([photo.id])
    await ok(await post(world, [create('person', ada)]))
    const { entryId } = await ok(await post(world, [remove('media', photo.id)]))
    const detail = await detailOf(world, entryId)
    const undo = undoRequest(detail)
    if (!undo.ok) throw new Error(`Can't undo: ${undo.reason}`)
    return { photo, ada, detail, undo: undo.request }
  }

  it('records each change to a photo, with copies before and after', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    const titled = { ...photo, title: 'The mill' }
    const { entryId } = await ok(await post(world, [update('media', titled)]))

    const detail = await detailOf(world, entryId)
    expect(detail).toMatchObject({
      kind: 'edit',
      records: [{ type: 'media', id: photo.id, action: 'update', version: 2 }],
    })
    expect(detail.copies).toEqual([
      {
        type: 'media',
        id: photo.id,
        before: { ...photo, version: 1 },
        after: { ...titled, version: 2 },
      },
    ])
  })

  it('undoes a deletion: the photo, its links and its file are back', async () => {
    const world = await seedWorld(table)
    const { photo, ada, detail, undo } = await deleteLinkedPhoto(world)
    expect(detail).toMatchObject({ records: [{ type: 'media' }, { type: 'person' }] })

    await ok(await post(world, undo.changes, 'editor', undo.about))
    expect(await mediaIn(world, photo.id)).toEqual({ ...photo, version: 2 })
    expect((await personIn(world, ada.id))?.media).toEqual([photo.id])
    expect(await fileIn(world, photo)).toEqual({ exists: true })
  })

  it('refuses to undo it once its file has gone', async () => {
    const world = await seedWorld(table)
    const { photo, undo } = await deleteLinkedPhoto(world)
    // As if 30 days had passed.
    await addFile(table, world.tree.treeId, photo, -60)

    const response = await post(world, undo.changes, 'editor', undo.about)
    expect((await errorOf(response, 409)).conflicts).toEqual([
      { type: 'media', id: photo.id, reason: 'file_missing' },
    ])
    expect(await mediaIn(world, photo.id)).toBeUndefined()
  })

  // For the lists of changes, which read no copies (#243).
  it('says in its lists what happened to each photo, by ID', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world, { title: 'The mill' })
    const { id, fileId, format } = photo
    const ada = newPerson()
    const union = { id: randomUUID(), partners: [ada.id], children: [], media: [id] }
    const register = { id: randomUUID(), title: 'Register' }
    await ok(
      await post(world, [
        create('person', ada),
        create('family', { ...union, media: [] }),
        create('source', register),
      ]),
    )
    await ok(await post(world, [update('media', { ...photo, title: 'The old mill' })]))
    await ok(await post(world, [update('person', { ...ada, media: [id] })]))
    await ok(await post(world, [update('family', union)]))
    await ok(await post(world, [update('source', { ...register, media: [id] })]))
    await ok(await post(world, [update('person', ada, 2)]))
    await ok(await post(world, [update('family', { ...union, media: [] }, 2)]))
    await ok(await post(world, [update('source', register, 2)]))
    await ok(await post(world, [remove('media', id, 2)]))

    const response = await callAs(app, world, 'viewer', `/api/trees/${world.tree.treeId}/history`)
    const text = await response.text()
    const { entries } = historyPageSchema.parse(JSON.parse(text))
    const said = entries.map((entry) => entry.kind === 'edit' && entry.media)
    expect(said).toEqual([
      [{ id, change: 'deleted', fileId, format }],
      [{ id, change: 'unlinked', fileId, format }],
      [{ id, change: 'unlinked', fileId, format }],
      [{ id, change: 'unlinked', fileId, format }],
      [{ id, change: 'linked', fileId, format }],
      [{ id, change: 'linked', fileId, format }],
      [{ id, change: 'linked', fileId, format }],
      [{ id, change: 'edited', fileId, format }],
      // Adding the three records changed no photo.
      undefined,
      [{ id, change: 'added', fileId, format }],
    ])
    expect(text).not.toContain('mill')
  })
})
