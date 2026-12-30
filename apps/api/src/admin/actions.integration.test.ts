import { randomUUID } from 'node:crypto'
import {
  accountDeletionPlanSchema,
  adminUserSchema,
  apiErrorSchema,
  clearJobSchema,
} from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryAccountDirectory } from '../accounts/memory.ts'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { createDynamoImportRepository } from '../imports/dynamodb.ts'
import type { StoredImportJob } from '../imports/repository.ts'
import { UPLOAD_LINK_SECONDS } from '../imports/state.ts'
import { createLocalApp } from '../local/app.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoSignInRepository } from '../sign-in/dynamodb.ts'
import { CALLERS, type Caller, type SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { importSampleFamily } from '../testing/sample.ts'
import { createDynamoTreeRepository } from '../trees/dynamodb.ts'

// The admin turning sign-in off and on, deleting users and deleting trees (ADR 0012, #124).
// Accounts come from an in-memory directory in place of Cognito, with the world's admin in
// the admins group. Clears, and so tree deletions, run within the request.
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
const signIns = createDynamoSignInRepository(table)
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
  accounts.admins.add(world.users.admin)
  const app = createLocalApp(table, { accounts })
  const call = (caller: Caller, path: string, init: RequestInit = {}) =>
    callAs(app, world, caller, path, init)
  const send = (caller: Caller, method: string, path: string, body?: unknown) =>
    call(caller, path, {
      method,
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    })
  const userPath = (caller: SignedInCaller) => `/api/admin/users/${world.users[caller]}`
  const setSignIn = (target: SignedInCaller, enabled: boolean, by: Caller = 'admin') =>
    send(by, 'PUT', `${userPath(target)}/sign-in`, { enabled })
  const deleteUser = (
    target: SignedInCaller,
    body: unknown = { trees: [] },
    by: Caller = 'admin',
  ) => send(by, 'POST', `${userPath(target)}/deletion`, body)
  const deleteTree = (treeId: string, confirm: unknown, by: Caller = 'admin') =>
    send(by, 'POST', `/api/admin/trees/${treeId}/deletions`, { confirm })
  return { world, accounts, call, send, userPath, setSignIn, deleteUser, deleteTree }
}

async function refusal(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

/** Only the admin gets `ok`; members and others 403, the signed out 401. */
const adminCases = (ok: number) =>
  CALLERS.map(
    (caller) => [caller, caller === 'admin' ? ok : caller === 'signedOut' ? 401 : 403] as const,
  )

async function memberIds(treeId: string) {
  return (await memberships.listMembers(treeId)).map((member) => member.userId)
}

/** Holds a tree with a running import, as an upload being read would. */
async function holdTree(world: TestWorld, treeId: string) {
  const now = new Date()
  const job = {
    treeId,
    id: randomUUID(),
    createdBy: world.users.owner,
    size: 4096,
    createdAt: now.toISOString(),
    state: 'waiting',
    uploadExpiresAt: new Date(now.getTime() + UPLOAD_LINK_SECONDS * 1000).toISOString(),
  } satisfies StoredImportJob
  await imports.create(job)
  expect(await imports.start(treeId, job.id, now)).toBe('started')
}

/** Everything logged while `run` runs, a line per call. */
async function logsOf(run: () => Promise<unknown>) {
  const lines: string[] = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
    })
  }
  await run()
  return lines.join('\n')
}

describe('who may use them', () => {
  it.each(adminCases(200))('turning sign-in off answers the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { setSignIn } = await setUp()
    expect((await setSignIn('viewer', false, caller)).status).toBe(ok)
  })

  it.each(adminCases(200))("a user's deletion plan answers the %s with %i", async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { call, userPath } = await setUp()
    expect((await call(caller, `${userPath('viewer')}/deletion`)).status).toBe(ok)
  })

  it.each(adminCases(204))('deleting a user answers the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { deleteUser } = await setUp()
    expect((await deleteUser('viewer', { trees: [] }, caller)).status).toBe(ok)
  })

  it.each(adminCases(202))('deleting a tree answers the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, deleteTree } = await setUp()
    expect((await deleteTree(world.tree.treeId, world.tree.name, caller)).status).toBe(ok)
  })

  it('never lets an owner delete their tree this way, even confirmed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, deleteTree } = await setUp()
    expect((await deleteTree(world.tree.treeId, world.tree.name, 'owner')).status).toBe(403)
    expect(await trees.getTree(world.tree.treeId)).toBeDefined()
  })
})

