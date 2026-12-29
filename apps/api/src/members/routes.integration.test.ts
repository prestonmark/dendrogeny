import { randomUUID } from 'node:crypto'
import { UpdateCommand } from '@aws-sdk/lib-dynamodb'
import { apiErrorSchema, memberListSchema, memberSchema, meSchema } from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryAccountDirectory } from '../accounts/memory.ts'
import { createLocalApp } from '../local/app.ts'
import { accessCases, type Caller, type SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { createDynamoMembershipRepository } from './dynamodb.ts'

// A tree's members: listing, changing roles, removing and leaving (ADR 0012, #117).

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const memberships = createDynamoMembershipRepository(table)

/** A world of its own, and an app whose account directory knows its people's emails. */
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
  const app = createLocalApp(table, { accounts })
  const call = (caller: Caller, path: string, init: RequestInit = {}) =>
    callAs(app, world, caller, path, init)
  return { world, accounts, call }
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
})

const membersPath = (world: TestWorld) => `/api/trees/${world.tree.treeId}/members`
const memberPath = (world: TestWorld, caller: SignedInCaller) =>
  `${membersPath(world)}/${world.users[caller]}`

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json()).error
}

async function listMembers(setup: Awaited<ReturnType<typeof setUp>>) {
  const response = await setup.call('owner', membersPath(setup.world))
  expect(response.status).toBe(200)
  return memberListSchema.parse(await response.json()).members
}

/** The trees a caller sees in GET /api/me. */
async function treesOf(setup: Awaited<ReturnType<typeof setUp>>, caller: SignedInCaller) {
  const response = await setup.call(caller, '/api/me')
  expect(response.status).toBe(200)
  return meSchema.parse(await response.json()).trees.map((tree) => tree.treeId)
}

describe('GET /api/trees/:treeId/members', () => {
  it.each(accessCases('owner'))('answers the %s with %i', async (caller, status) => {
    const { world, call } = await setUp()
    expect((await call(caller, membersPath(world))).status).toBe(status)
  })

  it("lists the tree's members by email, with roles and statuses, and no one else", async () => {
    const setup = await setUp()
    const { world } = setup
    const members = await listMembers(setup)

    expect(members.map((member) => member.email)).toEqual(
      [world.emails.editor, world.emails.owner, world.emails.viewer].sort(),
    )
    const byUser = new Map(members.map((member) => [member.userId, member]))
    expect(byUser.get(world.users.owner)?.role).toBe('owner')
    expect(byUser.get(world.users.editor)?.role).toBe('editor')
    expect(byUser.get(world.users.viewer)?.role).toBe('viewer')
    expect(byUser.has(world.users.otherTreeMember)).toBe(false)
    expect(members.every((member) => member.status === 'invited')).toBe(true)
  })

  it('shows a member as joined once they have signed in, and records it only once', async () => {
    const setup = await setUp()
    const { world } = setup
    await setup.call('editor', '/api/me')
    const first = (await listMembers(setup)).find((m) => m.userId === world.users.editor)
    expect(first?.status).toBe('joined')
    expect(first?.joinedAt).toMatch(/^\d{4}-\d\d-\d\dT/)

    await setup.call('editor', '/api/me')
    const again = (await listMembers(setup)).find((m) => m.userId === world.users.editor)
    expect(again?.joinedAt).toBe(first?.joinedAt)
    // Signing in records it for the caller alone.
    const viewer = (await listMembers(setup)).find((m) => m.userId === world.users.viewer)
    expect(viewer?.status).toBe('invited')
  })

  it('lists a member whose email was never recorded without one', async () => {
    const setup = await setUp()
    const { world } = setup
    const unrecorded = randomUUID()
    await memberships.addMembership({
      treeId: world.tree.treeId,
      userId: unrecorded,
      role: 'viewer',
    })
    const member = (await listMembers(setup)).find((m) => m.userId === unrecorded)
    expect(member).toEqual({ userId: unrecorded, role: 'viewer', status: 'invited' })
  })
})

