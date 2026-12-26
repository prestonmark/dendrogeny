import { randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  meSchema,
  personLinkSchema,
  type Person,
  type TreeSummary,
} from '@dendrogeny/domain'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { ClearRequest } from '../clear/event.ts'
import { createDynamoImportRepository } from '../imports/dynamodb.ts'
import type { StoredImportJob } from '../imports/repository.ts'
import { UPLOAD_LINK_SECONDS } from '../imports/state.ts'
import { createLocalApp } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller, type SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'

// The tree's home person and each member's own person, "This is me" (ADR 0010, #83).

const table = await createTestTable()
afterAll(() => table.drop())

/** Runs clears within the request, as the local server does. */
const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const imports = createDynamoImportRepository(table)

type Unversioned<T> = Omit<T, 'version'>

/** Made-up people (CLAUDE.md). */
function newPerson(given: string): Unversioned<Person> {
  return { id: randomUUID(), sex: 'unknown', names: [{ given, surname: 'Quillfeather' }] }
}

/** A tree with three people in it, and a person in the other tree. */
async function peopleWorld() {
  const world = await seedWorld(table)
  const [ada, bram, cleo] = [newPerson('Ada'), newPerson('Bram'), newPerson('Cleo')]
  const theirs = newPerson('Dov')
  await records.putMany(
    world.tree.treeId,
    [ada, bram, cleo].map((record) => ({ type: 'person' as const, record })),
  )
  await records.putMany(world.otherTree.treeId, [{ type: 'person', record: theirs }])
  return { world, ada, bram, cleo, theirs }
}

type Route = 'home-person' | 'my-person'

function put(world: TestWorld, route: Route, body: unknown, caller: Caller = 'owner') {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/${route}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function stored(response: Response) {
  expect(response.status).toBe(200)
  return personLinkSchema.parse(await response.json())
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

/** The caller's summary of the world's tree, from GET /api/me. */
async function summaryFor(world: TestWorld, caller: SignedInCaller): Promise<TreeSummary> {
  const response = await callAs(app, world, caller, '/api/me')
  expect(response.status).toBe(200)
  const tree = meSchema
    .parse(await response.json())
    .trees.find((summary) => summary.treeId === world.tree.treeId)
  if (!tree) throw new Error(`The ${caller} doesn't see the tree`)
  return tree
}

async function graphETag(world: TestWorld) {
  const response = await callAs(app, world, 'viewer', `/api/trees/${world.tree.treeId}/graph`)
  expect(response.status).toBe(200)
  return response.headers.get('etag')
}

/**
 * Holds the tree with a running import, as the import function does. Imports only start in an
 * empty tree, so the waiting job is stored directly, as if made before the people were.
 */
async function holdWithImport(world: TestWorld) {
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
}

/** Holds the tree with a clear whose function never runs. */
async function holdWithClear(world: TestWorld) {
  const startClear = vi.fn<(request: ClearRequest) => Promise<void>>(() => Promise.resolve())
  const idle = createLocalApp(table, { startClear })
  const response = await callAs(idle, world, 'owner', `/api/trees/${world.tree.treeId}/clears`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirm: world.tree.name }),
  })
  expect(response.status).toBe(202)
}

