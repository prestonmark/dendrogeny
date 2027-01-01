import { randomUUID } from 'node:crypto'
import { S3Client } from '@aws-sdk/client-s3'
import {
  changesResponseSchema,
  historyEntryDetailSchema,
  meSchema,
  mergeRequest,
  startedCloneSchema,
  undoRequest,
  type ChangesRequest,
  type Media,
  type Person,
} from '@dendrogeny/domain'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { handleStreamEvent } from '../history/save.ts'
import { createLocalApp, LOCAL_MEDIA_BUCKET } from '../local/app.ts'
import { localBucketClient, type LocalBucketFiles } from '../local/bucket.ts'
import { openLocalStream } from '../local/stream.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import type { Unversioned } from '../records/repository.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import {
  expireFile,
  fileState,
  keptKey,
  newPhoto,
  storeFile,
  storedVersions,
} from '../testing/files.ts'
import { createDynamoFileRepository } from './dynamodb.ts'
import { createS3MediaStorage } from './storage.ts'

// How long files live (ADR 0015, #236): as long as their items in the table, whose stream the
// history function reads. Everything goes through the API and that function, each with its own
// role, on DynamoDB Local's own stream. Made-up records only (CLAUDE.md).

const table = await createTestTable({ stream: true })
const stream = await openLocalStream(table)
afterAll(async () => {
  stream.close()
  await table.drop()
})
beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const ALL = ['original', 'preview', 'small']
const mediaFiles: LocalBucketFiles = new Map()
const app = createLocalApp(table, { mediaFiles })
const records = createDynamoRecordRepository(table)

const signer = new S3Client({
  region: 'us-east-2',
  credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
})
const historyFunction = {
  copies: createDynamoHistoryRepository(table.asRole('history')),
  files: createS3MediaStorage({
    client: table.s3AsRole(localBucketClient(signer, mediaFiles), 'history'),
    bucket: LOCAL_MEDIA_BUCKET,
  }),
}

/** Gives the history function everything written since it last ran, as Lambda does. */
async function runHistoryFunction() {
  const batch = { Records: await stream.drain() }
  expect(await handleStreamEvent(historyFunction, batch)).toEqual({ batchItemFailures: [] })
  return batch
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

async function change(world: TestWorld, body: ChangesRequest) {
  const path = `/api/trees/${world.tree.treeId}/changes`
  const response = await callAs(app, world, 'editor', path, json(body))
  expect(response.status).toBe(200)
  return changesResponseSchema.parse(await response.json()).entryId ?? ''
}

const newPerson = (media: string[] = []): Unversioned<Person> => ({
  id: randomUUID(),
  sex: 'female',
  names: [{ given: 'Ada', surname: 'Fernsby' }],
  ...(media.length > 0 && { media }),
})

/** A photo in the tree, with its file. */
async function addPhoto(world: TestWorld, details: Partial<Media> = {}) {
  const photo = newPhoto(details)
  await storeFile(table, mediaFiles, world.tree.treeId, photo)
  await change(world, { changes: [{ action: 'create', type: 'media', record: photo }] })
  return photo
}

const deletePhoto = (world: TestWorld, { id }: { id: string }) =>
  change(world, { changes: [{ action: 'delete', type: 'media', id, version: 1 }] })

const stored = (world: TestWorld, { fileId }: { fileId: string }, treeId = world.tree.treeId) =>
  storedVersions(mediaFiles, treeId, fileId)

/** Clears or deletes a tree as its owner, which the local server does within the request. */
async function empty(world: TestWorld, treeId: string, how: 'clear' | 'delete') {
  const me = meSchema.parse(await (await callAs(app, world, 'owner', '/api/me')).json())
  const confirm = me.trees.find((tree) => tree.treeId === treeId)?.name
  const path = `/api/trees/${treeId}/${how === 'clear' ? 'clears' : 'deletions'}`
  const response = await callAs(app, world, 'owner', path, json({ confirm }))
  expect(response.status).toBe(202)
  expect(await response.json()).toMatchObject({ state: 'done' })
}

describe('a file that goes', () => {
  it('is deleted with its smaller versions once its time is up, and no other is', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const [unused, other] = [newPhoto(), newPhoto()]
    await storeFile(table, mediaFiles, treeId, unused)
    await storeFile(table, mediaFiles, treeId, other)
    // The same ID in another tree is another file.
    await storeFile(table, mediaFiles, world.otherTree.treeId, unused)

    await expireFile(table, treeId, unused.fileId)
    await runHistoryFunction()
    expect(stored(world, unused)).toEqual([])
    expect(stored(world, other)).toEqual(ALL)
    expect(stored(world, unused, world.otherTree.treeId)).toEqual(ALL)
  })

  it('may be reported twice', async () => {
    const world = await seedWorld(table)
    const photo = newPhoto()
    await storeFile(table, mediaFiles, world.tree.treeId, photo)
    await expireFile(table, world.tree.treeId, photo.fileId)
    const batch = await runHistoryFunction()
    expect(await handleStreamEvent(historyFunction, batch)).toEqual({ batchItemFailures: [] })
    expect(stored(world, photo)).toEqual([])
  })

  it('is tried again when storage fails, until it is deleted', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const world = await seedWorld(table)
    const photo = newPhoto()
    await storeFile(table, mediaFiles, world.tree.treeId, photo)
    await runHistoryFunction()
    await expireFile(table, world.tree.treeId, photo.fileId)
    const Records = await stream.drain()

    const files = { deleteFiles: () => Promise.reject(new Error('Storage is down')) }
    const { batchItemFailures } = await handleStreamEvent(
      { ...historyFunction, files },
      { Records },
    )
    expect(batchItemFailures).toEqual([{ itemIdentifier: Records.at(-1)?.dynamodb.SequenceNumber }])
    expect(stored(world, photo)).toEqual(ALL)

    expect(await handleStreamEvent(historyFunction, { Records })).toEqual({ batchItemFailures: [] })
    expect(stored(world, photo)).toEqual([])
  })
})

