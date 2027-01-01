import { randomUUID } from 'node:crypto'
import { S3Client } from '@aws-sdk/client-s3'
import { QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import type { RecordType } from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createDynamoDistinctRepository } from '../duplicates/dynamodb.ts'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { createDynamoLinkRepository } from '../links/dynamodb.ts'
import { LOCAL_MEDIA_BUCKET } from '../local/app.ts'
import { localBucketClient, type LocalBucketFiles } from '../local/bucket.ts'
import { createDynamoFileRepository } from '../media/dynamodb.ts'
import { createS3MediaStorage, type MediaStorage } from '../media/storage.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import type { RecordRepository } from '../records/repository.ts'
import { createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { expireFile, fileState, newPhoto, storedVersions, storeFile } from '../testing/files.ts'
import { importSampleFamily } from '../testing/sample.ts'
import { createDynamoCloneRepository } from './dynamodb.ts'
import { runClone } from './run.ts'
import { CLONE_STOP_SECONDS, CLONE_TIMEOUT_SECONDS } from './state.ts'

// The clone job (#199, ADR 0014): a consistent copy of one tree's records in a new tree.

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const records = createDynamoRecordRepository(table)
const clones = createDynamoCloneRepository(table)
const links = createDynamoLinkRepository(table)
const members = createDynamoMembershipRepository(table)
const history = createDynamoHistoryRepository(table)
const distinct = createDynamoDistinctRepository(table)
const mediaFiles: LocalBucketFiles = new Map()
const signer = new S3Client({
  region: 'us-east-2',
  credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
})
/** As the import function's role, which runs clones, reaches the table (#230). */
const asFunction = {
  records: createDynamoRecordRepository(table.asRole('import')),
  clones: createDynamoCloneRepository(table.asRole('import')),
  distinct: createDynamoDistinctRepository(table.asRole('import')),
  files: createDynamoFileRepository(table.asRole('import')),
  storage: createS3MediaStorage({
    client: table.s3AsRole(localBucketClient(signer, mediaFiles), 'import'),
    bucket: LOCAL_MEDIA_BUCKET,
  }),
}

const COPIED = { people: 40, families: 15, sources: 3, rawRecords: 2 }
const NOTHING = { people: 0, families: 0, sources: 0, rawRecords: 0 }

/** A world whose tree holds the sample family, records kept raw, a home person and an edit. */
async function filledWorld() {
  const world = await seedWorld(table)
  const { treeId } = world.tree
  const sample = await importSampleFamily(table, treeId)
  await records.putRawRecords(treeId, [
    { tag: 'REPO', xref: '@R1@', children: [{ tag: 'NAME', value: 'Archive', children: [] }] },
    { tag: 'SUBM', xref: '@U1@', children: [] },
  ])
  const home = sample.idOf('I1')
  await links.setHomePerson(treeId, home, { userId: world.users.owner })
  await links.setOwnPerson(treeId, world.users.viewer, home)
  await links.setOwnPerson(treeId, world.users.owner, home)
  // An edit and its opposite, so the tree has a version and a history of its own.
  const by = world.users.owner
  const id = await addSource(treeId, by)
  await records.write(treeId, [{ action: 'delete', type: 'source', id, version: 1 }], { by })
  return { ...world, home, sample }
}

/** An edit as a member makes one, which moves the tree's version. Gives the source's ID. */
async function addSource(treeId: string, by?: string) {
  const id = randomUUID()
  await records.write(
    treeId,
    [{ action: 'create', type: 'source', record: { id, title: 'Register' } }],
    by === undefined ? {} : { by },
  )
  return id
}

/** Every record in the tree without versions, which start again in a clone, in ID order. */
async function contents(treeId: string) {
  const plain = async (type: RecordType) =>
    (await records.list(treeId, type))
      .map((record) => ({ ...record, version: undefined }))
      .sort((a, b) => a.id.localeCompare(b.id))
  return {
    people: await plain('person'),
    families: await plain('family'),
    sources: await plain('source'),
    raw: await records.listRawRecords(treeId),
  }
}

async function counts(treeId: string) {
  const { people, families, sources, raw } = await contents(treeId)
  return {
    people: people.length,
    families: families.length,
    sources: sources.length,
    rawRecords: raw.length,
  }
}

/** Every item under a partition key. */
async function itemsUnder(partition: string): Promise<Record<string, unknown>[]> {
  const { Items = [] } = await table.client.send(
    new QueryCommand({
      TableName: table.tableName,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': partition },
      ConsistentRead: true,
    }),
  )
  return Items
}

async function metaOf(treeId: string) {
  return (await itemsUnder(`TREE#${treeId}`)).find((item) => item.SK === 'META')
}

/** Holds a tree as a running import or clear does, without moving its version. */
async function hold(treeId: string, kind: 'import' | 'clear') {
  await table.client.send(
    new UpdateCommand({
      TableName: table.tableName,
      Key: { PK: `TREE#${treeId}`, SK: 'META' },
      UpdateExpression: 'SET runningJob = :id, runningJobKind = :kind, runningUntil = :until',
      ExpressionAttributeValues: {
        ':id': randomUUID(),
        ':kind': kind,
        ':until': Date.now() + 60_000,
      },
    }),
  )
}

/** Starts a clone as the route does, for the viewer, and returns what the function is sent. */
async function startClone(world: TestWorld, startedAt = new Date()) {
  const request = { treeId: randomUUID(), cloneId: randomUUID() }
  const outcome = await clones.start({
    tree: { treeId: request.treeId, name: 'Scenario tree' },
    owner: { treeId: request.treeId, userId: world.users.viewer, role: 'owner', joined: true },
    sourceTreeId: world.tree.treeId,
    id: request.cloneId,
    startedAt,
  })
  expect(outcome).toBe('started')
  return request
}

function run(
  request: { treeId: string; cloneId: string },
  repository: RecordRepository = asFunction.records,
  now?: () => Date,
) {
  return runClone({ ...asFunction, records: repository, ...(now && { now }) }, request)
}

/** Runs `meanwhile` each time the job has read the source's people, before it reads the rest. */
function whileReading(source: string, meanwhile: (read: number) => Promise<unknown>) {
  let read = 0
  const repository: RecordRepository = {
    ...records,
    async list(treeId, type) {
      const found = await records.list(treeId, type)
      if (treeId === source && type === 'person') {
        read += 1
        await meanwhile(read)
      }
      return found
    },
  }
  return { repository, reads: () => read }
}

const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined)