describe('PUT /api/trees/:treeId/members/:userId/role', () => {
  const changeRole = (
    setup: Awaited<ReturnType<typeof setUp>>,
    caller: Caller,
    target: SignedInCaller,
    body: unknown,
  ) => setup.call(caller, `${memberPath(setup.world, target)}/role`, json('PUT', body))

  it.each(accessCases('owner'))('answers the %s with %i', async (caller, status) => {
    const setup = await setUp()
    expect((await changeRole(setup, caller, 'viewer', { role: 'editor' })).status).toBe(status)
  })

  it('changes the role, and answers with the member', async () => {
    const setup = await setUp()
    const { world } = setup
    const response = await changeRole(setup, 'owner', 'viewer', { role: 'editor' })
    expect(response.status).toBe(200)
    expect(memberSchema.parse(await response.json())).toMatchObject({
      userId: world.users.viewer,
      email: world.emails.viewer,
      role: 'editor',
    })
    expect((await listMembers(setup)).find((m) => m.userId === world.users.viewer)?.role).toBe(
      'editor',
    )
    // The new role counts at once.
    const edit = await setup.call('viewer', `/api/trees/${world.tree.treeId}/changes`, {
      ...json('POST', { creates: [], updates: [], deletes: [] }),
    })
    expect(edit.status).not.toBe(403)
  })

  it.each([
    ['an unknown role', { role: 'admin' }],
    ['no role', {}],
    ['something that is not JSON', '{'],
  ])('refuses %s', async (_case, body) => {
    const setup = await setUp()
    expect(await errorOf(await changeRole(setup, 'owner', 'viewer', body), 400)).toBe(
      'invalid_request',
    )
  })

  it("answers 404 for someone who isn't a member, including another tree's", async () => {
    const setup = await setUp()
    expect(
      await errorOf(await changeRole(setup, 'owner', 'nonMember', { role: 'editor' }), 404),
    ).toBe('not_found')
    expect(
      await errorOf(await changeRole(setup, 'owner', 'otherTreeMember', { role: 'editor' }), 404),
    ).toBe('not_found')
  })

  it("refuses to demote the tree's only owner", async () => {
    const setup = await setUp()
    expect(await errorOf(await changeRole(setup, 'owner', 'owner', { role: 'editor' }), 409)).toBe(
      'last_owner',
    )
    expect((await listMembers(setup)).find((m) => m.userId === setup.world.users.owner)?.role).toBe(
      'owner',
    )
  })

  it('lets an owner step down while another owner stays', async () => {
    const setup = await setUp()
    await changeRole(setup, 'owner', 'editor', { role: 'owner' })
    expect((await changeRole(setup, 'owner', 'owner', { role: 'viewer' })).status).toBe(200)
    // No longer an owner, so no longer allowed to list members.
    expect((await setup.call('owner', membersPath(setup.world))).status).toBe(403)
  })

  it('keeps an owner when two owners demote each other at the same moment', async () => {
    const setup = await setUp()
    await changeRole(setup, 'owner', 'editor', { role: 'owner' })
    const [first, second] = await Promise.all([
      changeRole(setup, 'owner', 'editor', { role: 'viewer' }),
      changeRole(setup, 'editor', 'owner', { role: 'viewer' }),
    ])
    expect([first.status, second.status].sort()).toEqual([200, 409])
    const owners = (await memberships.listMembers(setup.world.tree.treeId)).filter(
      (member) => member.role === 'owner',
    )
    expect(owners).toHaveLength(1)
  })
})