describe('a deleted photo', () => {
  it('keeps its file for 30 days, then loses it', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const photo = await addPhoto(world)
    await deletePhoto(world, photo)
    await runHistoryFunction()
    expect(await fileState(table, treeId, photo.fileId)).toEqual({ exists: true, days: 30 })
    expect(stored(world, photo)).toEqual(ALL)

    await expireFile(table, treeId, photo.fileId)
    await runHistoryFunction()
    expect(stored(world, photo)).toEqual([])
  })

  it('keeps its file for good once the photo is put back', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const photo = await addPhoto(world)
    const entryId = await deletePhoto(world, photo)
    await runHistoryFunction()

    const path = `/api/trees/${treeId}/history/${entryId}`
    const response = await callAs(app, world, 'viewer', path)
    const undo = undoRequest(historyEntryDetailSchema.parse(await response.json()))
    if (!undo.ok) throw new Error(`Can't undo: ${undo.reason}`)
    await change(world, undo.request)
    await runHistoryFunction()
    expect(await fileState(table, treeId, photo.fileId)).toEqual({ exists: true })
    expect(stored(world, photo)).toEqual(ALL)
  })
})

// An owner removing what the history kept, for a request to remove someone's details (#211, #243).
describe("removing a record's history", () => {
  async function removeHistory(world: TestWorld, of: string, caller: Caller = 'owner') {
    const path = `/api/trees/${world.tree.treeId}/${of}/history`
    return (await callAs(app, world, caller, path, { method: 'DELETE' })).status
  }

  it('deletes the file of a deleted photo at once, and no other', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const [photo, other] = [await addPhoto(world), await addPhoto(world)]
    await deletePhoto(world, photo)
    await deletePhoto(world, other)
    await runHistoryFunction()

    expect(await removeHistory(world, `media/${photo.id}`)).toBe(204)
    expect(await fileState(table, treeId, photo.fileId)).toEqual({ exists: false })
    expect(await fileState(table, treeId, other.fileId)).toEqual({ exists: true, days: 30 })
    await runHistoryFunction()
    expect(stored(world, photo)).toEqual([])
    expect(stored(world, other)).toEqual(ALL)
  })

  it('does so even before the history function has saved its copies', async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    await deletePhoto(world, photo)
    expect(await removeHistory(world, `media/${photo.id}`)).toBe(204)
    await runHistoryFunction()
    expect(stored(world, photo)).toEqual([])
  })

  it('leaves the file of a photo in the tree, or back in it, alone', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const [kept, back] = [await addPhoto(world), await addPhoto(world)]
    await deletePhoto(world, back)
    await change(world, {
      changes: [{ action: 'create', type: 'media', deletedVersion: 1, record: back }],
    })
    await runHistoryFunction()
    for (const photo of [kept, back]) {
      expect(await removeHistory(world, `media/${photo.id}`)).toBe(204)
      expect(await fileState(table, treeId, photo.fileId)).toEqual({ exists: true })
    }
    await runHistoryFunction()
    expect(stored(world, kept)).toEqual(ALL)
    expect(stored(world, back)).toEqual(ALL)
  })

  it("deletes a person's earlier main photos, and not the one they have", async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const [first, second] = [newPhoto(), newPhoto()]
    await storeFile(table, mediaFiles, treeId, first)
    await storeFile(table, mediaFiles, treeId, second)
    const ada = newPerson()
    const withMain = ({ id, fileId, size }: Media | typeof first) => ({
      ...ada,
      mainPhoto: { fileId, size, mediaId: id },
    })
    await change(world, {
      changes: [{ action: 'create', type: 'person', record: withMain(first) }],
    })
    await change(world, {
      changes: [{ action: 'update', type: 'person', version: 1, record: withMain(second) }],
    })
    await runHistoryFunction()

    expect(await removeHistory(world, `people/${ada.id}`)).toBe(204)
    await runHistoryFunction()
    expect(stored(world, first)).toEqual([])
    expect(stored(world, second)).toEqual(ALL)
    expect(await fileState(table, treeId, second.fileId)).toEqual({ exists: true })
  })

  it.each(accessCases('owner', 204))('a %s gets %i', async (caller, status) => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    await deletePhoto(world, photo)
    await runHistoryFunction()
    expect(await removeHistory(world, `media/${photo.id}`, caller)).toBe(status)
    const { exists } = await fileState(table, world.tree.treeId, photo.fileId)
    expect(exists).toBe(status !== 204)
  })

  it("never reaches another tree's file, even under the same IDs", async () => {
    const world = await seedWorld(table)
    const photo = await addPhoto(world)
    await storeFile(table, mediaFiles, world.otherTree.treeId, photo)
    await deletePhoto(world, photo)
    await runHistoryFunction()
    expect(await removeHistory(world, `media/${photo.id}`)).toBe(204)
    await runHistoryFunction()
    expect(stored(world, photo)).toEqual([])
    expect(stored(world, photo, world.otherTree.treeId)).toEqual(ALL)
  })
})