describe('cloning a tree in the background', () => {
  it('copies every person, family, source and record kept raw, under the same IDs', async () => {
    const world = await filledWorld()
    const source = await contents(world.tree.treeId)
    const request = await startClone(world)

    expect(await run(request)).toBe('done')
    expect(await contents(request.treeId)).toEqual(source)
    expect(await counts(request.treeId)).toEqual(COPIED)
    // Records start again at version 1, as an imported tree's do.
    const people = await records.list(request.treeId, 'person')
    expect(new Set(people.map((person) => person.version))).toEqual(new Set([1]))
  })

  it('copies the home person', async () => {
    const world = await filledWorld()
    const request = await startClone(world)
    await run(request)
    expect(await metaOf(request.treeId)).toMatchObject({ homePersonId: world.home })
  })

  it('copies who was marked as not the same person (#201)', async () => {
    const world = await filledWorld()
    const { sample } = world
    await distinct.putMany(world.tree.treeId, [
      [sample.idOf('I1'), sample.idOf('I3')],
      [sample.idOf('I5'), sample.idOf('I10')],
    ])
    const marks = async (treeId: string) =>
      (await distinct.list(treeId)).map((pair) => pair.join(' ')).sort()

    const request = await startClone(world)
    expect(await run(request)).toBe('done')
    expect(await marks(request.treeId)).toHaveLength(2)
    expect(await marks(request.treeId)).toEqual(await marks(world.tree.treeId))
  })

  it('copies no members, "This is me" links, jobs or history', async () => {
    const world = await filledWorld()
    const request = await startClone(world)
    await run(request)

    const others = (await itemsUnder(`TREE#${request.treeId}`)).filter(
      (item) => !/^(PERSON|FAMILY|SOURCE|RAW)#/.test(String(item.SK)),
    )
    expect(others.map((item) => item.SK).sort()).toEqual([
      `CLONE#${request.cloneId}`,
      `MEMBER#${world.users.viewer}`,
      'META',
    ])
    expect(others.find((item) => String(item.SK).startsWith('MEMBER#'))).not.toHaveProperty(
      'personId',
    )
    expect(await members.listMembers(request.treeId)).toEqual([
      expect.objectContaining({ userId: world.users.viewer, role: 'owner' }),
    ])
    // The source's edits stay in the source's history, and no copies are kept of the new records.
    const kept = await itemsUnder(`HIST#${request.treeId}`)
    expect(kept.map((item) => item.kind)).toEqual(['copied_from_tree'])
    const people = (await itemsUnder(`TREE#${request.treeId}`)).filter((item) =>
      String(item.SK).startsWith('PERSON#'),
    )
    expect(people.every((item) => !('changeId' in item))).toBe(true)
  })

  it('finishes the job with the counts, frees the new tree and increases its version', async () => {
    const world = await filledWorld()
    const request = await startClone(world)
    expect(await records.runningJob(request.treeId)).toBe('clone')
    await run(request)

    expect(await clones.get(request.treeId, request.cloneId)).toMatchObject({
      state: 'done',
      copied: COPIED,
    })
    expect(await records.runningJob(request.treeId)).toBeUndefined()
    expect(await records.getTreeVersion(request.treeId)).toBe(1)
    await addSource(request.treeId)
    expect(await records.getTreeVersion(request.treeId)).toBe(2)
  })

  it('leaves the source as it was, apart from an entry in its history', async () => {
    const world = await filledWorld()
    const before = await itemsUnder(`TREE#${world.tree.treeId}`)
    const { entries: was } = await history.list(world.tree.treeId, { limit: 50 })
    await run(await startClone(world))

    expect(await itemsUnder(`TREE#${world.tree.treeId}`)).toEqual(before)
    const { entries } = await history.list(world.tree.treeId, { limit: 50 })
    expect(entries).toHaveLength(was.length + 1)
    expect(entries).toContainEqual(
      expect.objectContaining({ kind: 'cloned', userId: world.users.viewer }),
    )
  })

  it("starts the new tree's history without the source's ID or name", async () => {
    const world = await filledWorld()
    const request = await startClone(world)
    await run(request)
    const { entries } = await history.list(request.treeId, { limit: 50 })
    expect(entries).toEqual([
      expect.objectContaining({ kind: 'copied_from_tree', userId: world.users.viewer }),
    ])
    const kept = JSON.stringify(await itemsUnder(`HIST#${request.treeId}`))
    expect(kept).not.toContain(world.tree.treeId)
    expect(kept).not.toContain(world.tree.name)
  })

  it('clones an empty tree', async () => {
    const world = await seedWorld(table)
    const request = await startClone(world)
    expect(await run(request)).toBe('done')
    expect(await clones.get(request.treeId, request.cloneId)).toMatchObject({ copied: NOTHING })
    expect(await metaOf(request.treeId)).not.toHaveProperty('homePersonId')
  })

  it('clones a tree of 10,000 people and 5,000 families', async () => {
    const world = await seedWorld(table)
    const people = Array.from({ length: 10_000 }, (_, index) => ({
      id: randomUUID(),
      sex: index % 2 === 0 ? ('female' as const) : ('male' as const),
      names: [{ given: `Given ${String(index)}`, surname: `Surname ${String(index % 500)}` }],
    }))
    await records.putMany(
      world.tree.treeId,
      people.map((record) => ({ type: 'person' as const, record })),
    )
    await records.putMany(
      world.tree.treeId,
      Array.from({ length: 5_000 }, (_, index) => ({
        type: 'family' as const,
        record: {
          id: randomUUID(),
          partners: [people[index * 2]?.id ?? '', people[index * 2 + 1]?.id ?? ''],
          children: [],
        },
      })),
    )
    const request = await startClone(world)
    expect(await run(request)).toBe('done')
    expect(await clones.get(request.treeId, request.cloneId)).toMatchObject({
      copied: { people: 10_000, families: 5_000 },
    })
    expect(await records.list(request.treeId, 'person')).toHaveLength(10_000)
  }, 120_000)

  it('logs IDs, counts and the time taken, never a name or record contents', async () => {
    const logged: string[] = []
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '))
      })
    }
    const world = await filledWorld()
    const request = await startClone(world)
    await run(request)

    const text = logged.join('\n')
    expect(text).toContain('"event":"clone_done"')
    expect(text).toContain(request.treeId)
    expect(text).toContain(request.cloneId)
    expect(text).toContain('"people":40')
    expect(text).toContain('durationMs')
    for (const secret of ['Test tree', 'Scenario tree', 'Archive']) {
      expect(text).not.toContain(secret)
    }
  })
})

