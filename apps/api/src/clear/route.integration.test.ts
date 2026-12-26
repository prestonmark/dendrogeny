import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  apiErrorSchema,
  clearTreeResponseSchema,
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

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const imports = createDynamoImportRepository(table)

// seedWorld names the tree 'Test tree' and the other tree 'Other tree'.
const TREE_NAME = 'Test tree'

function clear(world: TestWorld, body: unknown = { confirm: TREE_NAME }, caller: Caller = 'owner') {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/clear`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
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
  // The other tree has records of its own, which must survive.
  await records.write(world.otherTree.treeId, [
    { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
  ])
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

describe('who may clear a tree', () => {
  it.each(accessCases('owner'))('a %s gets %i', async (caller, status) => {
    const world = await filledWorld()
    expect((await clear(world, { confirm: TREE_NAME }, caller)).status).toBe(status)
    expect(await contents(world.tree.treeId)).toEqual(status === 200 ? EMPTY : FILLED)
  })

  it("can't clear another tree from their own, even with its name", async () => {
    const world = await filledWorld()
    const response = await clear(world, { confirm: 'Other tree' }, 'otherTreeMember')
    expect(response.status).toBe(403)
    expect(await contents(world.tree.treeId)).toEqual(FILLED)
  })
})

describe('clearing', () => {
  it('deletes every person, family, source, record kept raw and import job', async () => {
    const world = await filledWorld()
    const before = await records.getTreeVersion(world.tree.treeId)

    const response = await clear(world)
    expect(response.status).toBe(200)
    expect(clearTreeResponseSchema.parse(await response.json())).toEqual({
      treeVersion: (before ?? 0) + 1,
      deleted: FILLED,
    })
    expect(await contents(world.tree.treeId)).toEqual(EMPTY)
    expect(await records.hasRecords(world.tree.treeId)).toBe(false)
  })

  it('keeps the tree and its members, who then see an empty graph at the new version', async () => {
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

  it("leaves another tree's records alone", async () => {
    const world = await filledWorld()
    await clear(world)
    expect(await records.list(world.otherTree.treeId, 'source')).toHaveLength(1)
  })

  it('clears an empty tree too, increasing its version', async () => {
    const world = await seedWorld(table)
    const response = await clear(world)
    expect(clearTreeResponseSchema.parse(await response.json())).toEqual({
      treeVersion: 1,
      deleted: EMPTY,
    })
  })

  it('logs the tree ID and counts only', async () => {
    const logged: string[] = []
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '))
      })
    }
    const world = await filledWorld()
    await clear(world)

    const text = logged.join('\n')
    expect(text).toContain(world.tree.treeId)
    expect(text).toContain('"people":40')
    expect(text).not.toContain(TREE_NAME)
    expect(text).not.toContain('confirm')
  })

  it('clears 10,000 records well within the API function’s 10 seconds', async () => {
    const world = await seedWorld(table)
    await records.putMany(
      world.tree.treeId,
      Array.from({ length: 10_000 }, (_, index) => ({
        type: 'source' as const,
        record: { id: randomUUID(), title: `Register ${String(index)}` },
      })),
    )
    const started = Date.now()
    const response = await clear(world)
    const elapsed = Date.now() - started

    expect(clearTreeResponseSchema.parse(await response.json()).deleted.sources).toBe(10_000)
    expect(await records.hasRecords(world.tree.treeId)).toBe(false)
    expect(elapsed).toBeLessThan(10_000)
  }, 120_000)
})

describe('confirming', () => {
  it.each([
    ['a different name', 'Another tree'],
    ['the name in other letter case', 'test tree'],
    ['the name with a space after it', 'Test tree '],
    ['an empty name', ''],
  ])('refuses %s with 400 confirmation_mismatch, and deletes nothing', async (_, confirm) => {
    const world = await filledWorld()
    expect(await errorOf(await clear(world, { confirm }), 400)).toEqual({
      error: 'confirmation_mismatch',
    })
    expect(await contents(world.tree.treeId)).toEqual(FILLED)
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(0)
  })

  it.each([
    ['no confirmation', {}, [['confirm']]],
    ['a confirmation that is not text', { confirm: 1 }, [['confirm']]],
    ['an unknown field', { confirm: TREE_NAME, all: true }, [[]]],
  ])('refuses %s with 400 invalid_request, and deletes nothing', async (_, body, paths) => {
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
  async function startImport(world: TestWorld, bytes: Uint8Array) {
    const response = await callAs(app, world, 'owner', `/api/trees/${world.tree.treeId}/imports`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ size: bytes.length }),
    })
    expect(response.status).toBe(201)
    const { importId } = startImportResponseSchema.parse(await response.json())
    const key = `imports/${world.tree.treeId}/${importId}`
    return { importId, upload: { treeId: world.tree.treeId, importId, key, size: bytes.length } }
  }

  it('refuses while an import runs, with 409 import_in_progress, and deletes nothing', async () => {
    const world = await filledWorld()
    const job = {
      treeId: world.tree.treeId,
      id: randomUUID(),
      state: 'waiting' as const,
      createdBy: world.users.owner,
      size: 100,
      createdAt: new Date().toISOString(),
      uploadExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    }
    await imports.create(job)
    await imports.start(world.tree.treeId, job.id, new Date())

    expect(await errorOf(await clear(world), 409)).toEqual({ error: 'import_in_progress' })
    expect(await contents(world.tree.treeId)).toEqual({ ...FILLED, imports: 2 })
  })

  it('clears once a run is past the import timeout', async () => {
    const world = await filledWorld()
    const job = {
      treeId: world.tree.treeId,
      id: randomUUID(),
      state: 'waiting' as const,
      createdBy: world.users.owner,
      size: 100,
      createdAt: new Date().toISOString(),
      uploadExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    }
    await imports.create(job)
    await imports.start(
      world.tree.treeId,
      job.id,
      new Date(Date.now() - (IMPORT_TIMEOUT_SECONDS + 1) * 1000),
    )
    expect((await clear(world)).status).toBe(200)
    expect(await contents(world.tree.treeId)).toEqual(EMPTY)
  })

  it('deletes a job waiting for its upload, so the upload is skipped when it arrives', async () => {
    const world = await seedWorld(table)
    const bytes = await readFile(
      new URL('../../../../fixtures/synthetic/sample-family-5.5.1.ged', import.meta.url),
    )
    const { upload } = await startImport(world, bytes)
    await clear(world)

    const files = createMemoryUploadStore()
    files.put(upload.key, bytes)
    expect(await runImport({ records, imports, files }, upload)).toBe('skipped')
    expect(await records.hasRecords(world.tree.treeId)).toBe(false)
  })

  it('lets the owner import again after clearing', async () => {
    const world = await seedWorld(table)
    const bytes = await readFile(
      new URL('../../../../fixtures/synthetic/sample-family-5.5.1.ged', import.meta.url),
    )
    const files = createMemoryUploadStore()
    const first = await startImport(world, bytes)
    files.put(first.upload.key, bytes)
    expect(await runImport({ records, imports, files }, first.upload)).toBe('done')

    expect((await clear(world)).status).toBe(200)

    const second = await startImport(world, bytes)
    files.put(second.upload.key, bytes)
    expect(await runImport({ records, imports, files }, second.upload)).toBe('done')
    expect(await contents(world.tree.treeId)).toEqual({
      people: 40,
      families: 15,
      sources: 3,
      rawRecords: 2,
      imports: 1,
    })
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(3)
  })
})
