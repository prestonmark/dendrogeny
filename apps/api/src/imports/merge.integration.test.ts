import { randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  currentImportResponseSchema,
  exportResponseSchema,
  historyPageSchema,
  importJobSchema,
  importProposalSchema,
  recordHistoryPageSchema,
  startImportResponseSchema,
  type ApplyImportRequest,
  type ImportJob,
  type ImportProposal,
  type Person,
} from '@dendrogeny/domain'
import { writeGedcom } from '@dendrogeny/gedcom'
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { handleStreamEvent } from '../history/save.ts'
import { createLocalApp, LOCAL_TRANSFERS_BUCKET } from '../local/app.ts'
import { localBucketClient, type LocalBucketFiles } from '../local/bucket.ts'
import { openLocalStream } from '../local/stream.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { DeadlineReachedError, type RecordRepository } from '../records/repository.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { addFile, newPhoto } from '../testing/files.ts'
import { importSampleFamily, type ImportedSample } from '../testing/sample.ts'
import { createDynamoImportRepository } from './dynamodb.ts'
import type { ImportStepRequest } from './event.ts'
import { createS3ImportFileStore } from './files.ts'
import { runImportStep } from './run-merge.ts'
import { IMPORT_TIMEOUT_SECONDS, PROPOSAL_DAYS } from './state.ts'

// Importing a file into a tree with data (ADR 0014, #202), through the API and the local
// stand-in for the transfers bucket. Made-up people only: the synthetic sample family.

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const records = createDynamoRecordRepository(table)
const imports = createDynamoImportRepository(table)
/** As the import function's role reaches the table (#230). */
const asFunction = {
  records: createDynamoRecordRepository(table.asRole('import')),
  imports: createDynamoImportRepository(table.asRole('import')),
}
const proposals: LocalBucketFiles = new Map()
/** Runs each step within the request, as the local server does. */
const app = createLocalApp(table, { transferFiles: proposals })
/** Leaves steps the API starts for the test to run, as if the function were still to come. */
const pending: ImportStepRequest[] = []
const waitingApp = createLocalApp(table, {
  transferFiles: proposals,
  startImport: (request) => {
    pending.push(request)
    return Promise.resolve()
  },
})
type App = typeof app

const DAY = 24 * 60 * 60 * 1000
/** Moves the clock on, leaving timers alone so the database still answers. */
const wait = (ms: number) => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms })
}

// --- Helpers ---

interface SampleWorld extends TestWorld {
  sample: ImportedSample
}

async function seedSample(): Promise<SampleWorld> {
  const world = await seedWorld(table)
  return { ...world, sample: await importSampleFamily(table, world.tree.treeId) }
}

const importsPath = (world: TestWorld) => `/api/trees/${world.tree.treeId}/imports`

