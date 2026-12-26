import { randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  importJobSchema,
  startImportResponseSchema,
  type ImportJobReport,
} from '@dendrogeny/domain'
import { afterAll, describe, expect, it } from 'vitest'
import { createLocalApp, LOCAL_TRANSFERS_BUCKET } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { createDynamoImportRepository } from './dynamodb.ts'
import type { StoredImportJob } from './repository.ts'
import { IMPORT_TIMEOUT_SECONDS, UPLOAD_LINK_SECONDS } from './state.ts'
import { decodeUploadPolicy } from './uploads.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const app = createLocalApp(table)
const imports = createDynamoImportRepository(table)
const records = createDynamoRecordRepository(table)

const importsPath = (world: TestWorld) => `/api/trees/${world.tree.treeId}/imports`

function start(world: TestWorld, body: unknown = { size: 4096 }, caller: Caller = 'owner') {
  return callAs(app, world, caller, importsPath(world), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function started(world: TestWorld, size = 4096) {
  const response = await start(world, { size })
  expect(response.status).toBe(201)
  return startImportResponseSchema.parse(await response.json())
}

function read(world: TestWorld, importId: string, caller: Caller = 'owner') {
  return callAs(app, world, caller, `${importsPath(world)}/${importId}`)
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

/** A job stored as if it was started earlier, for the states the import function will set. */
async function storedJob(world: TestWorld, fields: Partial<StoredImportJob>) {
  const job = {
    treeId: world.tree.treeId,
    id: randomUUID(),
    createdBy: world.users.owner,
    size: 4096,
    createdAt: secondsAgo(60),
    state: 'waiting',
    uploadExpiresAt: secondsAgo(60 - UPLOAD_LINK_SECONDS),
    ...fields,
  } as StoredImportJob
  await imports.create(job)
  return job
}

const report: ImportJobReport = {
  counts: { people: 3, families: 1, sources: 1, citations: 2, notes: 0 },
  unusedSharedNotes: 0,
  restrictedRecords: 1,
  droppedChangeStamps: 4,
  keptRaw: [{ tag: '_UID', count: 3 }],
  warnings: [],
  problems: [{ code: 'bad-level', count: 1, lineNumbers: [7] }],
}

// Each test gets trees of its own, so one test's jobs don't block another's.

describe('who may import', () => {
  it.each(accessCases('owner', 201))('a %s gets %i when starting one', async (caller, status) => {
    const world = await seedWorld(table)
    expect((await start(world, { size: 4096 }, caller)).status).toBe(status)
  })

  it.each(accessCases('owner'))("a %s gets %i reading one's state", async (caller, status) => {
    const world = await seedWorld(table)
    const job = await storedJob(world, {})
    expect((await read(world, job.id, caller)).status).toBe(status)
  })

  it("can't read another tree's job from their own tree", async () => {
    const world = await seedWorld(table)
    const theirs = await storedJob(world, { treeId: world.otherTree.treeId })
    // otherTreeMember owns the other tree, and asks for its job under this one: 403.
    expect((await read(world, theirs.id, 'otherTreeMember')).status).toBe(403)
    // This tree's owner asks for it under this tree, where it isn't: 404.
    expect(await errorOf(await read(world, theirs.id), 404)).toEqual({ error: 'not_found' })
  })
})

describe('starting an import', () => {
  it('creates a waiting job and an upload link for its key only', async () => {
    const world = await seedWorld(table)
    const before = Date.now()
    const { importId, upload, expiresAt } = await started(world, 5000)

    expect(upload.url).toBe(`https://${LOCAL_TRANSFERS_BUCKET}.s3.us-east-2.amazonaws.com/`)
    expect(upload.fields.key).toBe(`imports/${world.tree.treeId}/${importId}`)
    const policy = decodeUploadPolicy(upload.fields)
    expect(policy.conditions).toContainEqual({ key: `imports/${world.tree.treeId}/${importId}` })
    expect(policy.conditions).toContainEqual(['content-length-range', 1, 5000])

    const expiry = Date.parse(expiresAt)
    expect(expiry).toBeGreaterThanOrEqual(before + UPLOAD_LINK_SECONDS * 1000 - 1000)
    expect(expiry).toBeLessThanOrEqual(Date.now() + UPLOAD_LINK_SECONDS * 1000)
    expect(Math.abs(Date.parse(policy.expiration) - expiry)).toBeLessThanOrEqual(2000)

    expect(await imports.get(world.tree.treeId, importId)).toMatchObject({
      state: 'waiting',
      createdBy: world.users.owner,
      size: 5000,
      uploadExpiresAt: expiresAt,
    })
  })

  it("gives each import its own ID, under its own tree's key", async () => {
    const one = await seedWorld(table)
    const two = await seedWorld(table)
    const first = await started(one)
    const second = await started(two)
    expect(first.importId).not.toBe(second.importId)
    expect(second.upload.fields.key).toBe(`imports/${two.tree.treeId}/${second.importId}`)
  })

  it.each([
    ['a person', 'person'],
    ['only a source', 'source'],
  ] as const)('refuses a tree with %s: 409 tree_not_empty', async (_, type) => {
    const world = await seedWorld(table)
    await records.write(world.tree.treeId, [
      type === 'person'
        ? { action: 'create', type, record: { id: randomUUID(), sex: 'unknown', names: [] } }
        : { action: 'create', type, record: { id: randomUUID(), title: 'Register' } },
    ])
    expect(await errorOf(await start(world), 409)).toEqual({ error: 'tree_not_empty' })
    expect(await imports.list(world.tree.treeId)).toEqual([])
  })

  it("isn't stopped by another tree's records", async () => {
    const world = await seedWorld(table)
    await records.write(world.otherTree.treeId, [
      { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
    ])
    await started(world)
  })

  it('refuses while another import waits for its upload: 409 import_in_progress', async () => {
    const world = await seedWorld(table)
    await started(world)
    expect(await errorOf(await start(world), 409)).toEqual({ error: 'import_in_progress' })
    expect(await imports.list(world.tree.treeId)).toHaveLength(1)
  })

  it('refuses while another import runs', async () => {
    const world = await seedWorld(table)
    await storedJob(world, { state: 'running', startedAt: secondsAgo(30) })
    expect(await errorOf(await start(world), 409)).toEqual({ error: 'import_in_progress' })
  })

  it("starts once the last link expired unused, or a run timed out, failed or didn't", async () => {
    for (const fields of [
      { state: 'waiting', uploadExpiresAt: secondsAgo(1) },
      { state: 'running', startedAt: secondsAgo(IMPORT_TIMEOUT_SECONDS + 1) },
      { state: 'failed', finishedAt: secondsAgo(1), failure: 'unreadable_file' },
    ] as Partial<StoredImportJob>[]) {
      const world = await seedWorld(table)
      await storedJob(world, fields)
      await started(world)
    }
  })

  it.each([
    ['no size', {}, ['size']],
    ['an empty file', { size: 0 }, ['size']],
    ['a file over 20 MB', { size: 20_000_001 }, ['size']],
    ['a size as text', { size: '4096' }, ['size']],
    ['a file name', { size: 4096, name: 'family.ged' }, []],
  ])('refuses %s with 400, by path, and starts nothing', async (_, body, path) => {
    const world = await seedWorld(table)
    const error = await errorOf(await start(world, body), 400)
    expect(error.error).toBe('invalid_request')
    expect(error.issues?.map((issue) => issue.path)).toEqual([path])
    expect(JSON.stringify(error)).not.toContain('family.ged')
    expect(await imports.list(world.tree.treeId)).toEqual([])
  })

  it('refuses a body that is not JSON', async () => {
    const world = await seedWorld(table)
    expect(await errorOf(await start(world, '{"size":'), 400)).toEqual({
      error: 'invalid_request',
      issues: [{ path: [], code: 'invalid_json' }],
    })
  })
})

describe("reading an import's state", () => {
  it('shows a new job waiting for its upload, without who started it or the size', async () => {
    const world = await seedWorld(table)
    const { importId, expiresAt } = await started(world)

    const response = await read(world, importId)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body: unknown = await response.json()
    expect(importJobSchema.parse(body)).toMatchObject({
      id: importId,
      state: 'waiting',
      uploadExpiresAt: expiresAt,
    })
    expect(Object.keys(body as object).sort()).toEqual(
      ['createdAt', 'id', 'state', 'uploadExpiresAt'].sort(),
    )
  })

  it('shows a finished job with its report', async () => {
    const world = await seedWorld(table)
    const startedAt = secondsAgo(50)
    const finishedAt = secondsAgo(40)
    const job = await storedJob(world, { state: 'done', startedAt, finishedAt, report })
    expect(importJobSchema.parse(await (await read(world, job.id)).json())).toEqual({
      id: job.id,
      state: 'done',
      createdAt: job.createdAt,
      startedAt,
      finishedAt,
      report,
    })
  })

  it('shows an unused, expired link as failed with not_uploaded', async () => {
    const world = await seedWorld(table)
    const job = await storedJob(world, { uploadExpiresAt: secondsAgo(1) })
    expect(importJobSchema.parse(await (await read(world, job.id)).json())).toMatchObject({
      state: 'failed',
      failure: 'not_uploaded',
    })
  })

  it('shows a run past the timeout as failed with timed_out', async () => {
    const world = await seedWorld(table)
    const job = await storedJob(world, {
      state: 'running',
      startedAt: secondsAgo(IMPORT_TIMEOUT_SECONDS + 1),
    })
    expect(importJobSchema.parse(await (await read(world, job.id)).json())).toMatchObject({
      state: 'failed',
      failure: 'timed_out',
    })
  })

  it('gives 404 for an unknown job, and 400 naming the field for a malformed ID', async () => {
    const world = await seedWorld(table)
    expect(await errorOf(await read(world, randomUUID()), 404)).toEqual({ error: 'not_found' })
    expect(await errorOf(await read(world, 'not-an-id'), 400)).toEqual({
      error: 'invalid_request',
      issues: [{ path: ['importId'], code: 'invalid_format' }],
    })
  })
})