function deletePerson(world: TestWorld, id: string) {
  return callAs(app, world, 'editor', `/api/trees/${world.tree.treeId}/changes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ changes: [{ action: 'delete', type: 'person', id, version: 1 }] }),
  })
}

const access = await peopleWorld()

describe('PUT /api/trees/:treeId/home-person', () => {
  it.each(accessCases('owner'))('a %s gets %i', async (caller, status) => {
    const response = await put(access.world, 'home-person', { personId: access.ada.id }, caller)
    expect(response.status).toBe(status)
  })

  it("leaves the home person alone when someone else can't set it", async () => {
    const { world, ada, bram } = await peopleWorld()
    await stored(await put(world, 'home-person', { personId: ada.id }))
    for (const caller of ['editor', 'viewer', 'nonMember', 'otherTreeMember'] as const) {
      expect((await put(world, 'home-person', { personId: bram.id }, caller)).status).toBe(403)
    }
    expect((await summaryFor(world, 'viewer')).homePersonId).toBe(ada.id)
  })

  it('sets the home person for every member to see, and clears it with null', async () => {
    const { world, ada } = await peopleWorld()
    expect(await stored(await put(world, 'home-person', { personId: ada.id }))).toEqual({
      personId: ada.id,
    })
    for (const caller of ['owner', 'editor', 'viewer'] as const) {
      expect((await summaryFor(world, caller)).homePersonId).toBe(ada.id)
    }

    expect(await stored(await put(world, 'home-person', { personId: null }))).toEqual({
      personId: null,
    })
    expect(await summaryFor(world, 'viewer')).not.toHaveProperty('homePersonId')
  })

  it("only changes this tree's home person", async () => {
    const { world, ada } = await peopleWorld()
    await stored(await put(world, 'home-person', { personId: ada.id }))
    const response = await callAs(app, world, 'otherTreeMember', '/api/me')
    const [theirTree] = meSchema.parse(await response.json()).trees
    expect(theirTree).not.toHaveProperty('homePersonId')
  })
})

describe('PUT /api/trees/:treeId/my-person', () => {
  it.each(accessCases('viewer'))('a %s gets %i', async (caller, status) => {
    const response = await put(access.world, 'my-person', { personId: access.bram.id }, caller)
    expect(response.status).toBe(status)
  })

  it("sets each member's own person, which only they see", async () => {
    const { world, ada, bram } = await peopleWorld()
    await stored(await put(world, 'my-person', { personId: ada.id }, 'owner'))
    await stored(await put(world, 'my-person', { personId: bram.id }, 'viewer'))

    expect((await summaryFor(world, 'owner')).personId).toBe(ada.id)
    expect((await summaryFor(world, 'viewer')).personId).toBe(bram.id)
    expect(await summaryFor(world, 'editor')).not.toHaveProperty('personId')
  })

  it('lets two members link the same person', async () => {
    const { world, cleo } = await peopleWorld()
    await stored(await put(world, 'my-person', { personId: cleo.id }, 'editor'))
    await stored(await put(world, 'my-person', { personId: cleo.id }, 'viewer'))
    expect((await summaryFor(world, 'editor')).personId).toBe(cleo.id)
    expect((await summaryFor(world, 'viewer')).personId).toBe(cleo.id)
  })

  it("clears the caller's own link with null, and no one else's", async () => {
    const { world, ada } = await peopleWorld()
    await stored(await put(world, 'my-person', { personId: ada.id }, 'editor'))
    await stored(await put(world, 'my-person', { personId: ada.id }, 'viewer'))
    await stored(await put(world, 'my-person', { personId: null }, 'viewer'))
    expect(await summaryFor(world, 'viewer')).not.toHaveProperty('personId')
    expect((await summaryFor(world, 'editor')).personId).toBe(ada.id)
  })

  it("doesn't make a link to this tree's person in the caller's other tree", async () => {
    const { world, ada } = await peopleWorld()
    await stored(await put(world, 'my-person', { personId: ada.id }, 'owner'))
    const response = await callAs(app, world, 'otherTreeMember', '/api/me')
    const [theirTree] = meSchema.parse(await response.json()).trees
    expect(theirTree).not.toHaveProperty('personId')
  })
})

describe.each(['home-person', 'my-person'] as const)('PUT %s refuses', (route) => {
  it('a person from another tree: 400 invalid_reference', async () => {
    const { world, theirs } = await peopleWorld()
    expect(await errorOf(await put(world, route, { personId: theirs.id }), 400)).toMatchObject({
      error: 'invalid_reference',
    })
    const summary = await summaryFor(world, 'owner')
    expect(summary).not.toHaveProperty('homePersonId')
    expect(summary).not.toHaveProperty('personId')
  })

  it("a person who doesn't exist: 400 invalid_reference", async () => {
    const { world } = await peopleWorld()
    const response = await put(world, route, { personId: randomUUID() })
    expect(await errorOf(response, 400)).toMatchObject({ error: 'invalid_reference' })
  })

  it.each([
    ['no person ID', {}],
    ['a person ID that is not a record ID', { personId: 'someone' }],
    ['unknown fields', { personId: null, userId: 'someone-else' }],
    ['a body that is not JSON', '{"personId":'],
  ])('%s: 400 invalid_request', async (_, body) => {
    const { world } = await peopleWorld()
    expect(await errorOf(await put(world, route, body), 400)).toMatchObject({
      error: 'invalid_request',
    })
  })

  it.each([
    ['import', holdWithImport, 'import_in_progress'],
    ['clear', holdWithClear, 'clear_in_progress'],
  ] as const)('a change while a %s runs: 409', async (_, hold, error) => {
    const { world, ada, bram } = await peopleWorld()
    await stored(await put(world, route, { personId: ada.id }))
    await hold(world)

    expect(await errorOf(await put(world, route, { personId: bram.id }), 409)).toEqual({ error })
    expect(await errorOf(await put(world, route, { personId: null }), 409)).toEqual({ error })
    const summary = await summaryFor(world, 'owner')
    expect(route === 'home-person' ? summary.homePersonId : summary.personId).toBe(ada.id)
  })

  it("leaves the tree version alone, so the browser's graph stays current", async () => {
    const { world, ada } = await peopleWorld()
    const before = await graphETag(world)
    await stored(await put(world, route, { personId: ada.id }))
    expect(await graphETag(world)).toBe(before)
  })
})

describe('GET /api/me after a change', () => {
  it('shows the new values at once, and is never cached', async () => {
    const { world, ada, bram } = await peopleWorld()
    await stored(await put(world, 'home-person', { personId: ada.id }))
    await stored(await put(world, 'my-person', { personId: ada.id }))
    expect(await summaryFor(world, 'owner')).toMatchObject({
      homePersonId: ada.id,
      personId: ada.id,
    })

    await stored(await put(world, 'home-person', { personId: bram.id }))
    await stored(await put(world, 'my-person', { personId: null }))
    const response = await callAs(app, world, 'owner', '/api/me')
    expect(response.headers.get('cache-control')).toBe('no-store')
    const summary = await summaryFor(world, 'owner')
    expect(summary.homePersonId).toBe(bram.id)
    expect(summary).not.toHaveProperty('personId')
  })
})

describe('removing the person', () => {
  it('deleting them clears the home person and every member link to them, but no others', async () => {
    const { world, ada, bram } = await peopleWorld()
    await stored(await put(world, 'home-person', { personId: ada.id }))
    await stored(await put(world, 'my-person', { personId: ada.id }, 'owner'))
    await stored(await put(world, 'my-person', { personId: ada.id }, 'viewer'))
    await stored(await put(world, 'my-person', { personId: bram.id }, 'editor'))

    expect((await deletePerson(world, ada.id)).status).toBe(200)

    for (const caller of ['owner', 'viewer'] as const) {
      const summary = await summaryFor(world, caller)
      expect(summary).not.toHaveProperty('homePersonId')
      expect(summary).not.toHaveProperty('personId')
    }
    expect((await summaryFor(world, 'editor')).personId).toBe(bram.id)
  })

  it('deleting someone else leaves the home person and links alone', async () => {
    const { world, ada, bram } = await peopleWorld()
    await stored(await put(world, 'home-person', { personId: ada.id }))
    await stored(await put(world, 'my-person', { personId: ada.id }, 'viewer'))
    expect((await deletePerson(world, bram.id)).status).toBe(200)
    expect(await summaryFor(world, 'viewer')).toMatchObject({
      homePersonId: ada.id,
      personId: ada.id,
    })
  })

  it('clearing the tree clears the home person and every member link', async () => {
    const { world, ada, bram } = await peopleWorld()
    await stored(await put(world, 'home-person', { personId: ada.id }))
    await stored(await put(world, 'my-person', { personId: ada.id }, 'owner'))
    await stored(await put(world, 'my-person', { personId: bram.id }, 'editor'))

    const response = await callAs(app, world, 'owner', `/api/trees/${world.tree.treeId}/clears`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: world.tree.name }),
    })
    expect(response.status).toBe(202)

    for (const caller of ['owner', 'editor', 'viewer'] as const) {
      const summary = await summaryFor(world, caller)
      expect(summary).not.toHaveProperty('homePersonId')
      expect(summary).not.toHaveProperty('personId')
    }
  })

  it("clearing the tree leaves the other tree's links alone", async () => {
    const { world, theirs } = await peopleWorld()
    const other = { ...world, tree: world.otherTree }
    await stored(await put(other, 'home-person', { personId: theirs.id }, 'otherTreeMember'))
    await callAs(app, world, 'owner', `/api/trees/${world.tree.treeId}/clears`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: world.tree.name }),
    })
    expect((await summaryFor(other, 'otherTreeMember')).homePersonId).toBe(theirs.id)
  })
})