function post(
  world: TestWorld,
  path: string,
  body: unknown,
  caller: Caller = 'owner',
  on: App = app,
) {
  return callAs(on, world, caller, path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

async function start(world: TestWorld, size: number, merge = true) {
  const response = await post(world, importsPath(world), { size, ...(merge && { merge }) })
  expect(response.status).toBe(201)
  return startImportResponseSchema.parse(await response.json())
}

/** Starts a merged import and uploads its file, which runs the matching. */
async function uploaded(world: TestWorld, file: Uint8Array) {
  const { importId, upload } = await start(world, file.length)
  const form = new FormData()
  for (const [name, value] of Object.entries(upload.fields)) form.append(name, value)
  form.append('file', new Blob([file]), 'family.ged')
  expect((await app.request(upload.url, { method: 'POST', body: form })).status).toBe(204)
  return importId
}

async function jobOf(world: TestWorld, importId: string): Promise<ImportJob> {
  const response = await callAs(app, world, 'owner', `${importsPath(world)}/${importId}`)
  expect(response.status).toBe(200)
  return importJobSchema.parse(await response.json())
}

type JobIn<S extends ImportJob['state']> = Extract<ImportJob, { state: S }>

async function jobIn<S extends ImportJob['state']>(world: TestWorld, id: string, state: S) {
  const job = await jobOf(world, id)
  expect(job).toMatchObject({ state })
  return job as JobIn<S>
}

async function proposalOf(job: JobIn<'review'>): Promise<ImportProposal> {
  // The browser fetches the link itself, without signing in.
  const response = await app.request(job.proposal.url, {
    headers: { origin: 'http://localhost:5173' },
  })
  expect(response.status).toBe(200)
  expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
  return importProposalSchema.parse(await response.json())
}

/** Uploads a file and reads its proposal. */
async function reviewing(world: TestWorld, file: Uint8Array) {
  const importId = await uploaded(world, file)
  const job = await jobIn(world, importId, 'review')
  return { importId, job, proposal: await proposalOf(job) }
}

const accepting = (proposal: ImportProposal, bands: string[] = ['sure']) =>
  proposal.matches
    .filter(({ band }) => bands.includes(band))
    .map(({ file, person }) => ({ file, person }))

const apply = (
  world: TestWorld,
  importId: string,
  body: ApplyImportRequest,
  caller: Caller = 'owner',
  on: App = app,
) => post(world, `${importsPath(world)}/${importId}/apply`, body, caller, on)

const rematch = (world: TestWorld, importId: string, caller: Caller = 'owner', on: App = app) =>
  post(world, `${importsPath(world)}/${importId}/rematch`, undefined, caller, on)

async function everything(treeId: string) {
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)
  const [people, families, sources, raw] = await Promise.all([
    records.list(treeId, 'person'),
    records.list(treeId, 'family'),
    records.list(treeId, 'source'),
    records.listRawRecords(treeId),
  ])
  return {
    people: people.sort(byId),
    families: families.sort(byId),
    sources: sources.sort(byId),
    raw,
  }
}

/** The tree as a member downloads it. */
async function download(world: TestWorld): Promise<Uint8Array> {
  const response = await post(world, `/api/trees/${world.tree.treeId}/exports`, undefined, 'viewer')
  const { url } = exportResponseSchema.parse(await response.json())
  return new Uint8Array(await (await app.request(url)).arrayBuffer())
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const bytes = (words: string) => new TextEncoder().encode(words)

/** The file with some lines added before its trailer. */
const withRecords = (file: Uint8Array, ...lines: string[]) =>
  bytes(text(file).replace(/0 TRLR\s*$/, [...lines, '0 TRLR', ''].join('\n')))

/** The file as a program that writes no permanent IDs would have it. */
const withoutUids = (file: Uint8Array) => bytes(text(file).replace(/^1 _UID .*\n/gm, ''))

const versionOf = (world: TestWorld) => records.getTreeVersion(world.tree.treeId)

const aPerson = (given: string) => ({
  id: randomUUID(),
  sex: 'unknown' as const,
  names: [{ given, surname: 'Marrowby' }],
})
const addPerson = (world: TestWorld, given = 'Juniper') =>
  records.write(world.tree.treeId, [{ action: 'create', type: 'person', record: aPerson(given) }])

/** As the import function's role reaches the bucket (#234). */
const files = createS3ImportFileStore({
  client: table.s3AsRole(
    localBucketClient(new S3Client({ region: 'us-east-2' }), proposals),
    'import',
  ),
  bucket: LOCAL_TRANSFERS_BUCKET,
})
const runStep = (request: ImportStepRequest, repository: RecordRepository = asFunction.records) =>
  runImportStep({ ...asFunction, records: repository, files }, request)

/** What the bucket still holds for one import. */
const kept = (world: TestWorld, importId: string) =>
  [...proposals.keys()].filter((key) =>
    key.startsWith(`proposals/${world.tree.treeId}/${importId}`),
  )

// --- Access ---

describe('who may import into a tree with data', () => {
  it.each(accessCases('owner', 201))('a %s gets %i starting one', async (caller, status) => {
    const world = await seedSample()
    expect((await post(world, importsPath(world), { size: 10, merge: true }, caller)).status).toBe(
      status,
    )
  })

  it.each(accessCases('owner', 202))('a %s gets %i applying one', async (caller, status) => {
    const world = await seedSample()
    const { importId, job } = await reviewing(world, await download(world))
    const response = await apply(
      world,
      importId,
      { treeVersion: job.treeVersion, accept: [] },
      caller,
    )
    expect(response.status).toBe(status)
    if (status !== 202) expect((await jobOf(world, importId)).state).toBe('review')
  })

  it.each(accessCases('owner', 202))('a %s gets %i matching again', async (caller, status) => {
    const world = await seedSample()
    const { importId } = await reviewing(world, await download(world))
    expect((await rematch(world, importId, caller)).status).toBe(status)
  })

  it("can't reach another tree's import from their own tree", async () => {
    const world = await seedSample()
    const { importId, job } = await reviewing(world, await download(world))
    // The same import, asked for under the other tree by that tree's owner.
    const other = { ...world, tree: world.otherTree }
    const body = { treeVersion: job.treeVersion, accept: [] }
    for (const response of [
      await callAs(app, other, 'otherTreeMember', `${importsPath(other)}/${importId}`),
      await apply(other, importId, body, 'otherTreeMember'),
      await rematch(other, importId, 'otherTreeMember'),
    ]) {
      expect(await errorOf(response, 404)).toEqual({ error: 'not_found' })
    }
  })
})

// --- Matching ---

// How the Manage page leads back to a review the owner left (#203).
describe('finding the import under way', () => {
  const current = async (world: TestWorld) => {
    const response = await callAs(app, world, 'owner', importsPath(world))
    expect(response.status).toBe(200)
    return currentImportResponseSchema.parse(await response.json())
  }

  it.each(accessCases('owner'))('a %s gets %i', async (caller, status) => {
    const world = await seedSample()
    expect((await callAs(app, world, caller, importsPath(world))).status).toBe(status)
  })

  it('gives none for a tree without one', async () => {
    expect(await current(await seedSample())).toEqual({})
  })

  it('gives one waiting for review, with how long it has', async () => {
    const world = await seedSample()
    const { importId, job } = await reviewing(world, await download(world))
    expect(await current(world)).toEqual({
      current: { id: importId, state: 'review', expiresAt: job.expiresAt },
    })
  })

  it('gives one being matched or applied, then none once it has ended', async () => {
    const world = await seedSample()
    const { importId, job } = await reviewing(world, await download(world))
    expect((await rematch(world, importId, 'owner', waitingApp)).status).toBe(202)
    expect(await current(world)).toEqual({ current: { id: importId, state: 'matching' } })
    await runStep(pending.pop() as ImportStepRequest)

    const body = { treeVersion: job.treeVersion, accept: [] }
    await apply(world, importId, body, 'owner', waitingApp)
    expect(await current(world)).toEqual({ current: { id: importId, state: 'applying' } })
    await runStep(pending.pop() as ImportStepRequest)
    expect(await current(world)).toEqual({})
  })

  it('gives none that expired, was replaced, or is waiting for its upload', async () => {
    const world = await seedSample()
    await reviewing(world, await download(world))
    await start(world, 4096)
    expect(await current(world)).toEqual({})

    const other = await seedSample()
    await reviewing(other, await download(other))
    wait(PROPOSAL_DAYS * DAY + 1000)
    expect(await current(other)).toEqual({})
  })
})

describe('matching', () => {
  it('still refuses an ordinary import into a tree with data', async () => {
    const world = await seedSample()
    expect(await errorOf(await post(world, importsPath(world), { size: 10 }), 409)).toEqual({
      error: 'tree_not_empty',
    })
  })

  it('leaves a proposal to review, and the tree as it was', async () => {
    const world = await seedSample()
    const before = await everything(world.tree.treeId)
    const version = await versionOf(world)
    const file = withRecords(await download(world), '0 @I900@ INDI', '1 NAME Juniper /Marrowby/')
    const { importId, job, proposal } = await reviewing(world, file)

    expect(job).toMatchObject({
      treeVersion: version,
      counts: { people: { sure: 40, likely: 0, possible: 0, new: 1 }, differing: 0, families: 15 },
    })
    expect(proposal.counts).toEqual(job.counts)
    expect(proposal.matches.every(({ band }) => band === 'sure')).toBe(true)
    expect(await everything(world.tree.treeId)).toEqual(before)
    expect(await versionOf(world)).toBe(version)
    // The upload itself has gone; what the review needs is kept.
    expect(kept(world, importId)).not.toEqual([])
    const days = (Date.parse(job.expiresAt) - Date.now()) / DAY
    expect(days).toBeGreaterThan(PROPOSAL_DAYS - 0.1)
    expect(days).toBeLessThanOrEqual(PROPOSAL_DAYS)
  })

  it('finds people in a file from a program that writes no permanent IDs', async () => {
    const world = await seedSample()
    const { job, proposal } = await reviewing(world, withoutUids(await download(world)))
    const { sure, likely, possible } = job.counts.people
    // Only those with full dates can be sure without a permanent ID (#200).
    expect(sure).toBeGreaterThanOrEqual(5)
    expect(sure + likely + possible).toBeGreaterThan(30)
    // Whoever is sure is right: the same GEDCOM ID in both.
    const details = new Map(
      [...proposal.details.file, ...proposal.details.tree].map((each) => [each.id, each]),
    )
    for (const { file, person } of accepting(proposal)) {
      expect(details.get(file)?.gedcomId).toBe(world.sample.gedcomIdOf(person))
    }
  })

  it("doesn't hold the tree while it waits for review", async () => {
    const world = await seedSample()
    await reviewing(world, await download(world))
    await expect(addPerson(world)).resolves.toBeDefined()
  })

  it.each([
    ['text that is not GEDCOM', 'Just some notes\n', 'unreadable_file'],
    [
      'ANSEL text',
      ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR ANSEL', '0 TRLR', ''].join('\n'),
      'unsupported_encoding',
    ],
  ])('fails for %s, changing nothing and keeping no file', async (_, contents, failure) => {
    const world = await seedSample()
    const before = await everything(world.tree.treeId)
    const version = await versionOf(world)
    const importId = await uploaded(world, bytes(contents))
    expect(await jobOf(world, importId)).toMatchObject({ state: 'failed', failure })
    expect(await everything(world.tree.treeId)).toEqual(before)
    expect(await versionOf(world)).toBe(version)
    expect(kept(world, importId)).toEqual([])
  })

  it('replaces an import still waiting for review when another starts', async () => {
    const world = await seedSample()
    const { importId } = await reviewing(world, await download(world))
    const next = await start(world, 4096)
    expect(await jobOf(world, importId)).toMatchObject({ state: 'failed', failure: 'replaced' })
    expect(kept(world, importId)).toEqual([])
    expect((await jobOf(world, next.importId)).state).toBe('waiting')
  })

  it('refuses another import while one is matching: 409 import_in_progress', async () => {
    const world = await seedSample()
    const { importId } = await reviewing(world, await download(world))
    expect((await rematch(world, importId, 'owner', waitingApp)).status).toBe(202)
    expect((await jobOf(world, importId)).state).toBe('matching')
    const response = await post(world, importsPath(world), { size: 10, merge: true })
    expect(await errorOf(response, 409)).toEqual({ error: 'import_in_progress' })
    await runStep(pending.pop() as ImportStepRequest)
  })

  it('is gone with its files once the tree is cleared', async () => {
    const world = await seedSample()
    const { importId } = await reviewing(world, await download(world))
    const { tree } = world
    const cleared = await post(world, `/api/trees/${tree.treeId}/clears`, { confirm: tree.name })
    expect(cleared.status).toBe(202)
    expect(kept(world, importId)).toEqual([])
    const response = await callAs(app, world, 'owner', `${importsPath(world)}/${importId}`)
    expect(response.status).toBe(404)
  })
})

// --- Applying ---

describe('applying', () => {
  it('writes nothing for an unchanged download', async () => {
    const world = await seedSample()
    const before = await everything(world.tree.treeId)
    const { importId, job, proposal } = await reviewing(world, await download(world))
    const accept = accepting(proposal)
    expect(accept).toHaveLength(40)

    const response = await apply(world, importId, { treeVersion: job.treeVersion, accept })
    expect(response.status).toBe(202)
    const done = await jobIn(world, importId, 'done')
    expect(done.report.merge).toEqual({
      matched: 40,
      added: { people: 0, families: 0, sources: 0 },
      changed: { people: 0, families: 0, sources: 0 },
      conflicts: [],
      conflictCount: 0,
    })
    expect(await everything(world.tree.treeId)).toEqual(before)
    expect(kept(world, importId)).toEqual([])
  })

  /** A photo of two of the sample's people, a family and a source, and the main photo of one. */
  async function addPhoto(world: SampleWorld) {
    const { treeId } = world.tree
    const { sample } = world
    const photo = newPhoto({ title: 'Outside the mill', notes: ['By the wheel.'] })
    const main = { fileId: randomUUID(), size: 900, mediaId: photo.id }
    await addFile(table, treeId, photo)
    await addFile(table, treeId, { ...main, format: 'jpeg' })
    const linked = async (type: 'person' | 'family' | 'source', id: string, rest: object = {}) => {
      const { version, ...record } = (await records.get(treeId, type, id)) ?? { version: 0 }
      const now = { ...record, ...rest, media: [photo.id] }
      return { action: 'update', type, record: now, version }
    }
    await records.write(treeId, [
      { action: 'create', type: 'media', record: photo },
      await linked('person', sample.idOf('I1'), { mainPhoto: main }),
      await linked('person', sample.idOf('I2')),
      await linked('family', sample.idOf('F1')),
      await linked('source', sample.sourceIds[0] ?? ''),
    ] as Parameters<typeof records.write>[1])
    return photo
  }

  /** Imports a file, accepting everyone it's sure of. */
  async function merged(world: TestWorld, file: Uint8Array) {
    const { importId, job, proposal } = await reviewing(world, file)
    await apply(world, importId, { treeVersion: job.treeVersion, accept: accepting(proposal) })
    return (await jobIn(world, importId, 'done')).report
  }
  const countOf = (report: { keptRaw: { tag: string; count: number }[] }, wanted: string) =>
    report.keptRaw.find(({ tag }) => tag === wanted)?.count ?? 0

  it('writes nothing for an unchanged download of a tree with photos (#244)', async () => {
    const world = await seedSample()
    const { treeId } = world.tree
    const without = countOf(await merged(world, await download(world)), 'OBJE')
    const photo = await addPhoto(world)
    const before = await everything(treeId)
    const media = await records.list(treeId, 'media')
    const file = await download(world)
    expect(text(file)).toContain(`1 FILE media/${photo.fileId}.jpg`)

    const report = await merged(world, file)
    expect(report.merge).toMatchObject({
      added: { people: 0, families: 0, sources: 0 },
      changed: { people: 0, families: 0, sources: 0 },
      conflictCount: 0,
    })
    expect(await everything(treeId)).toEqual(before)
    expect(await records.list(treeId, 'media')).toEqual(media)
    // The report doesn't say they were kept as GEDCOM.
    expect(countOf(report, 'OBJE')).toBe(without)
  })

  it("leaves the tree's photos and links as they are when the file's differ (#244)", async () => {
    const world = await seedSample()
    const photo = await addPhoto(world)
    const file = await download(world)
    const { treeId } = world.tree
    const id = world.sample.idOf('I2')
    const { version, ...record } = (await records.get(treeId, 'person', id)) as Person
    // Taken off one of the two people since.
    const without = { ...record, media: undefined }
    await records.write(treeId, [{ action: 'update', type: 'person', record: without, version }])
    const before = await everything(treeId)

    await merged(world, bytes(text(file).replace('Outside the mill', 'Another title')))
    expect(await everything(treeId)).toEqual(before)
    expect(await records.list(treeId, 'media')).toMatchObject([{ ...photo, version: 1 }])
  })

  it('keeps the photos of another tree as GEDCOM, adding none (#244)', async () => {
    const from = await seedSample()
    await addPhoto(from)
    const file = await download(from)
    const world = await seedSample()
    await addPerson(world)
    const before = await everything(world.tree.treeId)

    await merged(world, file)
    const now = await everything(world.tree.treeId)
    expect(now.raw.length).toBeGreaterThan(before.raw.length)
    expect(JSON.stringify(now.raw)).toContain('Outside the mill')
    expect(await records.list(world.tree.treeId, 'media')).toEqual([])
    expect(now.people.some((person) => 'media' in person)).toBe(false)
    expect(text(await download(world))).toContain('2 TITL Outside the mill')
    // Once more adds nothing.
    await merged(world, file)
    expect(await everything(world.tree.treeId)).toEqual(now)
  })

  it('adds three new people and reports one changed date', async () => {
    const world = await seedSample()
    const { sample, tree } = world
    const before = await everything(tree.treeId)
    const version = (await versionOf(world)) ?? 0
    const { families, sources, otherRecords } = sample.imported
    // The sample as another researcher has it: one exact birth date differs, and one of its
    // couples has three more children.
    const dated = sample.imported.people.find((person) =>
      person.events?.some(({ type, date }) => type === 'birth' && date?.kind === 'date'),
    ) as Person
    const people = sample.imported.people.map((person) =>
      person.id === dated.id
        ? {
            ...person,
            events: person.events?.map((event) =>
              event.type === 'birth'
                ? { ...event, date: { kind: 'date' as const, date: { year: 1999 } } }
                : event,
            ),
          }
        : person,
    ) as Person[]
    const added = ['Juniper', 'Rowan', 'Sorrel'].map((given) => ({ ...aPerson(given), version: 1 }))
    const couple = families.find(({ partners }) => partners.length === 2)
    const file = writeGedcom({
      people: [...people, ...added],
      families: families.map((family) =>
        family.id === couple?.id
          ? {
              ...family,
              children: [...family.children, ...added.map(({ id }) => ({ personId: id }))],
            }
          : family,
      ),
      sources,
      otherRecords,
    })

    const { importId, job, proposal } = await reviewing(world, file)
    expect(job.counts).toMatchObject({ people: { sure: 40, new: 3 }, differing: 1 })
    await apply(world, importId, { treeVersion: job.treeVersion, accept: accepting(proposal) })

    const { report } = await jobIn(world, importId, 'done')
    expect(report.merge).toEqual({
      matched: 40,
      added: { people: 3, families: 0, sources: 0 },
      changed: { people: 0, families: 1, sources: 0 },
      conflicts: [{ personId: dated.id, fact: 'birth' }],
      conflictCount: 1,
    })
    const now = await everything(tree.treeId)
    expect(now.people).toHaveLength(43)
    // The tree's own date stays.
    expect(now.people.filter(({ id }) => before.people.some((was) => was.id === id))).toEqual(
      before.people,
    )
    const family = now.families.find(({ id }) => id === couple?.id)
    expect(family).toMatchObject({ version: 2 })
    expect(family?.children.slice(-3).map(({ personId }) => personId)).toEqual(
      added.map(({ id }) => id),
    )
    expect(now.families).toHaveLength(before.families.length)
    expect(await versionOf(world)).toBe(version + 1)
  })

  it('adds people as new when their matches were not accepted', async () => {
    const world = await seedSample()
    const { importId, job, proposal } = await reviewing(world, await download(world))
    const all = accepting(proposal)
    const accept = all.slice(1)
    await apply(world, importId, { treeVersion: job.treeVersion, accept })
    const { report } = await jobIn(world, importId, 'done')
    expect(report.merge).toMatchObject({ matched: 39, added: { people: 1 } })
    const people = await records.list(world.tree.treeId, 'person')
    expect(people).toHaveLength(41)
    // The one in the tree already is as it was.
    expect(people.find(({ id }) => id === all[0]?.person)?.version).toBe(1)
  })

  it('holds the tree while it runs, then lets members edit again', async () => {
    const world = await seedSample()
    const { importId, job } = await reviewing(world, await download(world))
    const body = { treeVersion: job.treeVersion, accept: [] }
    expect((await apply(world, importId, body, 'owner', waitingApp)).status).toBe(202)
    expect((await jobOf(world, importId)).state).toBe('applying')
    await expect(addPerson(world)).rejects.toMatchObject({ job: 'import' })
    // A second click finds it under way.
    expect(await errorOf(await apply(world, importId, body), 409)).toEqual({
      error: 'import_in_progress',
    })

    const request = pending.pop() as ImportStepRequest
    expect(await runStep(request)).toBe('done')
    await expect(addPerson(world)).resolves.toBeDefined()
    // Lambda can deliver an event twice.
    const after = await everything(world.tree.treeId)
    expect(await runStep(request)).toBe('skipped')
    expect(await everything(world.tree.treeId)).toEqual(after)
  })

  it('applies only what the owner who got there first accepted', async () => {
    const world = await seedSample()
    const { importId, job, proposal } = await reviewing(world, await download(world))
    const choices = [accepting(proposal), accepting(proposal).slice(0, 10)]
    const statuses = await Promise.all(
      choices.map(async (accept) => {
        const body = { treeVersion: job.treeVersion, accept }
        return (await apply(world, importId, body, 'owner', waitingApp)).status
      }),
    )
    expect([...statuses].sort()).toEqual([202, 409])
    expect(await runStep(pending.pop() as ImportStepRequest)).toBe('done')
    const { report } = await jobIn(world, importId, 'done')
    expect(report.merge?.matched).toBe(choices[statuses.indexOf(202)]?.length)
  })

  it.each<[string, (proposal: ImportProposal, world: SampleWorld) => ApplyImportRequest['accept']]>(
    [
      [
        'a pair that was not proposed',
        ({ matches }) => [{ file: matches[0]?.file ?? '', person: matches[1]?.person ?? '' }],
      ],
      [
        'someone who is not in the file',
        ({ matches }) => [{ file: randomUUID(), person: matches[0]?.person ?? '' }],
      ],
      [
        'the same person twice',
        ({ matches }) => {
          const [first] = matches
          const pair = { file: first?.file ?? '', person: first?.person ?? '' }
          return [pair, pair]
        },
      ],
    ],
  )('refuses %s with 400, and changes nothing', async (_, accept) => {
    const world = await seedSample()
    const { importId, job, proposal } = await reviewing(world, await download(world))
    const response = await apply(world, importId, {
      treeVersion: job.treeVersion,
      accept: accept(proposal, world),
    })
    expect((await errorOf(response, 400)).error).toBe('invalid_request')
    expect((await jobOf(world, importId)).state).toBe('review')
  })

  it('refuses once the tree has changed: 409 tree_changed, until matched again', async () => {
    const world = await seedSample()
    const { importId, job, proposal } = await reviewing(world, await download(world))
    const accept = accepting(proposal)
    await addPerson(world)
    const late = await apply(world, importId, { treeVersion: job.treeVersion, accept })
    expect(await errorOf(late, 409)).toEqual({ error: 'tree_changed' })

    expect((await rematch(world, importId)).status).toBe(202)
    const again = await jobIn(world, importId, 'review')
    expect(again.treeVersion).toBe(job.treeVersion + 1)
    // Matching again doesn't keep the file for longer.
    expect(again.expiresAt).toBe(job.expiresAt)
    // Decisions made on the old proposal still name the right people.
    expect(accepting(await proposalOf(again))).toEqual(expect.arrayContaining(accept))
    // The old version is refused even so: it's the new proposal that was reviewed.
    const stale = await apply(world, importId, { treeVersion: job.treeVersion, accept })
    expect(await errorOf(stale, 409)).toEqual({ error: 'tree_changed' })
    const fresh = await apply(world, importId, { treeVersion: again.treeVersion, accept })
    expect(fresh.status).toBe(202)
    await jobIn(world, importId, 'done')
  })

  it('refuses an expired proposal, and says it expired', async () => {
    const world = await seedSample()
    const { importId, job } = await reviewing(world, await download(world))
    wait(PROPOSAL_DAYS * DAY + 1000)
    expect(await jobOf(world, importId)).toMatchObject({ state: 'failed', failure: 'expired' })
    const body = { treeVersion: job.treeVersion, accept: [] }
    expect(await errorOf(await apply(world, importId, body), 409)).toEqual({ error: 'expired' })
    expect(await errorOf(await rematch(world, importId), 409)).toEqual({ error: 'expired' })
  })

  it("refuses an import that isn't waiting for review", async () => {
    const world = await seedSample()
    const { importId } = await start(world, 4096)
    const body = { treeVersion: 0, accept: [] }
    expect(await errorOf(await apply(world, importId, body), 409)).toEqual({ error: 'not_ready' })
    expect(await errorOf(await rematch(world, importId), 409)).toEqual({ error: 'not_ready' })
  })

  it('frees the tree when it fails part way, keeping what was written', async () => {
    const world = await seedSample()
    const version = (await versionOf(world)) ?? 0
    const { importId, job } = await reviewing(world, withoutUids(await download(world)))
    const body = { treeVersion: job.treeVersion, accept: [] }
    await apply(world, importId, body, 'owner', waitingApp)
    const failing: RecordRepository = {
      ...records,
      applyImport: async (treeId, writes, options) => {
        await records.applyImport(treeId, writes, options)
        throw new DeadlineReachedError('Out of time')
      },
    }
    expect(await runStep(pending.pop() as ImportStepRequest, failing)).toBe('failed')
    expect(await jobOf(world, importId)).toMatchObject({ state: 'failed', failure: 'timed_out' })
    expect(await records.list(world.tree.treeId, 'person')).toHaveLength(80)
    // Browsers that saw part of it load the tree again.
    expect(await versionOf(world)).toBe(version + 1)
    await expect(addPerson(world)).resolves.toBeDefined()
    expect(kept(world, importId)).toEqual([])
  })

  // The history function checks the import's entry for each copy it saves, so the two can meet
  // when the import ends (#227).
  describe('while the history function is reading its entry', () => {
    /** Refuses this many transactions, as DynamoDB does those that meet another on an item. */
    const meeting = (times: number) => {
      let left = times
      const send = vi.fn((command: unknown) => {
        if (command instanceof TransactWriteCommand && left > 0) {
          left -= 1
          const CancellationReasons = (command.input.TransactItems ?? []).map((_, index, all) => ({
            Code: index === all.length - 1 ? 'TransactionConflict' : 'None',
          }))
          return Promise.reject(
            new TransactionCanceledException({
              message: 'Transaction cancelled',
              $metadata: {},
              CancellationReasons,
            }),
          )
        }
        return table.client.send(command as TransactWriteCommand)
      })
      const wait = vi.fn(() => Promise.resolve())
      const repository = createDynamoImportRepository({
        client: { send } as unknown as typeof table.client,
        tableName: table.tableName,
        wait,
      })
      return { repository, wait }
    }

    /** An import the function has begun to apply, so its next transaction ends it. */
    async function begun() {
      const world = await seedSample()
      const { importId, job } = await reviewing(world, await download(world))
      const body = { treeVersion: job.treeVersion, accept: [] }
      await apply(world, importId, body, 'owner', waitingApp)
      pending.pop()
      await imports.claim(world.tree.treeId, importId, 'applying', new Date())
      return { world, importId, treeId: world.tree.treeId }
    }

    it('still finishes, with its report', async () => {
      const { world, importId, treeId } = await begun()
      const none = { people: 0, families: 0, sources: 0 }
      const merge = { matched: 0, added: none, changed: none, conflicts: [], conflictCount: 0 }
      const report = { ...world.sample.imported.report, merge }
      const { repository, wait } = meeting(3)
      await repository.finish(treeId, importId, report, new Date())
      expect(wait.mock.calls).toEqual([[1], [2], [3]])
      expect((await jobIn(world, importId, 'done')).report.merge).toEqual(merge)
      await expect(addPerson(world)).resolves.toBeDefined()
    })

    it('still fails, and frees the tree', async () => {
      const { world, importId, treeId } = await begun()
      await meeting(3).repository.fail(treeId, importId, 'internal_error', new Date())
      expect((await jobIn(world, importId, 'failed')).failure).toBe('internal_error')
      await expect(addPerson(world)).resolves.toBeDefined()
    })

    it("isn't tried again when the job has moved on", async () => {
      const { world, importId, treeId } = await begun()
      await imports.fail(treeId, importId, 'timed_out', new Date())
      const { repository, wait } = meeting(0)
      await expect(
        repository.finish(treeId, importId, world.sample.imported.report, new Date()),
      ).rejects.toThrow()
      expect(wait).not.toHaveBeenCalled()
    })
  })

  it('counts as timed out past the function’s limit, and no longer holds the tree', async () => {
    const world = await seedSample()
    const { importId, job } = await reviewing(world, await download(world))
    await apply(world, importId, { treeVersion: job.treeVersion, accept: [] }, 'owner', waitingApp)
    pending.pop()
    wait(IMPORT_TIMEOUT_SECONDS * 1000 + 1000)
    expect(await jobOf(world, importId)).toMatchObject({ state: 'failed', failure: 'timed_out' })
    await expect(addPerson(world)).resolves.toBeDefined()
  })
})

// --- History ---

describe('the history of a merged import', () => {
  it('has one entry, and keeps copies of the people it changed', async () => {
    const streamed = await createTestTable({ stream: true })
    try {
      const own = createLocalApp(streamed)
      const world = await seedWorld(streamed)
      const sample = await importSampleFamily(streamed, world.tree.treeId)
      const stream = await openLocalStream(streamed)
      const history = createDynamoHistoryRepository(streamed.asRole('history'))
      const [changed] = sample.imported.people as [Person]
      const file = writeGedcom({
        people: [{ ...changed, notes: [...(changed.notes ?? []), 'A made-up note'] }],
        families: [],
        sources: sample.imported.sources,
      })

      const response = await post(
        world,
        importsPath(world),
        { size: file.length, merge: true },
        'owner',
        own,
      )
      const { importId, upload } = startImportResponseSchema.parse(await response.json())
      const form = new FormData()
      for (const [name, value] of Object.entries(upload.fields)) form.append(name, value)
      form.append('file', new Blob([file]), 'family.ged')
      await own.request(upload.url, { method: 'POST', body: form })
      const historyPath = `/api/trees/${world.tree.treeId}/history`
      const entries = async () =>
        historyPageSchema.parse(await (await callAs(own, world, 'viewer', historyPath)).json())
          .entries
      // Matching changes nothing, so it isn't in the history.
      expect(await entries()).toEqual([])

      const accept = [{ file: changed.id, person: changed.id }]
      expect((await apply(world, importId, { treeVersion: 0, accept }, 'owner', own)).status).toBe(
        202,
      )
      expect(await entries()).toMatchObject([
        {
          kind: 'import',
          importId,
          outcome: 'done',
          by: { kind: 'member' },
          counts: { people: 0, families: 0, sources: 0 },
          changed: { people: 1, families: 0, sources: 0 },
        },
      ])

      await handleStreamEvent(
        { copies: history, files: { deleteFiles: () => Promise.resolve([]) } },
        { Records: await stream.drain() },
      )
      const personPath = `/api/trees/${world.tree.treeId}/people/${changed.id}/history`
      const page = recordHistoryPageSchema.parse(
        await (await callAs(own, world, 'viewer', personPath)).json(),
      )
      expect(page.changes).toHaveLength(1)
      expect(page.changes[0]).toMatchObject({
        entry: { kind: 'import', importId },
        before: { version: 1 },
        after: { version: 2, notes: expect.arrayContaining(['A made-up note']) as string[] },
      })
    } finally {
      await streamed.drop()
    }
  })
})

// --- Privacy ---

describe('what is logged', () => {
  it('is IDs, counts and durations, never names or text from the file', async () => {
    const logged: string[] = []
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '))
      })
    }
    const world = await seedSample()
    const { importId, job, proposal } = await reviewing(world, await download(world))
    await apply(world, importId, { treeVersion: job.treeVersion, accept: accepting(proposal) })
    await jobIn(world, importId, 'done')

    const all = logged.join('\n')
    expect(all).toContain('import_matched')
    expect(all).toContain('import_applied')
    expect(all).toMatch(/"durationMs":\d+/)
    const words = world.sample.imported.people
      .flatMap(({ names }) => names.flatMap(({ given, surname }) => [given, surname]))
      .filter((word): word is string => word !== undefined && word.length >= 4)
    expect(words.length).toBeGreaterThan(20)
    for (const word of words) expect(all).not.toContain(word)
  })
})