describe('a source that changes while it is copied', () => {
  it('stays free for edits, and the copy starts again to match one version', async () => {
    const world = await filledWorld()
    const { treeId } = world.tree
    const request = await startClone(world)
    const { repository, reads } = whileReading(treeId, async (read) => {
      if (read > 1) return
      // A new person and their family, in one change: a copy must have both or neither.
      const child = randomUUID()
      const family = await records.get(treeId, 'family', world.sample.idOf('F1'))
      if (!family) throw new Error('No F1 in the sample family')
      const { version, ...record } = family
      await records.write(treeId, [
        {
          action: 'create',
          type: 'person',
          record: { id: child, sex: 'female', names: [{ given: 'Fern' }] },
        },
        {
          action: 'update',
          type: 'family',
          version,
          record: { ...record, children: [...record.children, { personId: child }] },
        },
      ])
    })

    expect(await run(request, repository)).toBe('done')
    expect(reads()).toBe(2)
    expect(await contents(request.treeId)).toEqual(await contents(treeId))
    expect(await counts(request.treeId)).toEqual({ ...COPIED, people: COPIED.people + 1 })
  })

  it('fails with source_changed after three tries, having written nothing', async () => {
    const world = await filledWorld()
    const request = await startClone(world)
    const { repository, reads } = whileReading(world.tree.treeId, () =>
      addSource(world.tree.treeId),
    )
    quiet()

    expect(await run(request, repository)).toBe('failed')
    expect(reads()).toBe(3)
    expect(await clones.get(request.treeId, request.cloneId)).toMatchObject({
      state: 'failed',
      failure: 'source_changed',
    })
    expect(await counts(request.treeId)).toEqual(NOTHING)
  })

  // These hold the tree, and delete or add records without moving its version until they end.
  it.each(['import', 'clear'] as const)(
    'never copies part of a tree that a running %s is changing',
    async (kind) => {
      quiet()
      const during = await filledWorld()
      const first = await startClone(during)
      const { repository } = whileReading(during.tree.treeId, () => hold(during.tree.treeId, kind))
      expect(await run(first, repository)).toBe('failed')
      expect(await clones.get(first.treeId, first.cloneId)).toMatchObject({
        failure: 'source_changed',
      })
      expect(await counts(first.treeId)).toEqual(NOTHING)

      const before = await filledWorld()
      const second = await startClone(before)
      await hold(before.tree.treeId, kind)
      expect(await run(second)).toBe('failed')
      expect(await counts(second.treeId)).toEqual(NOTHING)
    },
  )
})

