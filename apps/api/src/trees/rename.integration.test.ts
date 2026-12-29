import { randomUUID } from 'node:crypto'
import { apiErrorSchema, meSchema, renamedTreeSchema } from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { ClearRequest } from '../clear/event.ts'
import { createDynamoImportRepository } from '../imports/dynamodb.ts'
import type { StoredImportJob } from '../imports/repository.ts'
import { UPLOAD_LINK_SECONDS } from '../imports/state.ts'
import { createLocalApp } from '../local/app.ts'
import { accessCases, type Caller, type SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'

// Renaming a tree (ADR 0012, #120).

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const app = createLocalApp(table)
const imports = createDynamoImportRepository(table)

function rename(world: TestWorld, body: unknown, caller: Caller = 'owner') {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/name`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

/** Each tree's name as the caller's GET /api/me gives it. */
async function namesFor(world: TestWorld, caller: SignedInCaller) {
  const response = await callAs(app, world, caller, '/api/me')
  const { trees } = meSchema.parse(await response.json())
  return new Map(trees.map((tree) => [tree.treeId, tree.name]))
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json()).error
}

describe('PUT /api/trees/:treeId/name', () => {
  it.each(accessCases('owner', 200))('answers the %s with %i', async (caller, status) => {
    const world = await seedWorld(table)
    expect((await rename(world, { name: 'Renamed tree' }, caller)).status).toBe(status)
  })

  it('renames the tree, trimmed, for every member, and answers with it', async () => {
    const world = await seedWorld(table)
    const response = await rename(world, { name: '  Quince family  ' })

    expect(response.status).toBe(200)
    expect(renamedTreeSchema.parse(await response.json())).toEqual({
      treeId: world.tree.treeId,
      name: 'Quince family',
    })
    for (const caller of ['owner', 'editor', 'viewer'] as const) {
      expect((await namesFor(world, caller)).get(world.tree.treeId)).toBe('Quince family')
    }
  })

  it("leaves the other tree's name alone", async () => {
    const world = await seedWorld(table)
    await rename(world, { name: 'Quince family' })
    expect((await namesFor(world, 'otherTreeMember')).get(world.otherTree.treeId)).toBe(
      world.otherTree.name,
    )
  })

  it("leaves the tree version alone, so the browser's graph stays current", async () => {
    const world = await seedWorld(table)
    const graph = () => callAs(app, world, 'viewer', `/api/trees/${world.tree.treeId}/graph`)
    const before = (await graph()).headers.get('etag')
    await rename(world, { name: 'Quince family' })
    expect((await graph()).headers.get('etag')).toBe(before)
  })

  it.each([
    ['an empty name', { name: '' }],
    ['a blank name', { name: '   ' }],
    ['a name over 100 characters', { name: 'x'.repeat(101) }],
    ['a name with a web address (#144)', { name: 'Quince family www.example' }],
    ['no name', {}],
    ['anything else', { name: 'Quince family', treeId: randomUUID() }],
    ['something that is not JSON', '{'],
  ])('refuses %s, keeping the name', async (_case, body) => {
    const world = await seedWorld(table)
    expect(await errorOf(await rename(world, body), 400)).toBe('invalid_request')
    expect((await namesFor(world, 'owner')).get(world.tree.treeId)).toBe(world.tree.name)
  })

  it('refuses while an import holds the tree', async () => {
    const world = await seedWorld(table)
    const now = new Date()
    const job = {
      treeId: world.tree.treeId,
      id: randomUUID(),
      createdBy: world.users.owner,
      size: 4096,
      createdAt: now.toISOString(),
      state: 'waiting',
      uploadExpiresAt: new Date(now.getTime() + UPLOAD_LINK_SECONDS * 1000).toISOString(),
    } satisfies StoredImportJob
    await imports.create(job)
    expect(await imports.start(world.tree.treeId, job.id, now)).toBe('started')

    expect(await errorOf(await rename(world, { name: 'Quince family' }), 409)).toBe(
      'import_in_progress',
    )
    expect((await namesFor(world, 'owner')).get(world.tree.treeId)).toBe(world.tree.name)
  })

  it('refuses while a clear holds the tree', async () => {
    const world = await seedWorld(table)
    const startClear = vi.fn<(request: ClearRequest) => Promise<void>>(() => Promise.resolve())
    const idle = createLocalApp(table, { startClear })
    const cleared = await callAs(idle, world, 'owner', `/api/trees/${world.tree.treeId}/clears`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: world.tree.name }),
    })
    expect(cleared.status).toBe(202)

    expect(await errorOf(await rename(world, { name: 'Quince family' }), 409)).toBe(
      'clear_in_progress',
    )
  })

  it("logs the tree's ID, never its name", async () => {
    const lines: string[] = []
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(
          args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '),
        )
      })
    }
    const world = await seedWorld(table)
    await rename(world, { name: 'Secret Quince' })
    expect(lines.join('\n')).toContain(world.tree.treeId)
    expect(lines.join('\n')).not.toContain('Secret Quince')
  })
})
