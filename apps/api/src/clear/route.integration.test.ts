import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  apiErrorSchema,
  clearJobSchema,
  startImportResponseSchema,
  treeGraphSchema,
} from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createDynamoImportRepository } from '../imports/dynamodb.ts'
import { runImport } from '../imports/run.ts'
import { IMPORT_TIMEOUT_SECONDS } from '../imports/state.ts'
import { createLocalApp } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { importSampleFamily } from '../testing/sample.ts'
import { createMemoryUploadStore } from '../testing/uploads.ts'
import { createDynamoClearRepository } from './dynamodb.ts'
import type { ClearRequest } from './event.ts'
import { CLEAR_TIMEOUT_SECONDS } from './state.ts'

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

/** Runs each clear in the request, as the local server does, so tests see it finished. */
const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const imports = createDynamoImportRepository(table)
const clears = createDynamoClearRepository(table)

/** An app whose clear function never runs, so clears stay running. */
function idleApp() {
  const startClear = vi.fn<(request: ClearRequest) => Promise<void>>(() => Promise.resolve())
  return { app: createLocalApp(table, { startClear }), startClear }
}

// seedWorld names the tree 'Test tree' and the other tree 'Other tree'.
const TREE_NAME = 'Test tree'

function clear(
  world: TestWorld,
  body: unknown = { confirm: TREE_NAME },
  caller: Caller = 'owner',
  target: typeof app = app,
) {
  return callAs(target, world, caller, `/api/trees/${world.tree.treeId}/clears`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function getClear(world: TestWorld, clearId: string, caller: Caller = 'owner') {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/clears/${clearId}`)
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

/** A world whose tree holds the sample family, records kept raw and a finished import job. */
async function filledWorld() {
  const world = await seedWorld(table)
  await importSampleFamily(table, world.tree.treeId)
  await records.putRawRecords(world.tree.treeId, [
    { tag: 'REPO', xref: '@R1@', children: [] },
    { tag: 'SUBM', xref: '@U1@', children: [] },
  ])
  await imports.create({
    treeId: world.tree.treeId,
    id: randomUUID(),
    state: 'failed',
    createdBy: world.users.owner,
    size: 100,
    createdAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    failure: 'unreadable_file',
  })
  return world
}

async function contents(treeId: string) {
  const [people, families, sources, raw, jobs] = await Promise.all([
    records.list(treeId, 'person'),
    records.list(treeId, 'family'),
    records.list(treeId, 'source'),
    records.listRawRecords(treeId),
    imports.list(treeId),
  ])
  return {
    people: people.length,
    families: families.length,
    sources: sources.length,
    rawRecords: raw.length,
    imports: jobs.length,
  }
}

const FILLED = { people: 40, families: 15, sources: 3, rawRecords: 2, imports: 1 }
const EMPTY = { people: 0, families: 0, sources: 0, rawRecords: 0, imports: 0 }

function edit(world: TestWorld) {
  return callAs(app, world, 'editor', `/api/trees/${world.tree.treeId}/changes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      changes: [
        { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
      ],
    }),
  })
}

function startImport(world: TestWorld, size: number) {
  return callAs(app, world, 'owner', `/api/trees/${world.tree.treeId}/imports`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ size }),
  })
}

describe('who may clear a tree', () => {
  it.each(accessCases('owner', 202))('a %s gets %i', async (caller, status) => {
    const world = await filledWorld()
    expect((await clear(world, { confirm: TREE_NAME }, caller)).status).toBe(status)
    expect(await contents(world.tree.treeId)).toEqual(status === 202 ? EMPTY : FILLED)
  })

  it("can't clear another tree from their own, even with its name", async () => {
    const world = await filledWorld()
    const response = await clear(world, { confirm: 'Other tree' }, 'otherTreeMember')
    expect(response.status).toBe(403)
    expect(await contents(world.tree.treeId)).toEqual(FILLED)
  })
})

describe('who may follow a clear', () => {
  it.each(accessCases('owner'))('a %s gets %i', async (caller, status) => {
    const world = await seedWorld(table)
    const { id } = clearJobSchema.parse(await (await clear(world)).json())
    expect((await getClear(world, id, caller)).status).toBe(status)
  })

  it("can't follow another tree's clear through their own tree", async () => {
    const world = await seedWorld(table)
    const { id } = clearJobSchema.parse(await (await clear(world)).json())
    const response = await callAs(
      app,
      world,
      'otherTreeMember',
      `/api/trees/${world.otherTree.treeId}/clears/${id}`,
    )
    expect(await errorOf(response, 404)).toEqual({ error: 'not_found' })
  })
})