describe('PUT /api/admin/users/:userId/sign-in', () => {
  it('turns sign-in off: the account is disabled and shown so', async () => {
    const { world, accounts, setSignIn } = await setUp()
    const response = await setSignIn('viewer', false)
    expect(response.status).toBe(200)
    expect(adminUserSchema.parse(await response.json())).toMatchObject({
      userId: world.users.viewer,
      status: 'sign_in_off',
      memberships: [{ treeId: world.tree.treeId, role: 'viewer' }],
    })
    expect(accounts.disabled.has(world.users.viewer)).toBe(true)
    expect(await signIns.isSignInOff(world.users.viewer)).toBe(true)
  })

  it('refuses every request from them at once, with the token they already hold', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, call, setSignIn } = await setUp()
    expect((await call('viewer', '/api/me')).status).toBe(200)
    await setSignIn('viewer', false)

    for (const path of [
      '/api/me',
      `/api/trees/${world.tree.treeId}/graph`,
      `/api/trees/${world.tree.treeId}/members`,
      '/api/me/deletion',
    ]) {
      const body = await refusal(await call('viewer', path), 403)
      expect(body.error).toBe('sign_in_off')
    }
    // Everyone else carries on.
    expect((await call('editor', `/api/trees/${world.tree.treeId}/graph`)).status).toBe(200)
  })

  it('turns sign-in back on, letting them in again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, accounts, call, setSignIn } = await setUp()
    await call('viewer', '/api/me')
    await setSignIn('viewer', false)

    const response = await setSignIn('viewer', true)
    expect(response.status).toBe(200)
    expect(adminUserSchema.parse(await response.json()).status).toBe('joined')
    expect(accounts.disabled.has(world.users.viewer)).toBe(false)
    expect((await call('viewer', '/api/me')).status).toBe(200)
  })

  it('can be asked either way again, changing nothing more', async () => {
    const { world, setSignIn } = await setUp()
    expect((await setSignIn('viewer', true)).status).toBe(200)
    expect((await setSignIn('viewer', false)).status).toBe(200)
    expect((await setSignIn('viewer', false)).status).toBe(200)
    expect(await signIns.isSignInOff(world.users.viewer)).toBe(true)
  })

  it('works for an account in no tree', async () => {
    const { world, setSignIn } = await setUp()
    expect((await setSignIn('nonMember', false)).status).toBe(200)
    expect(await signIns.isSignInOff(world.users.nonMember)).toBe(true)
  })

  it("refuses the admin's own account, and changes nothing", async () => {
    const { world, accounts, call, setSignIn } = await setUp()
    const body = await refusal(await setSignIn('admin', false), 409)
    expect(body.error).toBe('admin_account')
    expect(accounts.disabled.has(world.users.admin)).toBe(false)
    expect((await call('admin', '/api/admin/users')).status).toBe(200)
  })

  it("refuses another admin's account", async () => {
    const { world, accounts, setSignIn } = await setUp()
    accounts.admins.add(world.users.nonMember)
    const body = await refusal(await setSignIn('nonMember', false), 409)
    expect(body.error).toBe('admin_account')
    expect(await signIns.isSignInOff(world.users.nonMember)).toBe(false)
  })

  it('answers 404 for an account that does not exist', async () => {
    const { send } = await setUp()
    for (const enabled of [false, true]) {
      const response = await send('admin', 'PUT', `/api/admin/users/${randomUUID()}/sign-in`, {
        enabled,
      })
      expect((await refusal(response, 404)).error).toBe('not_found')
    }
  })

  it.each([
    ['something that is not JSON', '{'],
    ['nothing', {}],
    ['a string', { enabled: 'false' }],
    ['anything else', { enabled: false, userId: 'someone' }],
  ])('refuses %s', async (_case, body) => {
    const { world, accounts, send, userPath } = await setUp()
    const response = await send('admin', 'PUT', `${userPath('viewer')}/sign-in`, body)
    expect((await refusal(response, 400)).error).toBe('invalid_request')
    expect(accounts.disabled.has(world.users.viewer)).toBe(false)
  })

  it('logs the admin and the account by ID, never an email', async () => {
    const { world, setSignIn } = await setUp()
    const logged = await logsOf(async () => {
      await setSignIn('viewer', false)
      await setSignIn('viewer', true)
    })
    for (const action of ['sign_in_turned_off', 'sign_in_turned_on']) {
      expect(logged).toContain(
        JSON.stringify({
          level: 'info',
          event: 'admin_action',
          adminId: world.users.admin,
          action,
          userId: world.users.viewer,
        }),
      )
    }
    expect(logged).not.toContain('@')
  })
})

