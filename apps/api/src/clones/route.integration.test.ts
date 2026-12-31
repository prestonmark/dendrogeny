import { randomUUID } from 'node:crypto'
import { GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import {
  apiErrorSchema,
  clearJobSchema,
  cloneJobSchema,
  meSchema,
  startedCloneSchema,
  treeGraphSchema,
} from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryAccountDirectory } from '../accounts/memory.ts'
import { JOB_KEPT_DAYS } from '../imports/dynamodb.ts'
import { createLocalApp } from '../local/app.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller, type SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { importSampleFamily } from '../testing/sample.ts'
import { createDynamoTreeRepository } from '../trees/dynamodb.ts'
import type { CloneRequest } from './event.ts'

// Starting and following a clone (#199, ADR 0014): any member of the tree who owns a tree.

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

/** Runs each clone in the request, as the local server does, so tests see it finished. */
const app = createLocalApp(table)
const trees = createDynamoTreeRepository(table)
const records = createDynamoRecordRepository(table)
const members = createDynamoMembershipRepository(table)

/** An app whose import function never runs, so clones stay running. */
function idleApp() {
  const startClone = vi.fn<(request: CloneRequest) => Promise<void>>(() => Promise.resolve())
  return { app: createLocalApp(table, { startClone }), startClone }
}

