import { randomUUID } from 'node:crypto'
import { QueryCommand } from '@aws-sdk/lib-dynamodb'
import {
  apiErrorSchema,
  clearJobSchema,
  meSchema,
  treeGraphSchema,
  treeSummarySchema,
} from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { ClearRequest } from '../clear/event.ts'
import { createDynamoImportRepository } from '../imports/dynamodb.ts'
import { createLocalApp } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller, type SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { importSampleFamily } from '../testing/sample.ts'
import { createDynamoTreeRepository } from './dynamodb.ts'

// Creating and deleting trees (#109). An owner of any tree may create another, up to 20; an
// owner deletes a tree, confirmed with its exact name, unless it's the only one they own.

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

/** Runs each deletion in the request, as the local server does, so tests see it finished. */
const app = createLocalApp(table)
const trees = createDynamoTreeRepository(table)
const records = createDynamoRecordRepository(table)
const imports = createDynamoImportRepository(table)

/** An app whose clear function never runs, so deletions stay running. */
function idleApp() {
  const startClear = vi.fn<(request: ClearRequest) => Promise<void>>(() => Promise.resolve())
  return { app: createLocalApp(table, { startClear }), startClear }
}

const TREE_NAME = 'Test tree'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function json(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

function create(world: TestWorld, caller: Caller, body: unknown = { name: 'Scenario tree' }) {
  return callAs(app, world, caller, '/api/trees', json(body))
}

function deleteTree(
  world: TestWorld,
  caller: Caller = 'owner',
  body: unknown = { confirm: TREE_NAME },
  target: typeof app = app,
) {
  return callAs(target, world, caller, `/api/trees/${world.tree.treeId}/deletions`, json(body))
}

function getDeletion(world: TestWorld, deletionId: string, caller: Caller = 'owner') {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/deletions/${deletionId}`)
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

async function treesOf(world: TestWorld, caller: SignedInCaller) {
  const response = await callAs(app, world, caller, '/api/me')
  return meSchema.parse(await response.json()).trees
}

/** Gives the world's owner a second tree, so the tree under test isn't the only one they own. */
async function withSpareTree(world: TestWorld) {
  const spare = { treeId: randomUUID(), name: 'Spare tree' }
  await trees.createTreeWithOwner(spare, {
    treeId: spare.treeId,
    userId: world.users.owner,
    role: 'owner',
  })
  return spare
}

/** A world whose tree holds the sample family and an import job, with a spare for its owner. */
async function filledWorld() {
  const world = await seedWorld(table)
  await withSpareTree(world)
  await importSampleFamily(table, world.tree.treeId)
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

/** The sort keys of every item left under a tree's partition key. */
async function itemsUnder(treeId: string): Promise<string[]> {
  const { Items = [] } = await table.client.send(
    new QueryCommand({
      TableName: table.tableName,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': `TREE#${treeId}` },
      ConsistentRead: true,
    }),
  )
  return Items.map((item) => String(item.SK))
}