describe('events Lambda delivers more than once, late, or for no job', () => {
  it('lets only one run write, so a repeat never overwrites a later edit', async () => {
    const world = await filledWorld()
    const request = await startClone(world)
    let repeated: string | undefined
    const { repository } = whileReading(world.tree.treeId, async () => {
      repeated = await run(request)
    })
    expect(await run(request, repository)).toBe('done')
    expect(repeated).toBe('skipped')

    const [person] = await records.list(request.treeId, 'person')
    if (!person) throw new Error('The clone has no people')
    const { version, ...record } = person
    await records.write(request.treeId, [
      { action: 'update', type: 'person', version, record: { ...record, sex: 'unknown' } },
    ])
    expect(await run(request)).toBe('skipped')
    expect(await records.get(request.treeId, 'person', person.id)).toMatchObject({
      version: 2,
      sex: 'unknown',
    })
  })

  it('skips a job that does not exist, or is in another tree', async () => {
    const world = await filledWorld()
    const request = await startClone(world)
    expect(await run({ ...request, cloneId: randomUUID() })).toBe('skipped')
    expect(await run({ ...request, treeId: world.otherTree.treeId })).toBe('skipped')
    expect(await counts(request.treeId)).toEqual(NOTHING)
  })

  it('skips a job past its timeout', async () => {
    const world = await filledWorld()
    const longAgo = new Date(Date.now() - (CLONE_TIMEOUT_SECONDS + 1) * 1000)
    const request = await startClone(world, longAgo)
    expect(await run(request)).toBe('skipped')
    expect(await counts(request.treeId)).toEqual(NOTHING)
  })
})