describe('starting a clear', () => {
  it('answers 202 with the running job, and starts the clear function with only IDs', async () => {
    const world = await filledWorld()
    const { app: idle, startClear } = idleApp()

    const response = await clear(world, { confirm: TREE_NAME }, 'owner', idle)
    expect(response.status).toBe(202)
    const job = clearJobSchema.parse(await response.json())
    expect(job.state).toBe('running')
    expect(startClear).toHaveBeenCalledTimes(1)
    expect(startClear.mock.calls[0]?.[0]).toEqual({ treeId: world.tree.treeId, clearId: job.id })
    // Nothing is deleted until the function runs.
    expect(await contents(world.tree.treeId)).toEqual(FILLED)
  })

  it('shows the job as done with the counts once the function has run', async () => {
    const world = await filledWorld()
    const { id } = clearJobSchema.parse(await (await clear(world)).json())

    const followed = await getClear(world, id)
    expect(followed.status).toBe(200)
    expect(clearJobSchema.parse(await followed.json())).toMatchObject({
      id,
      state: 'done',
      deleted: FILLED,
    })
  })

  it('leaves the tree and its members, who then see an empty graph at the new version', async () => {
    const world = await filledWorld()
    await clear(world)

    const response = await callAs(app, world, 'viewer', `/api/trees/${world.tree.treeId}/graph`)
    expect(response.status).toBe(200)
    const graph = treeGraphSchema.parse(await response.json())
    expect(graph.people).toEqual([])
    expect(graph.families).toEqual([])
    expect(graph.treeVersion).toBe(1)

    const me = await callAs(app, world, 'owner', '/api/me')
    expect(await me.json()).toMatchObject({
      trees: [{ treeId: world.tree.treeId, name: TREE_NAME, role: 'owner' }],
    })
  })

  it('fails the job and frees the tree when the clear function cannot be started', async () => {
    const world = await filledWorld()
    const startClear = vi.fn(() => Promise.reject(new Error('Lambda refused')))
    const broken = createLocalApp(table, { startClear })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await clear(world, { confirm: TREE_NAME }, 'owner', broken)
    expect(await errorOf(response, 500)).toEqual({ error: 'internal_error' })
    expect(await records.runningJob(world.tree.treeId)).toBeUndefined()
    expect((await edit(world)).status).toBe(200)
    expect(await contents(world.tree.treeId)).toEqual({ ...FILLED, sources: 4 })
  })

  it('logs the tree and job IDs only', async () => {
    const logged: string[] = []
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '))
      })
    }
    const world = await filledWorld()
    const { id } = clearJobSchema.parse(await (await clear(world)).json())

    const text = logged.join('\n')
    expect(text).toContain('clear_started')
    expect(text).toContain(world.tree.treeId)
    expect(text).toContain(id)
    expect(text).not.toContain(TREE_NAME)
    expect(text).not.toContain('confirm')
  })
})

describe('following a clear', () => {
  it('shows a clear still running past the timeout as failed with timed_out', async () => {
    const world = await seedWorld(table)
    const clearId = randomUUID()
    const longAgo = new Date(Date.now() - (CLEAR_TIMEOUT_SECONDS + 1) * 1000)
    await clears.start({
      treeId: world.tree.treeId,
      id: clearId,
      createdBy: world.users.owner,
      startedAt: longAgo,
    })

    const response = await getClear(world, clearId)
    expect(clearJobSchema.parse(await response.json())).toMatchObject({
      state: 'failed',
      failure: 'timed_out',
    })
  })

  it('answers 404 for a clear the tree never had', async () => {
    const world = await seedWorld(table)
    expect(await errorOf(await getClear(world, randomUUID()), 404)).toEqual({
      error: 'not_found',
    })
  })

  it('refuses a clear ID that is not a UUID', async () => {
    const world = await seedWorld(table)
    expect(await errorOf(await getClear(world, 'latest'), 400)).toEqual({
      error: 'invalid_request',
      issues: [{ path: ['clearId'], code: 'invalid_format' }],
    })
  })
})

describe('while a clear runs', () => {
  async function clearing() {
    const world = await filledWorld()
    const { app: idle } = idleApp()
    expect((await clear(world, { confirm: TREE_NAME }, 'owner', idle)).status).toBe(202)
    return world
  }

  it('refuses edits with 409 clear_in_progress', async () => {
    const world = await clearing()
    expect(await errorOf(await edit(world), 409)).toEqual({ error: 'clear_in_progress' })
  })

  it('refuses another clear with 409 clear_in_progress', async () => {
    const world = await clearing()
    expect(await errorOf(await clear(world), 409)).toEqual({ error: 'clear_in_progress' })
  })

  it('refuses to start an import with 409 clear_in_progress', async () => {
    const world = await clearing()
    expect(await errorOf(await startImport(world, 100), 409)).toEqual({
      error: 'clear_in_progress',
    })
  })

  it('still lets members read the graph', async () => {
    const world = await clearing()
    const response = await callAs(app, world, 'viewer', `/api/trees/${world.tree.treeId}/graph`)
    expect(response.status).toBe(200)
  })
})