describe('GET /api/admin/users/:userId/deletion', () => {
  it('says what deleting the account would do, as for the person themselves', async () => {
    const { world, call, userPath } = await setUp()
    const plan = async (caller: SignedInCaller) =>
      accountDeletionPlanSchema.parse(
        await (await call('admin', `${userPath(caller)}/deletion`)).json(),
      )

    expect(await plan('viewer')).toEqual({
      treesToLeave: [world.tree.treeId],
      treesToDelete: [],
      lastOwnerOf: [],
    })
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

  it('answers 404 for a user with no account and no trees', async () => {
    const { call } = await setUp()
    const response = await call('admin', `/api/admin/users/${randomUUID()}/deletion`)
    expect((await refusal(response, 404)).error).toBe('not_found')
  })
})

describe('POST /api/admin/users/:userId/deletion', () => {
  it('removes them from each tree and deletes their account, leaving others alone', async () => {
    const { world, accounts, deleteUser } = await setUp()
    await memberships.addMembership({
      treeId: world.otherTree.treeId,
      userId: world.users.editor,
      role: 'viewer',
    })

    expect((await deleteUser('editor')).status).toBe(204)
    expect(await memberIds(world.tree.treeId)).not.toContain(world.users.editor)
    expect(await memberIds(world.otherTree.treeId)).not.toContain(world.users.editor)
    expect(await memberIds(world.tree.treeId)).toEqual(
      expect.arrayContaining([world.users.owner, world.users.viewer]),
    )
    expect(accounts.deleted).toEqual([world.users.editor])
  })

  it("records the removal in each tree's history as the site admin's (#209)", async () => {
    const { world, deleteUser } = await setUp()
    await memberships.addMembership({
      treeId: world.otherTree.treeId,
      userId: world.users.editor,
      role: 'viewer',
    })
    expect((await deleteUser('editor')).status).toBe(204)

    for (const treeId of [world.tree.treeId, world.otherTree.treeId]) {
      expect((await history.list(treeId, { limit: 50 })).entries).toEqual([
        expect.objectContaining({
          kind: 'member_removed',
          memberId: world.users.editor,
          userId: world.users.admin,
          admin: true,
        }),
      ])
    }
  })

  it('deletes an account in no tree', async () => {
    const { world, accounts, deleteUser } = await setUp()
    expect((await deleteUser('nonMember')).status).toBe(204)
    expect(accounts.deleted).toEqual([world.users.nonMember])
  })

  it('refuses the last owner of a tree with other members, naming it, and changes nothing', async () => {
    const { world, accounts, deleteUser } = await setUp()
    const body = await refusal(await deleteUser('owner'), 409)
    expect(body).toMatchObject({ error: 'last_owner', trees: [world.tree.treeId] })
    expect(await memberIds(world.tree.treeId)).toContain(world.users.owner)
    expect(accounts.deleted).toEqual([])
  })

  it('deletes a tree where they are the only member, once its exact name is typed', async () => {
    const { world, accounts, deleteUser } = await setUp()
    const { treeId, name } = world.otherTree
    await importSampleFamily(table, treeId)

    expect((await deleteUser('otherTreeMember', { trees: [{ treeId, name }] })).status).toBe(204)
    expect(await trees.getTree(treeId)).toBeUndefined()
    expect(await memberIds(treeId)).toEqual([])
    expect(accounts.deleted).toEqual([world.users.otherTreeMember])
    expect(await trees.getTree(world.tree.treeId)).toBeDefined()
  })

  it.each([
    ['no name', undefined],
    ['a different name', 'Some other tree'],
    ['the name in other letters', 'other tree'],
  ])('refuses %s for a tree that would be deleted, naming it', async (_case, typed) => {
    const { world, accounts, deleteUser } = await setUp()
    const { treeId } = world.otherTree
    const body = await refusal(
      await deleteUser('otherTreeMember', {
        trees: typed === undefined ? [] : [{ treeId, name: typed }],
      }),
      400,
    )
    expect(body).toMatchObject({ error: 'confirmation_mismatch', trees: [treeId] })
    expect(await trees.getTree(treeId)).toBeDefined()
    expect(accounts.deleted).toEqual([])
  })

  it('refuses while a tree that would be deleted is busy, keeping the account', async () => {
    const { world, accounts, deleteUser } = await setUp()
    const { treeId, name } = world.otherTree
    await holdTree(world, treeId)
    const body = await refusal(
      await deleteUser('otherTreeMember', { trees: [{ treeId, name }] }),
      409,
    )
    expect(body).toMatchObject({ error: 'import_in_progress', trees: [treeId] })
    expect(await trees.getTree(treeId)).toBeDefined()
    expect(accounts.deleted).toEqual([])
  })

  it("refuses the admin's own account and another admin's", async () => {
    const { world, accounts, deleteUser } = await setUp()
    accounts.admins.add(world.users.nonMember)
    expect((await refusal(await deleteUser('admin'), 409)).error).toBe('admin_account')
    expect((await refusal(await deleteUser('nonMember'), 409)).error).toBe('admin_account')
    expect(accounts.deleted).toEqual([])
  })

  it('removes the memberships of someone whose account has already gone', async () => {
    const { world, accounts, deleteUser } = await setUp()
    await accounts.deleteAccount(world.users.viewer)
    expect((await deleteUser('viewer')).status).toBe(204)
    expect(await memberIds(world.tree.treeId)).not.toContain(world.users.viewer)
  })

  it('answers 404 for a user with no account and no trees', async () => {
    const { send } = await setUp()
    const response = await send('admin', 'POST', `/api/admin/users/${randomUUID()}/deletion`, {
      trees: [],
    })
    expect((await refusal(response, 404)).error).toBe('not_found')
  })

  it('removes the sign-in item of someone whose sign-in was off', async () => {
    const { world, setSignIn, deleteUser } = await setUp()
    await setSignIn('nonMember', false)
    expect((await deleteUser('nonMember')).status).toBe(204)
    expect(await signIns.isSignInOff(world.users.nonMember)).toBe(false)
  })

  it.each([
    ['something that is not JSON', '{'],
    ['no trees', {}],
    ['anything else', { trees: [], userId: 'someone' }],
  ])('refuses %s', async (_case, body) => {
    const { accounts, deleteUser } = await setUp()
    expect((await refusal(await deleteUser('viewer', body), 400)).error).toBe('invalid_request')
    expect(accounts.deleted).toEqual([])
  })

  it('logs the admin and the IDs it touched, never an email or a tree name', async () => {
    const { world, deleteUser } = await setUp()
    const { treeId, name } = world.otherTree
    const logged = await logsOf(() => deleteUser('otherTreeMember', { trees: [{ treeId, name }] }))
    expect(logged).toContain(
      JSON.stringify({
        level: 'info',
        event: 'admin_action',
        adminId: world.users.admin,
        action: 'user_deleted',
        userId: world.users.otherTreeMember,
      }),
    )
    expect(logged).not.toContain('@')
    expect(logged).not.toContain(name)
  })
})

describe('POST /api/admin/trees/:treeId/deletions', () => {
  it('deletes the tree with everything in it, once its exact name is typed', async () => {
    const { world, accounts, deleteTree } = await setUp()
    const { treeId, name } = world.tree
    await importSampleFamily(table, treeId)

    const response = await deleteTree(treeId, name)
    expect(response.status).toBe(202)
    clearJobSchema.parse(await response.json())
    expect(await trees.getTree(treeId)).toBeUndefined()
    expect(await memberIds(treeId)).toEqual([])
    // Members lose the tree, not their accounts.
    expect(accounts.deleted).toEqual([])
    expect(await trees.getTree(world.otherTree.treeId)).toBeDefined()
  })

  it('lets the admin follow the deletion they started', async () => {
    const { world, call, deleteTree } = await setUp()
    const { treeId, name } = world.tree
    const started = clearJobSchema.parse(await (await deleteTree(treeId, name)).json())
    const response = await call('admin', `/api/trees/${treeId}/deletions/${started.id}`)
    expect(response.status).toBe(200)
    expect(clearJobSchema.parse(await response.json()).state).toBe('done')
  })

  it("deletes an owner's only tree, which the owner can't do themselves", async () => {
    const { world, deleteTree } = await setUp()
    const { treeId, name } = world.otherTree
    expect((await deleteTree(treeId, name)).status).toBe(202)
    expect(await trees.getTree(treeId)).toBeUndefined()
  })

  it.each([
    ['a different name', 'Some other tree'],
    ['the name in other letters', 'test tree'],
    ['the name with spaces', ' Test tree '],
  ])('refuses %s, and keeps the tree', async (_case, typed) => {
    const { world, deleteTree } = await setUp()
    const body = await refusal(await deleteTree(world.tree.treeId, typed), 400)
    expect(body.error).toBe('confirmation_mismatch')
    expect(await trees.getTree(world.tree.treeId)).toBeDefined()
  })

  it('refuses while the tree is busy', async () => {
    const { world, deleteTree } = await setUp()
    await holdTree(world, world.tree.treeId)
    const body = await refusal(await deleteTree(world.tree.treeId, world.tree.name), 409)
    expect(body.error).toBe('import_in_progress')
    expect(await trees.getTree(world.tree.treeId)).toBeDefined()
  })

  it('answers 404 for a tree that does not exist', async () => {
    const { deleteTree } = await setUp()
    expect((await refusal(await deleteTree(randomUUID(), 'Test tree'), 404)).error).toBe(
      'not_found',
    )
  })

  it.each([
    ['something that is not JSON', '{'],
    ['nothing', {}],
    ['anything else', { confirm: 'Test tree', force: true }],
  ])('refuses %s', async (_case, body) => {
    const { world, send } = await setUp()
    const path = `/api/admin/trees/${world.tree.treeId}/deletions`
    expect((await refusal(await send('admin', 'POST', path, body), 400)).error).toBe(
      'invalid_request',
    )
  })

  it('logs the admin and the tree by ID, never its name', async () => {
    const { world, deleteTree } = await setUp()
    const { treeId, name } = world.tree
    const logged = await logsOf(() => deleteTree(treeId, name))
    expect(logged).toContain(
      JSON.stringify({
        level: 'info',
        event: 'admin_action',
        adminId: world.users.admin,
        action: 'tree_deletion_started',
        treeId,
      }),
    )
    expect(logged).not.toContain(name)
    expect(logged).not.toContain('@')
  })
})