describe('a clone that fails', () => {
  it('fails with internal_error, freeing the new tree and leaving what was written', async () => {
    const world = await filledWorld()
    const request = await startClone(world)
    const failing: RecordRepository = {
      ...records,
      putRawRecords: () => Promise.reject(new Error('Throttled')),
    }
    quiet()

    expect(await run(request, failing)).toBe('failed')
    expect(await clones.get(request.treeId, request.cloneId)).toMatchObject({
      state: 'failed',
      failure: 'internal_error',
    })
    expect(await records.runningJob(request.treeId)).toBeUndefined()
    expect(await records.getTreeVersion(request.treeId)).toBe(1)
    expect(await counts(request.treeId)).toEqual({ ...COPIED, rawRecords: 0 })
    // The home person comes with a finished copy only.
    expect(await metaOf(request.treeId)).not.toHaveProperty('homePersonId')
  })

  it('stops at its stop time, before the function times out, and fails with timed_out', async () => {
    const world = await filledWorld()
    const startedAt = new Date()
    const request = await startClone(world, startedAt)
    // The writing finds the stop time has come; the job is still within its timeout.
    const late = new Date(startedAt.getTime() + CLONE_STOP_SECONDS * 1000)
    quiet()

    expect(await run(request, createDynamoRecordRepository({ ...table, now: () => late }))).toBe(
      'failed',
    )
    expect(await clones.get(request.treeId, request.cloneId)).toMatchObject({
      failure: 'timed_out',
    })
    expect(await records.runningJob(request.treeId)).toBeUndefined()
  })

  it('logs the failure and the error type only', async () => {
    const world = await filledWorld()
    const request = await startClone(world)
    class SecretError extends Error {
      override name = 'SecretError'
    }
    const error = quiet()
    await run(request, { ...records, putMany: () => Promise.reject(new SecretError('Test tree')) })
    const text = error.mock.calls.map((call) => String(call[0])).join('\n')
    expect(text).toContain('"event":"clone_failed"')
    expect(text).toContain('SecretError')
    expect(text).not.toContain('Test tree')
  })
})