describe.each(['clear', 'delete'] as const)('a tree the owner chooses to %s', (how) => {
  it('loses its photos and documents, then every file, and other trees lose none', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const inUse = await addPhoto(world)
    const document = await addPhoto(world, {
      format: 'pdf',
      width: undefined,
      height: undefined,
    })
    const deleted = await addPhoto(world)
    await deletePhoto(world, deleted)
    const unused = newPhoto()
    await storeFile(table, mediaFiles, treeId, unused)
    const theirs = newPhoto()
    await storeFile(table, mediaFiles, world.otherTree.treeId, theirs)

    // An owner needs a tree left to delete one, so they have another (ADR 0011).
    if (how === 'delete') {
      const made = await callAs(app, world, 'owner', '/api/trees', json({ name: 'Another' }))
      expect(made.status).toBe(201)
    }
    await empty(world, treeId, how)
    expect(await records.list(treeId, 'media')).toEqual([])
    for (const file of [inUse, document, deleted, unused]) {
      expect(await fileState(table, treeId, file.fileId)).toEqual({ exists: false })
    }

    await runHistoryFunction()
    expect([...mediaFiles.keys()].filter((key) => key.includes(treeId))).toEqual([])
    expect(stored(world, theirs, world.otherTree.treeId)).toEqual(ALL)
  })
})