describe('DELETE /api/trees/:treeId/members/:userId', () => {
  const remove = (
    setup: Awaited<ReturnType<typeof setUp>>,
    caller: Caller,
    target: SignedInCaller,
  ) => setup.call(caller, memberPath(setup.world, target), { method: 'DELETE' })

  it.each(accessCases('owner', 204))('answers the %s with %i', async (caller, status) => {
    const setup = await setUp()
    expect((await remove(setup, caller, 'viewer')).status).toBe(status)
  })

  it('removes them: they lose the tree and its routes, and leave the list', async () => {
    const setup = await setUp()
    const { world } = setup
    expect((await remove(setup, 'owner', 'viewer')).status).toBe(204)
    expect((await listMembers(setup)).map((m) => m.userId)).not.toContain(world.users.viewer)
    expect(await treesOf(setup, 'viewer')).not.toContain(world.tree.treeId)
    expect((await setup.call('viewer', `/api/trees/${world.tree.treeId}/graph`)).status).toBe(403)
  })

  it('takes their "This is me" link with them', async () => {
    const setup = await setUp()
    const { world } = setup
    // Set straight on the item: the person it names doesn't matter here.
    await table.client.send(
      new UpdateCommand({
        TableName: table.tableName,
        Key: { PK: `TREE#${world.tree.treeId}`, SK: `MEMBER#${world.users.viewer}` },
        UpdateExpression: 'SET personId = :person',
        ExpressionAttributeValues: { ':person': randomUUID() },
      }),
    )
    await remove(setup, 'owner', 'viewer')
    await memberships.addMembership({
      treeId: world.tree.treeId,
      userId: world.users.viewer,
      role: 'viewer',
    })
    const response = await setup.call('viewer', '/api/me')
    const tree = meSchema
      .parse(await response.json())
      .trees.find((summary) => summary.treeId === world.tree.treeId)
    expect(tree?.personId).toBeUndefined()
  })

  it('deletes the account of someone left in no tree, and keeps the account of someone in another', async () => {
    const setup = await setUp()
    const { world, accounts } = setup
    await memberships.addMembership({
      treeId: world.otherTree.treeId,
      userId: world.users.editor,
      role: 'viewer',
    })
    const viewer = await remove(setup, 'owner', 'viewer')
    const editor = await remove(setup, 'owner', 'editor')

    expect(accounts.deleted).toEqual([world.users.viewer])
    // The owner can't tell the two apart: the answers are the same.
    expect([viewer.status, await viewer.text()]).toEqual([editor.status, await editor.text()])
  })

  it("refuses to remove the tree's only owner, and answers 404 for anyone not in it", async () => {
    const setup = await setUp()
    expect(await errorOf(await remove(setup, 'owner', 'owner'), 409)).toBe('last_owner')
    expect(await errorOf(await remove(setup, 'owner', 'nonMember'), 404)).toBe('not_found')
    expect(await errorOf(await remove(setup, 'owner', 'otherTreeMember'), 404)).toBe('not_found')
    expect(setup.accounts.deleted).toEqual([])
  })

  it('removes another owner while one stays', async () => {
    const setup = await setUp()
    await setup.call(
      'owner',
      `${memberPath(setup.world, 'editor')}/role`,
      json('PUT', { role: 'owner' }),
    )
    expect((await remove(setup, 'owner', 'editor')).status).toBe(204)
  })
})

describe('DELETE /api/trees/:treeId/membership (leaving)', () => {
  const leave = (setup: Awaited<ReturnType<typeof setUp>>, caller: Caller) =>
    setup.call(caller, `/api/trees/${setup.world.tree.treeId}/membership`, { method: 'DELETE' })

  it.each<[Caller, number]>([
    ['owner', 409],
    ['editor', 204],
    ['viewer', 204],
    ['nonMember', 403],
    ['otherTreeMember', 403],
    ['signedOut', 401],
  ])('answers the %s with %i (the owner is the only one)', async (caller, status) => {
    const setup = await setUp()
    expect((await leave(setup, caller)).status).toBe(status)
  })

  it('takes them out of the tree, and deletes their account when it was their last', async () => {
    const setup = await setUp()
    const { world, accounts } = setup
    expect((await leave(setup, 'viewer')).status).toBe(204)
    expect(await treesOf(setup, 'viewer')).toEqual([])
    expect(accounts.deleted).toEqual([world.users.viewer])
  })

  it('keeps the account of someone still in another tree', async () => {
    const setup = await setUp()
    const { world, accounts } = setup
    await memberships.addMembership({
      treeId: world.otherTree.treeId,
      userId: world.users.viewer,
      role: 'viewer',
    })
    await leave(setup, 'viewer')
    expect(await treesOf(setup, 'viewer')).toEqual([world.otherTree.treeId])
    expect(accounts.deleted).toEqual([])
  })

  it('lets an owner leave while another owner stays, but not the last', async () => {
    const setup = await setUp()
    expect(await errorOf(await leave(setup, 'owner'), 409)).toBe('last_owner')
    await setup.call(
      'owner',
      `${memberPath(setup.world, 'editor')}/role`,
      json('PUT', { role: 'owner' }),
    )
    expect((await leave(setup, 'owner')).status).toBe(204)
  })
})