describe('creating a tree', () => {
  describe('who may create one', () => {
    it.each<[Caller, number]>([
      ['owner', 201],
      // Owns a tree of their own, so may create more.
      ['otherTreeMember', 201],
      ['editor', 403],
      ['viewer', 403],
      ['nonMember', 403],
      ['signedOut', 401],
    ])('a %s gets %i', async (caller, status) => {
      const world = await seedWorld(table)
      expect((await create(world, caller)).status).toBe(status)
    })
  })

  it('makes the caller its owner, and answers with its summary', async () => {
    const world = await seedWorld(table)
    const response = await create(world, 'owner', { name: 'Scenario tree' })
    expect(response.status).toBe(201)
    const created = treeSummarySchema.parse(await response.json())
    expect(created).toEqual({
      treeId: expect.stringMatching(UUID) as unknown,
      name: 'Scenario tree',
      role: 'owner',
    })
    expect(await treesOf(world, 'owner')).toContainEqual(created)
  })

  it('starts empty, at version 0', async () => {
    const world = await seedWorld(table)
    const { treeId } = treeSummarySchema.parse(await (await create(world, 'owner')).json())
    const response = await callAs(app, world, 'owner', `/api/trees/${treeId}/graph`)
    expect(treeGraphSchema.parse(await response.json())).toEqual({
      treeVersion: 0,
      people: [],
      families: [],
    })
  })

  it("belongs to no one else: the old tree's members neither see nor reach it", async () => {
    const world = await seedWorld(table)
    const { treeId } = treeSummarySchema.parse(await (await create(world, 'owner')).json())
    for (const caller of ['editor', 'viewer', 'otherTreeMember'] as const) {
      expect((await treesOf(world, caller)).map((tree) => tree.treeId)).not.toContain(treeId)
      expect((await callAs(app, world, caller, `/api/trees/${treeId}/graph`)).status).toBe(403)
    }
  })

  it('trims the name', async () => {
    const world = await seedWorld(table)
    const response = await create(world, 'owner', { name: '  Scenario tree  ' })
    expect(treeSummarySchema.parse(await response.json()).name).toBe('Scenario tree')
  })

  it.each([
    ['a blank name', { name: '   ' }],
    ['a name over 100 characters', { name: 'x'.repeat(101) }],
    ['a name with a web address (#144)', { name: 'Verify your account at example.com' }],
    ['no name', {}],
    ['anything else', { name: 'Tree', role: 'viewer' }],
  ])('refuses %s, creating nothing', async (_, body) => {
    const world = await seedWorld(table)
    const error = await errorOf(await create(world, 'owner', body), 400)
    expect(error.error).toBe('invalid_request')
    expect(await treesOf(world, 'owner')).toHaveLength(1)
  })

  it('refuses a body that is not JSON, or too large', async () => {
    const world = await seedWorld(table)
    expect((await errorOf(await create(world, 'owner', '{'), 400)).error).toBe('invalid_request')
    const large = { name: 'Tree', padding: 'x'.repeat(5_000) }
    expect((await errorOf(await create(world, 'owner', large), 413)).error).toBe(
      'request_too_large',
    )
  })

  it('stops at 20 trees owned, counting only trees the caller owns', async () => {
    const world = await seedWorld(table)
    // The owner owns one tree already; give them 18 more, then create the 20th.
    for (let n = 0; n < 18; n++) await withSpareTree(world)
    expect((await create(world, 'owner')).status).toBe(201)

    const error = await errorOf(await create(world, 'owner'), 409)
    expect(error.error).toBe('tree_limit')
    expect((await treesOf(world, 'owner')).filter((tree) => tree.role === 'owner')).toHaveLength(20)
  })

  it('logs the new tree ID, never its name', async () => {
    const world = await seedWorld(table)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const { treeId } = treeSummarySchema.parse(
      await (await create(world, 'owner', { name: 'Secret scenario' })).json(),
    )
    const logged = info.mock.calls.map((call) => String(call[0])).join('\n')
    expect(logged).toContain('"event":"tree_created"')
    expect(logged).toContain(treeId)
    expect(logged).not.toContain('Secret scenario')
  })
})

