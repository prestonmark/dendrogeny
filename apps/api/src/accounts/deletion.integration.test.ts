import { randomUUID } from 'node:crypto'
import { accountDeletionPlanSchema, apiErrorSchema, memberListSchema } from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { createDynamoImportRepository } from '../imports/dynamodb.ts'
import type { StoredImportJob } from '../imports/repository.ts'
import { UPLOAD_LINK_SECONDS } from '../imports/state.ts'
import { createLocalApp } from '../local/app.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import type { Caller, SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { createDynamoTreeRepository } from '../trees/dynamodb.ts'
import { createMemoryAccountDirectory } from './memory.ts'

// Deleting your own account (ADR 0012, #121), with an in-memory directory for Cognito.
//
// In the seeded world the owner is the only owner of a tree with an editor and a viewer, and
// the other tree's member is the only member of theirs.

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const memberships = createDynamoMembershipRepository(table)
const trees = createDynamoTreeRepository(table)
const imports = createDynamoImportRepository(table)
const history = createDynamoHistoryRepository(table)

async function setUp() {
  const world = await seedWorld(table)
  const accounts = createMemoryAccountDirectory(
    Object.fromEntries(
      Object.entries(world.emails).map(([caller, email]) => [
        world.users[caller as SignedInCaller],
        email,
      ]),
    ),
  )
  // Clears, and so tree deletions, run within the request, as on the local server.
  const app = createLocalApp(table, { accounts })
  const plan = async (caller: SignedInCaller) => {
    const response = await callAs(app, world, caller, '/api/me/deletion')
    expect(response.status).toBe(200)
    return accountDeletionPlanSchema.parse(await response.json())
  }
  const deleteAccount = (caller: Caller, body: unknown = { trees: [] }) =>
    callAs(app, world, caller, '/api/me/deletion', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  return { world, accounts, app, plan, deleteAccount }
}

async function refusal(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

async function memberIds(world: TestWorld, treeId = world.tree.treeId) {
  return (await memberships.listMembers(treeId)).map((member) => member.userId)
}

describe('GET /api/me/deletion', () => {
  it('says which trees a member leaves', async () => {
    const { world, plan } = await setUp()
    expect(await plan('viewer')).toEqual({
      treesToLeave: [world.tree.treeId],
      treesToDelete: [],
      lastOwnerOf: [],
    })
  })

  it('says which trees stop the last owner, and which go with the only member', async () => {
    const { world, plan } = await setUp()
    expect(await plan('owner')).toEqual({
      treesToLeave: [],
      treesToDelete: [],
      lastOwnerOf: [world.tree.treeId],
    })
    expect(await plan('otherTreeMember')).toEqual({
      treesToLeave: [],
      treesToDelete: [world.otherTree.treeId],
      lastOwnerOf: [],
    })
  })

  it('plans nothing for someone in no tree', async () => {
    const { plan } = await setUp()
    expect(await plan('nonMember')).toEqual({
      treesToLeave: [],
      treesToDelete: [],
      lastOwnerOf: [],
    })
  })

  it('needs signing in', async () => {
    const { world, app } = await setUp()
    expect((await callAs(app, world, 'signedOut', '/api/me/deletion')).status).toBe(401)
  })
})

describe('POST /api/me/deletion', () => {
  it('needs signing in', async () => {
    const { deleteAccount } = await setUp()
    expect((await deleteAccount('signedOut')).status).toBe(401)
  })

  it('removes a member from each tree and deletes their account, leaving others alone', async () => {
    const { world, accounts, deleteAccount } = await setUp()
    // The editor is in the other tree too.
    await memberships.addMembership({
      treeId: world.otherTree.treeId,
      userId: world.users.editor,
      role: 'viewer',
    })

    expect((await deleteAccount('editor')).status).toBe(204)
    expect(await memberIds(world)).not.toContain(world.users.editor)
    expect(await memberIds(world, world.otherTree.treeId)).not.toContain(world.users.editor)
    expect(await memberIds(world)).toEqual(
      expect.arrayContaining([world.users.owner, world.users.viewer]),
    )
    expect(accounts.deleted).toEqual([world.users.editor])
  })

  it("records them leaving in each tree's history (#209)", async () => {
    const { world, deleteAccount } = await setUp()
    await memberships.addMembership({
      treeId: world.otherTree.treeId,
      userId: world.users.editor,
      role: 'viewer',
    })
    expect((await deleteAccount('editor')).status).toBe(204)

    for (const treeId of [world.tree.treeId, world.otherTree.treeId]) {
      expect((await history.list(treeId, { limit: 50 })).entries).toEqual([
        expect.objectContaining({ kind: 'member_left', userId: world.users.editor }),
      ])
    }
  })

  it('deletes the account of someone in no tree', async () => {
    const { world, accounts, deleteAccount } = await setUp()
    expect((await deleteAccount('nonMember')).status).toBe(204)
    expect(accounts.deleted).toEqual([world.users.nonMember])
  })

  it('refuses the last owner of a tree with other members, naming it, and changes nothing', async () => {
    const { world, accounts, deleteAccount } = await setUp()
    const body = await refusal(await deleteAccount('owner'), 409)
    expect(body).toMatchObject({ error: 'last_owner', trees: [world.tree.treeId] })
    expect(await memberIds(world)).toContain(world.users.owner)
    expect(accounts.deleted).toEqual([])
  })

  it('lets an owner go once someone else is an owner too', async () => {
    const { world, accounts, app, deleteAccount } = await setUp()
    const promoted = await callAs(
      app,
      world,
      'owner',
      `/api/trees/${world.tree.treeId}/members/${world.users.editor}/role`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'owner' }),
      },
    )
    expect(promoted.status).toBe(200)

    expect((await deleteAccount('owner')).status).toBe(204)
    expect(await memberIds(world)).not.toContain(world.users.owner)
    expect(await trees.getTree(world.tree.treeId)).toBeDefined()
    expect(accounts.deleted).toEqual([world.users.owner])
  })

  it('deletes a tree where they are the only member, once its exact name is typed', async () => {
    const { world, accounts, deleteAccount } = await setUp()
    const { treeId, name } = world.otherTree
    const response = await deleteAccount('otherTreeMember', { trees: [{ treeId, name }] })

    expect(response.status).toBe(204)
    expect(await trees.getTree(treeId)).toBeUndefined()
    expect(await memberIds(world, treeId)).toEqual([])
    expect(accounts.deleted).toEqual([world.users.otherTreeMember])
    // The member's tree only: the world's other tree is untouched.
    expect(await trees.getTree(world.tree.treeId)).toBeDefined()
  })

  it.each([
    ['no name', undefined],
    ['a different name', 'Some other tree'],
    ['the name in other letters', 'other tree'],
    ['the name with spaces', ' Other tree '],
  ])('refuses %s for a tree that would be deleted, naming it', async (_case, typed) => {
    const { world, accounts, deleteAccount } = await setUp()
    const { treeId } = world.otherTree
    const body = await refusal(
      await deleteAccount('otherTreeMember', {
        trees: typed === undefined ? [] : [{ treeId, name: typed }],
      }),
      400,
    )
    expect(body).toMatchObject({ error: 'confirmation_mismatch', trees: [treeId] })
    expect(await trees.getTree(treeId)).toBeDefined()
    expect(accounts.deleted).toEqual([])
  })

  it('ignores names given for trees that are not deleted', async () => {
    const { world, deleteAccount } = await setUp()
    const response = await deleteAccount('viewer', {
      trees: [{ treeId: world.tree.treeId, name: 'Not its name' }],
    })
    expect(response.status).toBe(204)
    expect(await trees.getTree(world.tree.treeId)).toBeDefined()
  })

  it('refuses while a tree that would be deleted is busy, keeping the account', async () => {
    const { world, accounts, deleteAccount } = await setUp()
    const { treeId, name } = world.otherTree
    const now = new Date()
    const job = {
      treeId,
      id: randomUUID(),
      createdBy: world.users.otherTreeMember,
      size: 4096,
      createdAt: now.toISOString(),
      state: 'waiting',
      uploadExpiresAt: new Date(now.getTime() + UPLOAD_LINK_SECONDS * 1000).toISOString(),
    } satisfies StoredImportJob
    await imports.create(job)
    expect(await imports.start(treeId, job.id, now)).toBe('started')

    const body = await refusal(
      await deleteAccount('otherTreeMember', { trees: [{ treeId, name }] }),
      409,
    )
    expect(body).toMatchObject({ error: 'import_in_progress', trees: [treeId] })
    expect(await trees.getTree(treeId)).toBeDefined()
    expect(accounts.deleted).toEqual([])
  })

  it.each([
    ['something that is not JSON', '{'],
    ['no trees', {}],
    ['anything else', { trees: [], userId: 'someone' }],
  ])('refuses %s', async (_case, body) => {
    const { accounts, deleteAccount } = await setUp()
    expect((await refusal(await deleteAccount('viewer', body), 400)).error).toBe('invalid_request')
    expect(accounts.deleted).toEqual([])
  })

  it('leaves the members list as owners see it, without them', async () => {
    const { world, app, deleteAccount } = await setUp()
    await deleteAccount('viewer')
    const response = await callAs(app, world, 'owner', `/api/trees/${world.tree.treeId}/members`)
    const { members } = memberListSchema.parse(await response.json())
    expect(members.map((member) => member.userId)).not.toContain(world.users.viewer)
  })

  it('logs IDs and counts, never an email or a tree name', async () => {
    const lines: string[] = []
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(
          args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '),
        )
      })
    }
    const { world, deleteAccount } = await setUp()
    const { treeId, name } = world.otherTree
    await deleteAccount('otherTreeMember', { trees: [{ treeId, name }] })
    const logged = lines.join('\n')
    expect(logged).toContain(world.users.otherTreeMember)
    expect(logged).not.toContain('@')
    expect(logged).not.toContain(name)
  })
})