describe('a clone', () => {
  /** Clones the world's tree for its owner, within the request, and gives the new tree's ID. */
  async function clone(world: TestWorld) {
    const path = `/api/trees/${world.tree.treeId}/clones`
    const response = await callAs(app, world, 'owner', path, json({ name: 'A copy' }))
    expect(response.status).toBe(202)
    const { tree, clone: job } = startedCloneSchema.parse(await response.json())
    expect(job.state).toBe('done')
    return tree.treeId
  }

  async function linkedPhoto() {
    const world = await seedWorld(table)
    const photo = await addPhoto(world, { title: 'The mill' })
    const ada = newPerson([photo.id])
    await change(world, { changes: [{ action: 'create', type: 'person', record: ada }] })
    return { world, photo, ada }
  }

  it('has the photos, their links and their files, under the same IDs', async () => {
    const { world, photo, ada } = await linkedPhoto()
    const document = await addPhoto(world, {
      format: 'pdf',
      width: undefined,
      height: undefined,
    })
    const copy = await clone(world)

    expect(await records.get(copy, 'media', photo.id)).toEqual({ ...photo, version: 1 })
    expect((await records.get(copy, 'person', ada.id))?.media).toEqual([photo.id])
    for (const version of ['original', 'preview', 'small'] as const) {
      expect(mediaFiles.get(keptKey(copy, photo.fileId, version))).toEqual(
        mediaFiles.get(keptKey(world.tree.treeId, photo.fileId, version)),
      )
    }
    expect(stored(world, document, copy)).toEqual(['original'])
    // In use from the start, and counted towards what the new tree holds.
    expect(await fileState(table, copy, photo.fileId)).toEqual({ exists: true })
    expect(await createDynamoFileRepository(table).totalBytes(copy, new Date())).toBe(
      photo.size + document.size,
    )
  })

  it("has each person's main photo, with a file of its own (#240)", async () => {
    const world = await seedWorld(table)
    const face = newPhoto()
    await storeFile(table, mediaFiles, world.tree.treeId, face)
    const ada = {
      ...newPerson(),
      mainPhoto: { fileId: face.fileId, size: face.size, mediaId: face.id },
    }
    await change(world, { changes: [{ action: 'create', type: 'person', record: ada }] })
    const copy = await clone(world)
    expect((await records.get(copy, 'person', ada.id))?.mainPhoto).toEqual(ada.mainPhoto)
    expect(stored(world, face, copy)).toEqual(ALL)
    expect(await fileState(table, copy, face.fileId)).toEqual({ exists: true })
  })

  it("leaves out files no photo uses, which its own history can't put back", async () => {
    const { world, photo } = await linkedPhoto()
    const deleted = await addPhoto(world)
    await deletePhoto(world, deleted)
    const unused = newPhoto()
    await storeFile(table, mediaFiles, world.tree.treeId, unused)
    const copy = await clone(world)
    expect(stored(world, photo, copy)).toEqual(ALL)
    for (const file of [deleted, unused]) {
      expect(stored(world, file, copy)).toEqual([])
      expect(await fileState(table, copy, file.fileId)).toEqual({ exists: false })
    }
  })

  it.each(['the original', 'the clone'])(
    'has files of its own when %s is deleted',
    async (which) => {
      const { world, photo } = await linkedPhoto()
      const copy = await clone(world)
      const [gone, kept] =
        which === 'the clone' ? [copy, world.tree.treeId] : [world.tree.treeId, copy]
      await empty(world, gone, 'delete')
      await runHistoryFunction()
      expect(stored(world, photo, gone)).toEqual([])
      expect(stored(world, photo, kept)).toEqual(ALL)
      expect(await fileState(table, kept, photo.fileId)).toEqual({ exists: true })
    },
  )
})

describe('merging two people', () => {
  it("keeps both people's photos, once each, and their files", async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const [mill, both, bridge] = [
      await addPhoto(world),
      await addPhoto(world),
      await addPhoto(world),
    ]
    const ada = newPerson([mill.id, both.id])
    const again = newPerson([both.id, bridge.id])
    await change(world, {
      changes: [ada, again].map((record) => ({ action: 'create', type: 'person', record })),
    })
    const [kept, merged] = await Promise.all(
      [ada, again].map(({ id }) => records.get(treeId, 'person', id)),
    )
    if (!kept || !merged) throw new Error('Nobody to merge')
    const merge = mergeRequest({ kept, merged, families: [] })
    if (!merge.ok) throw new Error(`Can't merge: ${merge.reason}`)
    await change(world, merge.request)
    await runHistoryFunction()

    expect((await records.get(treeId, 'person', ada.id))?.media).toEqual([
      mill.id,
      both.id,
      bridge.id,
    ])
    for (const photo of [mill, both, bridge]) expect(stored(world, photo)).toEqual(ALL)
  })
})