describe('POST /api/trees', () => {
  it("records the new tree's owner with their email", async () => {
    const setup = await setUp()
    const created = await setup.call('owner', '/api/trees', json('POST', { name: 'Second tree' }))
    expect(created.status).toBe(201)
    const { treeId } = (await created.json()) as { treeId: string }
    const response = await setup.call('owner', `/api/trees/${treeId}/members`)
    expect(memberListSchema.parse(await response.json()).members).toEqual([
      expect.objectContaining({
        userId: setup.world.users.owner,
        email: setup.world.emails.owner,
        role: 'owner',
        status: 'joined',
      }),
    ])
  })
})

// The admin is in no tree, so leaving or losing their only tree must not delete their account,
// whoever asks (ADR 0012, #143). Their account is in the admins group in each test.
describe("an admin's account (#143)", () => {
  /** A world whose admin is in the admins group, and in the main tree as a viewer. */
  async function withAdminInTree() {
    const setup = await setUp()
    const { world, accounts } = setup
    accounts.admins.add(world.users.admin)
    // As an owner would add them: inviting their address finds their account.
    const invited = await setup.call(
      'owner',
      `/api/trees/${world.tree.treeId}/invitations`,
      json('POST', { email: world.emails.admin, role: 'viewer' }),
    )
    expect(invited.status).toBe(201)
    return setup
  }

  /** The events logged as info, parsed. */
  function infoEvents() {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    return () =>
      info.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
  }

  it('keeps it when an owner removes them from their only tree, answering as for anyone', async () => {
    const setup = await withAdminInTree()
    const { world, accounts } = setup
    const events = infoEvents()
    const response = await setup.call('owner', memberPath(world, 'admin'), { method: 'DELETE' })
    expect([response.status, await response.text()]).toEqual([204, ''])
    expect((await listMembers(setup)).map((m) => m.userId)).not.toContain(world.users.admin)
    expect(accounts.deleted).toEqual([])
    expect(events()).toContainEqual({
      level: 'info',
      event: 'admin_account_kept',
      userId: world.users.admin,
    })
  })

  it('keeps it when they leave their only tree', async () => {
    const setup = await withAdminInTree()
    const { world, accounts } = setup
    const response = await setup.call('admin', `/api/trees/${world.tree.treeId}/membership`, {
      method: 'DELETE',
    })
    expect(response.status).toBe(204)
    expect(await treesOf(setup, 'admin')).toEqual([])
    expect(accounts.deleted).toEqual([])
  })

  it("keeps the account when it can't tell whether it's an admin's", async () => {
    const setup = await setUp()
    const { world, accounts } = setup
    vi.spyOn(accounts, 'isAdmin').mockRejectedValue(new Error('TooManyRequestsException'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await setup.call('owner', memberPath(world, 'viewer'), { method: 'DELETE' })
    expect(response.status).toBe(204)
    expect(accounts.deleted).toEqual([])
    expect(errors.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toContainEqual({
      level: 'error',
      event: 'account_not_deleted',
      userId: world.users.viewer,
      errorType: 'Error',
    })
  })
})