function send(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

function clone(
  world: TestWorld,
  caller: Caller = 'owner',
  body: unknown = { name: 'Copy of Test tree' },
  target: typeof app = app,
  treeId = world.tree.treeId,
) {
  return callAs(target, world, caller, `/api/trees/${treeId}/clones`, send('POST', body))
}

/** Starts a clone that must succeed, and returns the new tree and the job. */
async function cloned(...args: Parameters<typeof clone>) {
  const response = await clone(...args)
  expect(response.status).toBe(202)
  return startedCloneSchema.parse(await response.json())
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

async function treesOf(world: TestWorld, caller: SignedInCaller) {
  const response = await callAs(app, world, caller, '/api/me')
  return meSchema.parse(await response.json()).trees
}

/** Gives a caller a tree of their own. */
async function giveTree(world: TestWorld, caller: SignedInCaller) {
  const tree = { treeId: randomUUID(), name: 'Spare tree' }
  await trees.createTreeWithOwner(tree, {
    treeId: tree.treeId,
    userId: world.users[caller],
    role: 'owner',
  })
  return tree
}

/** Holds a tree as a running job does, until `until`. */
async function hold(treeId: string, kind: string, until = Date.now() + 60_000) {
  await table.client.send(
    new UpdateCommand({
      TableName: table.tableName,
      Key: { PK: `TREE#${treeId}`, SK: 'META' },
      UpdateExpression: 'SET runningJob = :id, runningJobKind = :kind, runningUntil = :until',
      ExpressionAttributeValues: { ':id': randomUUID(), ':kind': kind, ':until': until },
    }),
  )
}

async function item(treeId: string, sk: string) {
  const { Item } = await table.client.send(
    new GetCommand({
      TableName: table.tableName,
      Key: { PK: `TREE#${treeId}`, SK: sk },
      ConsistentRead: true,
    }),
  )
  return Item
}

describe('POST /api/trees/:treeId/clones', () => {
  describe('who may clone a tree', () => {
    // In the seeded world only the owner owns a tree they could clone this one alongside.
    it.each<[Caller, number]>([
      ['owner', 202],
      ['editor', 403],
      ['viewer', 403],
      ['nonMember', 403],
      ['otherTreeMember', 403],
      ['admin', 403],
      ['signedOut', 401],
    ])('a %s with no other tree gets %i', async (caller, status) => {
      const world = await seedWorld(table)
      expect((await clone(world, caller)).status).toBe(status)
    })

    it.each(accessCases('viewer', 202))(
      'a %s who owns another tree gets %i',
      async (caller, status) => {
        const world = await seedWorld(table)
        if (caller !== 'signedOut') await giveTree(world, caller)
        expect((await clone(world, caller)).status).toBe(status)
      },
    )
  })

  it('answers with the new tree, owned by the caller alone, and the job', async () => {
    const world = await seedWorld(table)
    await importSampleFamily(table, world.tree.treeId)
    await giveTree(world, 'viewer')
    const { tree, clone: job } = await cloned(world, 'viewer')

    expect(tree).toEqual({
      treeId: expect.any(String) as unknown,
      name: 'Copy of Test tree',
      role: 'owner',
    })
    expect(tree.treeId).not.toBe(world.tree.treeId)
    expect(job).toMatchObject({ state: 'done', copied: { people: 40, families: 15, sources: 3 } })
    expect(await treesOf(world, 'viewer')).toContainEqual(tree)

    const graph = await callAs(app, world, 'viewer', `/api/trees/${tree.treeId}/graph`)
    expect(treeGraphSchema.parse(await graph.json()).people).toHaveLength(40)
    // The source's other members get nothing.
    for (const caller of ['owner', 'editor'] as const) {
      const refused = await callAs(app, world, caller, `/api/trees/${tree.treeId}/graph`)
      expect(refused.status).toBe(403)
    }
  })

  it("keeps the new owner's email on their membership, as creating a tree does", async () => {
    const world = await seedWorld(table)
    const accounts = createMemoryAccountDirectory({ [world.users.owner]: world.emails.owner })
    const { tree } = await cloned(
      world,
      'owner',
      { name: 'Copy' },
      createLocalApp(table, { accounts }),
    )
    expect(await members.listMembers(tree.treeId)).toEqual([
      expect.objectContaining({ userId: world.users.owner, email: world.emails.owner }),
    ])
  })

  it('stores a running job, holds only the new tree and sends the function IDs only', async () => {
    const world = await seedWorld(table)
    const { app: idle, startClone } = idleApp()
    const { tree, clone: job } = await cloned(world, 'owner', undefined, idle)

    expect(job).toMatchObject({ state: 'running' })
    expect(startClone.mock.calls).toEqual([[{ treeId: tree.treeId, cloneId: job.id }]])
    expect(await records.runningJob(tree.treeId)).toBe('clone')
    expect(await records.runningJob(world.tree.treeId)).toBeUndefined()

    const stored = await item(tree.treeId, `CLONE#${job.id}`)
    expect(stored).toMatchObject({ state: 'running', sourceTreeId: world.tree.treeId })
    expect(stored?.ttl).toBe(
      Math.floor(Date.parse(job.startedAt) / 1000) + JOB_KEPT_DAYS * 24 * 60 * 60,
    )
    expect(JSON.stringify(stored)).not.toContain(world.tree.name)
  })

  it.each([
    ['a blank name', { name: '   ' }],
    ['a name over 100 characters', { name: 'x'.repeat(101) }],
    ['a name with a web address', { name: 'Verify your account at example.com' }],
    ['no name', {}],
    ['anything else', { name: 'Copy', members: true }],
    ['a body that is not JSON', '{'],
  ])('refuses %s, making nothing', async (_, body) => {
    const world = await seedWorld(table)
    expect((await errorOf(await clone(world, 'owner', body), 400)).error).toBe('invalid_request')
    expect(await treesOf(world, 'owner')).toHaveLength(1)
  })

  it('refuses a body that is too large', async () => {
    const world = await seedWorld(table)
    const large = { name: 'Copy', padding: 'x'.repeat(5_000) }
    expect((await errorOf(await clone(world, 'owner', large), 413)).error).toBe('request_too_large')
  })

  it('stops at 20 trees owned: 409 tree_limit', async () => {
    const world = await seedWorld(table)
    for (let n = 0; n < 18; n++) await giveTree(world, 'owner')
    await cloned(world)
    expect((await errorOf(await clone(world), 409)).error).toBe('tree_limit')
    expect(await treesOf(world, 'owner')).toHaveLength(20)
  })

  it.each([
    ['import', 'import_in_progress'],
    ['clear', 'clear_in_progress'],
    ['clone', 'clone_in_progress'],
  ])('refuses while a running %s holds the source: %s', async (kind, error) => {
    const world = await seedWorld(table)
    await hold(world.tree.treeId, kind)
    expect(await errorOf(await clone(world), 409)).toEqual({ error })
    expect(await treesOf(world, 'owner')).toHaveLength(1)
  })

  it('starts once a mark left by a run that died has lapsed', async () => {
    const world = await seedWorld(table)
    await hold(world.tree.treeId, 'clear', Date.now() - 1)
    await cloned(world)
  })

  it("answers with a failed job, and frees the new tree, when the function can't start", async () => {
    const world = await seedWorld(table)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const broken = createLocalApp(table, {
      startClone: () => Promise.reject(new Error('Lambda refused')),
    })
    const { tree, clone: job } = await cloned(world, 'owner', undefined, broken)
    expect(job).toMatchObject({ state: 'failed', failure: 'internal_error' })
    expect(await records.runningJob(tree.treeId)).toBeUndefined()
  })

  it("logs both trees' IDs, never a name", async () => {
    const world = await seedWorld(table)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const { tree } = await cloned(world, 'owner', { name: 'Secret scenario' })
    const logged = info.mock.calls.map((call) => String(call[0])).join('\n')
    expect(logged).toContain('"event":"clone_started"')
    expect(logged).toContain(world.tree.treeId)
    expect(logged).toContain(tree.treeId)
    expect(logged).not.toContain('Secret scenario')
    expect(logged).not.toContain(world.tree.name)
  })
})

describe('GET /api/trees/:treeId/clones/:cloneId', () => {
  const get = (world: TestWorld, treeId: string, cloneId: string, caller: Caller = 'owner') =>
    callAs(app, world, caller, `/api/trees/${treeId}/clones/${cloneId}`)

  // The owner cloned the tree, so to its other members the new tree is someone else's.
  it.each(accessCases('owner'))("a %s gets %i for the owner's clone", async (caller, status) => {
    const world = await seedWorld(table)
    const { tree, clone: job } = await cloned(world)
    expect((await get(world, tree.treeId, job.id, caller)).status).toBe(status)
  })

  it('refuses members of the new tree who are not its owner', async () => {
    const world = await seedWorld(table)
    const { tree, clone: job } = await cloned(world)
    await members.addMembership({
      treeId: tree.treeId,
      userId: world.users.editor,
      role: 'editor',
    })
    expect((await get(world, tree.treeId, job.id, 'editor')).status).toBe(403)
  })

  it('gives the state, without the source tree or who cloned it', async () => {
    const world = await seedWorld(table)
    const { app: idle } = idleApp()
    const running = await cloned(world, 'owner', undefined, idle)
    const done = await cloned(world)
    for (const { tree, clone: job } of [running, done]) {
      const response = await get(world, tree.treeId, job.id)
      const text = await response.text()
      expect(cloneJobSchema.parse(JSON.parse(text))).toEqual(job)
      expect(text).not.toContain(world.tree.treeId)
      expect(text).not.toContain(world.users.owner)
    }
  })

  it("answers 404 for a clone that doesn't exist or is another tree's, 400 for a bad ID", async () => {
    const world = await seedWorld(table)
    const { tree, clone: job } = await cloned(world)
    expect((await get(world, tree.treeId, randomUUID())).status).toBe(404)
    // The source's owner can't follow the clone through the source.
    expect((await get(world, world.tree.treeId, job.id)).status).toBe(404)
    expect((await errorOf(await get(world, tree.treeId, 'latest'), 400)).issues).toEqual([
      { path: ['cloneId'], code: 'invalid_format' },
    ])
  })
})

describe('the new tree while it is being copied', () => {
  const change = {
    changes: [
      { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
    ],
  }

  it.each<[string, string, string, unknown]>([
    ['an edit', 'POST', '/changes', change],
    ['a new name', 'PUT', '/name', { name: 'Quince family' }],
    ['a home person', 'PUT', '/home-person', { personId: null }],
    ['"This is me"', 'PUT', '/my-person', { personId: null }],
    ['an import', 'POST', '/imports', { size: 4096 }],
    ['a clear', 'POST', '/clears', { confirm: 'Copy of Test tree' }],
    ['a deletion', 'POST', '/deletions', { confirm: 'Copy of Test tree' }],
    ['another clone', 'POST', '/clones', { name: 'Copy of a copy' }],
  ])('refuses %s: 409 clone_in_progress', async (_, method, path, body) => {
    const world = await seedWorld(table)
    const { app: idle } = idleApp()
    const { tree } = await cloned(world, 'owner', undefined, idle)
    const response = await callAs(
      idle,
      world,
      'owner',
      `/api/trees/${tree.treeId}${path}`,
      send(method, body),
    )
    expect(await errorOf(response, 409)).toEqual({ error: 'clone_in_progress' })
  })

  it("refuses to remove a record's history, once the record is there", async () => {
    const world = await seedWorld(table)
    const { app: idle } = idleApp()
    const { tree } = await cloned(world, 'owner', undefined, idle)
    const id = randomUUID()
    await records.putMany(tree.treeId, [{ type: 'source', record: { id, title: 'Register' } }])
    const path = `/api/trees/${tree.treeId}/sources/${id}/history`
    const response = await callAs(idle, world, 'owner', path, { method: 'DELETE' })
    expect(await errorOf(response, 409)).toEqual({ error: 'clone_in_progress' })
  })

  it("refuses to delete its owner's account, keeping it", async () => {
    const world = await seedWorld(table)
    const spare = await giveTree(world, 'viewer')
    const { app: idle } = idleApp()
    const { tree } = await cloned(world, 'viewer', undefined, idle)
    const response = await callAs(
      idle,
      world,
      'viewer',
      '/api/me/deletion',
      send('POST', { trees: [tree, spare].map(({ treeId, name }) => ({ treeId, name })) }),
    )
    expect((await errorOf(response, 409)).error).toBe('clone_in_progress')
    expect(await trees.getTree(tree.treeId)).toBeDefined()
  })

  it('leaves the source free to edit', async () => {
    const world = await seedWorld(table)
    const { app: idle } = idleApp()
    await cloned(world, 'owner', undefined, idle)
    const response = await callAs(
      idle,
      world,
      'editor',
      `/api/trees/${world.tree.treeId}/changes`,
      send('POST', change),
    )
    expect(response.status).toBe(200)
  })
})

describe('after a failed clone', () => {
  it('lets the owner delete the new tree, and clone the source again', async () => {
    const world = await seedWorld(table)
    await importSampleFamily(table, world.tree.treeId)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const broken = createLocalApp(table, {
      startClone: () => Promise.reject(new Error('Lambda refused')),
    })
    const { tree } = await cloned(world, 'owner', undefined, broken)

    const deleted = await callAs(
      app,
      world,
      'owner',
      `/api/trees/${tree.treeId}/deletions`,
      send('POST', { confirm: tree.name }),
    )
    expect(deleted.status).toBe(202)
    expect(clearJobSchema.parse(await deleted.json()).state).toBe('done')
    // Only the deletion's own job is left: the clone's went with the tree.
    const { Items = [] } = await table.client.send(
      new QueryCommand({
        TableName: table.tableName,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': `TREE#${tree.treeId}` },
        ConsistentRead: true,
      }),
    )
    expect(Items.map((left) => String(left.SK).split('#')[0])).toEqual(['CLEAR'])
    expect((await cloned(world)).clone.state).toBe('done')
  })
})