// A clone's files are copied inside the bucket (ADR 0015, #236). What a whole clone holds is
// tested through the API in media/lifecycle.integration.test.ts.
describe("a clone's photos and documents", () => {
  const ALL = ['original', 'preview', 'small']

  /** A world whose tree holds only photos, with their files. */
  async function photoWorld(count: number) {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const photos = Array.from({ length: count }, () => newPhoto())
    await Promise.all(photos.map((photo) => storeFile(table, mediaFiles, treeId, photo)))
    for (const record of photos) {
      const { fileId, format, size } = record
      await records.write(treeId, [{ action: 'create', type: 'media', record }], {
        files: [{ action: 'use', usedBy: { type: 'media', id: record.id }, fileId, format, size }],
      })
    }
    return { world, photos }
  }

  const runWith = (
    request: { treeId: string; cloneId: string },
    storage: Partial<MediaStorage>,
    now?: () => Date,
  ) =>
    runClone(
      { ...asFunction, storage: { ...asFunction.storage, ...storage }, ...(now && { now }) },
      request,
    )

  it('says in the table which files there will be before copying any', async () => {
    const { world, photos } = await photoWorld(3)
    const request = await startClone(world)
    const known: boolean[] = []
    await runWith(request, {
      copy: async (from, to) => {
        known.push((await fileState(table, to.treeId, to.fileId)).exists)
        await asFunction.storage.copy(from, to)
      },
    })
    expect(known).toEqual(Array.from({ length: photos.length * 3 }, () => true))
  })

  it('fails with source_changed when the source is cleared while its files are copied', async () => {
    quiet()
    const { world, photos } = await photoWorld(3)
    const request = await startClone(world)
    const outcome = await runWith(request, {
      copy: async (from, to) => {
        for (const { fileId } of photos) {
          await expireFile(table, from.treeId, fileId)
          for (const version of ALL) mediaFiles.delete(`trees/${from.treeId}/${fileId}/${version}`)
        }
        await asFunction.storage.copy(from, to)
      },
    })
    expect(outcome).toBe('failed')
    expect(await clones.get(request.treeId, request.cloneId)).toMatchObject({
      state: 'failed',
      failure: 'source_changed',
    })
  })

  it('fails with internal_error when storage does, having written no photo without its file', async () => {
    quiet()
    const { world, photos } = await photoWorld(3)
    const request = await startClone(world)
    let copied = 0
    const outcome = await runWith(request, {
      copy: async (from, to) => {
        copied += 1
        if (copied > 4) throw new Error('Storage is down')
        await asFunction.storage.copy(from, to)
      },
    })
    expect(outcome).toBe('failed')
    expect(await clones.get(request.treeId, request.cloneId)).toMatchObject({
      failure: 'internal_error',
    })
    expect(await records.list(request.treeId, 'media')).toEqual([])
    // Deleting the new tree deletes every file its items name, those copied included.
    for (const { fileId } of photos) {
      expect((await fileState(table, request.treeId, fileId)).exists).toBe(true)
    }
  })

  it('stops copying files at its stop time, and fails with timed_out', async () => {
    quiet()
    const { world } = await photoWorld(3)
    const startedAt = new Date()
    const request = await startClone(world, startedAt)
    let time = startedAt.getTime()
    const outcome = await runWith(
      request,
      {
        copy: () => {
          time = startedAt.getTime() + CLONE_STOP_SECONDS * 1000
          return Promise.resolve()
        },
      },
      () => new Date(time),
    )
    expect(outcome).toBe('failed')
    expect(await clones.get(request.treeId, request.cloneId)).toMatchObject({
      failure: 'timed_out',
    })
  })

  it('copies a photo whose file has already been lost as it is', async () => {
    const { world, photos } = await photoWorld(2)
    const [lost, whole] = photos
    if (!lost || !whole) throw new Error('No photos')
    await expireFile(table, world.tree.treeId, lost.fileId)
    const request = await startClone(world)
    expect(await run(request)).toBe('done')
    expect(await records.list(request.treeId, 'media')).toHaveLength(2)
    expect(storedVersions(mediaFiles, request.treeId, whole.fileId)).toEqual(ALL)
    expect(storedVersions(mediaFiles, request.treeId, lost.fileId)).toEqual([])
  })

  it('logs how many files it copied', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const { world } = await photoWorld(2)
    await run(await startClone(world))
    const lines = info.mock.calls.map(([line]) => JSON.parse(String(line)) as { event: string })
    expect(lines.find(({ event }) => event === 'clone_done')).toMatchObject({ files: 2 })
  })
})