describe('deleting a tree', () => {
  describe('who may delete one', () => {
    it.each(accessCases('owner', 202))('a %s gets %i', async (caller, status) => {
      const world = await filledWorld()
      expect((await deleteTree(world, caller)).status).toBe(status)
      expect(
        (await treesOf(world, 'owner')).map((tree) => tree.treeId).includes(world.tree.treeId),
      ).toBe(status !== 202)
    })

    it("can't delete another tree from their own, even with its name", async () => {
      const world = await filledWorld()
      const response = await deleteTree(world, 'otherTreeMember', { confirm: 'Other tree' })
      expect(response.status).toBe(403)
      expect(await trees.getTree(world.tree.treeId)).toEqual(world.tree)
    })
  })

  it('removes every record, job and membership, then the tree, keeping only its own job', async () => {
    const world = await filledWorld()
    const response = await deleteTree(world)
    expect(response.status).toBe(202)
    const { id } = clearJobSchema.parse(await response.json())

    expect(await itemsUnder(world.tree.treeId)).toEqual([`CLEAR#${id}`])
    expect(await trees.getTree(world.tree.treeId)).toBeUndefined()
  })

  it("drops out of every member's list, and their links to it go", async () => {
    const world = await filledWorld()
    await deleteTree(world)
    for (const caller of ['owner', 'editor', 'viewer'] as const) {
      expect((await treesOf(world, caller)).map((tree) => tree.treeId)).not.toContain(
        world.tree.treeId,
      )
    }
    expect(
      (await callAs(app, world, 'editor', `/api/trees/${world.tree.treeId}/graph`)).status,
    ).toBe(403)
  })

  it("leaves the owner's other trees and other people's trees as they were", async () => {
    const world = await filledWorld()
    await deleteTree(world)
    expect((await treesOf(world, 'owner')).map((tree) => tree.name)).toEqual(['Spare tree'])
    expect(await records.list(world.otherTree.treeId, 'source')).toHaveLength(1)
    expect(await treesOf(world, 'otherTreeMember')).toHaveLength(1)
  })

  it("won't delete the only tree its owner owns, so they can still create one", async () => {
    const world = await seedWorld(table)
    await importSampleFamily(table, world.tree.treeId)
    const error = await errorOf(await deleteTree(world), 409)
    expect(error.error).toBe('last_owned_tree')
    expect(await trees.getTree(world.tree.treeId)).toEqual(world.tree)
    expect(await records.list(world.tree.treeId, 'person')).toHaveLength(40)
  })

  it.each([
    ['part of the name', 'Test'],
    ['the name in other letter case', 'test tree'],
    ['the name with a space after it', 'Test tree '],
  ])("won't delete for %s", async (_, confirm) => {
    const world = await filledWorld()
    const error = await errorOf(await deleteTree(world, 'owner', { confirm }), 400)
    expect(error.error).toBe('confirmation_mismatch')
    expect(await records.list(world.tree.treeId, 'person')).toHaveLength(40)
  })

  it('refuses a request that is not JSON or not just a confirmation', async () => {
    const world = await filledWorld()
    expect((await errorOf(await deleteTree(world, 'owner', '{'), 400)).error).toBe(
      'invalid_request',
    )
    expect(
      (await errorOf(await deleteTree(world, 'owner', { confirm: TREE_NAME, all: true }), 400))
        .error,
    ).toBe('invalid_request')
  })

  describe('a tree that is busy', () => {
    it('waits for a running import to finish', async () => {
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
      const error = await errorOf(await deleteTree(world), 409)
      expect(error.error).toBe('import_in_progress')
      expect(await trees.getTree(world.tree.treeId)).toEqual(world.tree)
    })

    it('waits for a clear or another deletion to finish', async () => {
      const world = await filledWorld()
      const idle = idleApp()
      expect((await deleteTree(world, 'owner', { confirm: TREE_NAME }, idle.app)).status).toBe(202)
      const error = await errorOf(
        await deleteTree(world, 'owner', { confirm: TREE_NAME }, idle.app),
        409,
      )
      expect(error.error).toBe('clear_in_progress')
    })

    it('holds the tree while it runs: edits wait, as for a clear', async () => {
      const world = await filledWorld()
      const idle = idleApp()
      await deleteTree(world, 'owner', { confirm: TREE_NAME }, idle.app)
      const edit = await callAs(
        app,
        world,
        'editor',
        `/api/trees/${world.tree.treeId}/changes`,
        json({
          changes: [
            { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
          ],
        }),
      )
      expect((await errorOf(edit, 409)).error).toBe('clear_in_progress')
    })
  })

  it("fails the job and frees the tree when the clear function can't be started", async () => {
    const world = await filledWorld()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const broken = createLocalApp(table, { startClear: () => Promise.reject(new Error('down')) })
    expect((await deleteTree(world, 'owner', { confirm: TREE_NAME }, broken)).status).toBe(500)
    expect(await trees.getTree(world.tree.treeId)).toEqual(world.tree)
    expect(await records.runningJob(world.tree.treeId)).toBeUndefined()
  })

  it('logs the tree and job IDs, never the tree name', async () => {
    const world = await filledWorld()
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    await deleteTree(world)
    const logged = info.mock.calls.map((call) => String(call[0])).join('\n')
    expect(logged).toContain('"event":"tree_deletion_started"')
    expect(logged).toContain('"event":"tree_deleted"')
    expect(logged).toContain(world.tree.treeId)
    expect(logged).not.toContain(TREE_NAME)
  })
})

describe('following a deletion', () => {
  it.each(accessCases('owner'))('while it runs, a %s gets %i', async (caller, status) => {
    const world = await filledWorld()
    const idle = idleApp()
    const started = await deleteTree(world, 'owner', { confirm: TREE_NAME }, idle.app)
    const { id } = clearJobSchema.parse(await started.json())
    const response = await getDeletion(world, id, caller)
    expect(response.status).toBe(status)
    if (status === 200) {
      expect(clearJobSchema.parse(await response.json())).toMatchObject({ id, state: 'running' })
    }
  })

  it('once the tree has gone, only the person who deleted it may follow it', async () => {
    const world = await filledWorld()
    const { id } = clearJobSchema.parse(await (await deleteTree(world)).json())

    const response = await getDeletion(world, id, 'owner')
    expect(response.status).toBe(200)
    expect(clearJobSchema.parse(await response.json())).toMatchObject({
      id,
      state: 'done',
      deleted: { people: 40, families: 15, sources: 3, rawRecords: 0, imports: 1 },
    })
    for (const caller of ['editor', 'viewer', 'nonMember', 'otherTreeMember'] as const) {
      expect((await getDeletion(world, id, caller)).status).toBe(403)
    }
    expect((await getDeletion(world, id, 'signedOut')).status).toBe(401)
  })

  it("isn't a way to follow a clear, or a job in another tree", async () => {
    const world = await filledWorld()
    const cleared = await callAs(
      app,
      world,
      'owner',
      `/api/trees/${world.tree.treeId}/clears`,
      json({ confirm: TREE_NAME }),
    )
    const { id } = clearJobSchema.parse(await cleared.json())
    expect((await errorOf(await getDeletion(world, id), 404)).error).toBe('not_found')

    const other = await callAs(
      app,
      world,
      'otherTreeMember',
      `/api/trees/${world.otherTree.treeId}/deletions/${id}`,
    )
    expect(other.status).toBe(404)
  })

  it('refuses an ID that is not a UUID, and finds no job for an unknown one', async () => {
    const world = await filledWorld()
    expect((await errorOf(await getDeletion(world, 'not-an-id'), 400)).error).toBe(
      'invalid_request',
    )
    expect((await errorOf(await getDeletion(world, randomUUID()), 404)).error).toBe('not_found')
  })
})