// An admin's account can't be deleted through the API, their own included (ADR 0012, #143):
// they stop being an admin with `pnpm admin --remove` first.
describe("an admin's own account (#143)", () => {
  it('refuses to plan deleting it', async () => {
    const { world, accounts, app } = await setUp()
    accounts.admins.add(world.users.admin)
    const response = await callAs(app, world, 'admin', '/api/me/deletion')
    expect((await refusal(response, 409)).error).toBe('admin_account')
  })

  it('refuses to delete it, changing nothing, even when they are in a tree', async () => {
    const { world, accounts, deleteAccount } = await setUp()
    accounts.admins.add(world.users.admin)
    await memberships.addMembership({
      treeId: world.tree.treeId,
      userId: world.users.admin,
      role: 'viewer',
    })
    expect((await refusal(await deleteAccount('admin'), 409)).error).toBe('admin_account')
    expect(await memberIds(world)).toContain(world.users.admin)
    expect(accounts.deleted).toEqual([])
  })

  it('goes by the admins group, not the sign-in: someone no longer an admin can delete theirs', async () => {
    const { world, accounts, deleteAccount } = await setUp()
    // Their sign-in still says admin until it expires, but the group no longer holds them.
    expect((await deleteAccount('admin')).status).toBe(204)
    expect(accounts.deleted).toEqual([world.users.admin])
  })
})