describe('confirming', () => {
  it.each([
    ['a different name', 'Another tree'],
    ['the name in other letter case', 'test tree'],
    ['the name with a space after it', 'Test tree '],
    ['an empty name', ''],
  ])('refuses %s with 400 confirmation_mismatch, and starts nothing', async (_, confirm) => {
    const world = await filledWorld()
    const { app: idle, startClear } = idleApp()
    expect(await errorOf(await clear(world, { confirm }, 'owner', idle), 400)).toEqual({
      error: 'confirmation_mismatch',
    })
    expect(startClear).not.toHaveBeenCalled()
    expect(await records.runningJob(world.tree.treeId)).toBeUndefined()
    expect(await contents(world.tree.treeId)).toEqual(FILLED)
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(0)
  })

  it.each([
    ['no confirmation', {}, [['confirm']]],
    ['a confirmation that is not text', { confirm: 1 }, [['confirm']]],
    ['an unknown field', { confirm: TREE_NAME, all: true }, [[]]],
  ])('refuses %s with 400 invalid_request, and starts nothing', async (_, body, paths) => {
    const world = await filledWorld()
    const error = await errorOf(await clear(world, body), 400)
    expect(error.error).toBe('invalid_request')
    expect(error.issues?.map((issue) => issue.path)).toEqual(paths)
    expect(await contents(world.tree.treeId)).toEqual(FILLED)
  })

  it('refuses a body that is not JSON', async () => {
    const world = await filledWorld()
    expect(await errorOf(await clear(world, '{"confirm":'), 400)).toEqual({
      error: 'invalid_request',
      issues: [{ path: [], code: 'invalid_json' }],
    })
  })
})

describe('clearing and importing', () => {
  const sample = () =>
    readFile(new URL('../../../../fixtures/synthetic/sample-family-5.5.1.ged', import.meta.url))

  async function uploadFor(world: TestWorld, bytes: Uint8Array) {
    const response = await startImport(world, bytes.length)
    expect(response.status).toBe(201)
    const { importId } = startImportResponseSchema.parse(await response.json())
    const key = `imports/${world.tree.treeId}/${importId}`
    return { importId, upload: { treeId: world.tree.treeId, importId, key, size: bytes.length } }
  }

  function waitingImport(world: TestWorld) {
    return {
      treeId: world.tree.treeId,
      id: randomUUID(),
      state: 'waiting' as const,
      createdBy: world.users.owner,
      size: 100,
      createdAt: new Date().toISOString(),
      uploadExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    }
  }

  it('refuses while an import runs, with 409 import_in_progress, and starts nothing', async () => {
    const world = await filledWorld()
    const job = waitingImport(world)
    await imports.create(job)
    await imports.start(world.tree.treeId, job.id, new Date())
    const { app: idle, startClear } = idleApp()

    const response = await clear(world, { confirm: TREE_NAME }, 'owner', idle)
    expect(await errorOf(response, 409)).toEqual({ error: 'import_in_progress' })
    expect(startClear).not.toHaveBeenCalled()
    expect(await contents(world.tree.treeId)).toEqual({ ...FILLED, imports: 2 })
  })

  it('clears once a run is past the import timeout', async () => {
    const world = await filledWorld()
    const job = waitingImport(world)
    await imports.create(job)
    await imports.start(
      world.tree.treeId,
      job.id,
      new Date(Date.now() - (IMPORT_TIMEOUT_SECONDS + 1) * 1000),
    )
    expect((await clear(world)).status).toBe(202)
    expect(await contents(world.tree.treeId)).toEqual(EMPTY)
  })

  it('deletes a job waiting for its upload, so the upload is skipped when it arrives', async () => {
    const world = await seedWorld(table)
    const bytes = await sample()
    const { upload } = await uploadFor(world, bytes)
    await clear(world)

    const files = createMemoryUploadStore()
    files.put(upload.key, bytes)
    expect(await runImport({ records, imports, files }, upload)).toBe('skipped')
    expect(await records.hasRecords(world.tree.treeId)).toBe(false)
  })

  it('lets the owner import again after clearing', async () => {
    const world = await seedWorld(table)
    const bytes = await sample()
    const files = createMemoryUploadStore()
    const first = await uploadFor(world, bytes)
    files.put(first.upload.key, bytes)
    expect(await runImport({ records, imports, files }, first.upload)).toBe('done')

    expect((await clear(world)).status).toBe(202)

    const second = await uploadFor(world, bytes)
    files.put(second.upload.key, bytes)
    expect(await runImport({ records, imports, files }, second.upload)).toBe('done')
    expect(await contents(world.tree.treeId)).toEqual({ ...FILLED, imports: 1 })
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(3)
  })
})
