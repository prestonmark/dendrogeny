import { randomUUID } from 'node:crypto'
import {
  MAX_OWNED_TREES,
  adminTreeDetailSchema,
  adminTreeListSchema,
  adminTreeSchema,
  adminUserListSchema,
  adminUserSchema,
  apiErrorSchema,
  memberListSchema,
  memberSchema,
} from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryAccountDirectory } from '../accounts/memory.ts'
import { createMemoryMailer } from '../email/memory.ts'
import { createLocalApp } from '../local/app.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { CALLERS, type Caller, type SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { importSampleFamily } from '../testing/sample.ts'
import { createDynamoTreeRepository } from '../trees/dynamodb.ts'

// The admin's accounts and trees, and any tree's members (ADR 0012, #123). Accounts come from
// an in-memory directory in place of Cognito; emails go to a mailer that keeps them.

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const memberships = createDynamoMembershipRepository(table)
const trees = createDynamoTreeRepository(table)
const SITE = { name: 'Example Family Tree', url: 'https://tree.example.com' }
/** Small, so a handful of accounts and trees spans several pages. */
const PAGE_SIZE = 2

/** A world of its own, an account for each of its people, and a mailer that keeps what it sends. */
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
  const mailer = createMemoryMailer()
  const app = createLocalApp(table, { accounts, mailer, site: SITE, adminPageSize: PAGE_SIZE })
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
  const members = async () =>
    memberListSchema.parse(
      await (await call('owner', `/api/trees/${world.tree.treeId}/members`)).json(),
    ).members
  return { world, accounts, mailer, call, send, members }
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json()).error
}

/** Only the admin gets `ok`; members and others 403, the signed out 401. */
const adminCases = (ok: number) =>
  CALLERS.map(
    (caller) => [caller, caller === 'admin' ? ok : caller === 'signedOut' ? 401 : 403] as const,
  )

const newAddress = () => `new-${randomUUID().slice(0, 8)}@example.com`
const treePath = (world: TestWorld) => `/api/admin/trees/${world.tree.treeId}`

/** Every page of a list, following the cursor, checking each page's size. */
async function allPages<T>(
  read: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor?: string | undefined }>,
) {
  const items: T[] = []
  let cursor: string | undefined
  do {
    const page = await read(cursor)
    expect(page.items.length).toBeLessThanOrEqual(PAGE_SIZE)
    items.push(...page.items)
    cursor = page.nextCursor
  } while (cursor !== undefined)
  return items
}

describe('who may use them', () => {
  it.each(adminCases(200))('GET /api/admin/users answers the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { call } = await setUp()
    expect((await call(caller, '/api/admin/users')).status).toBe(ok)
  })

  it.each(adminCases(200))('GET /api/admin/trees answers the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { call } = await setUp()
    expect((await call(caller, '/api/admin/trees')).status).toBe(ok)
  })

  it.each(adminCases(200))('one user and one tree answer the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, call } = await setUp()
    expect((await call(caller, `/api/admin/users/${world.users.viewer}`)).status).toBe(ok)
    expect((await call(caller, treePath(world))).status).toBe(ok)
  })

  it.each(adminCases(201))('POST /api/admin/trees answers the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { send } = await setUp()
    const body = { name: 'Juniper family', ownerEmail: newAddress() }
    expect((await send(caller, 'POST', '/api/admin/trees', body)).status).toBe(ok)
  })

  it.each(adminCases(201))('inviting to any tree answers the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, send } = await setUp()
    const body = { email: newAddress(), role: 'viewer' }
    expect((await send(caller, 'POST', `${treePath(world)}/invitations`, body)).status).toBe(ok)
  })

  it.each(adminCases(200))('changing a role answers the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, send } = await setUp()
    const path = `${treePath(world)}/members/${world.users.viewer}/role`
    expect((await send(caller, 'PUT', path, { role: 'editor' })).status).toBe(ok)
  })

  it.each(adminCases(200))('resending answers the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, send } = await setUp()
    const path = `${treePath(world)}/members/${world.users.viewer}/invitation`
    expect((await send(caller, 'POST', path)).status).toBe(ok)
  })

  it.each(adminCases(204))('removing a member answers the %s with %i', async (caller, ok) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, send } = await setUp()
    const path = `${treePath(world)}/members/${world.users.viewer}`
    expect((await send(caller, 'DELETE', path)).status).toBe(ok)
  })

  it("never lets a tree's owner use them for their own tree", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { world, call } = await setUp()
    expect((await call('owner', treePath(world))).status).toBe(403)
  })
})

describe('GET /api/admin/users', () => {
  it('lists each account with its email, status, creation date and memberships', async () => {
    const { world, call } = await setUp()
    // The viewer has signed in, so has joined; the editor hasn't yet.
    await call('viewer', '/api/me')

    const response = await call('admin', `/api/admin/users/${world.users.viewer}`)
    expect(adminUserSchema.parse(await response.json())).toEqual({
      userId: world.users.viewer,
      email: world.emails.viewer,
      status: 'joined',
      createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as unknown,
      memberships: [{ treeId: world.tree.treeId, treeName: 'Test tree', role: 'viewer' }],
    })
    const editor = adminUserSchema.parse(
      await (await call('admin', `/api/admin/users/${world.users.editor}`)).json(),
    )
    expect(editor.status).toBe('invited')
  })

  it('says when sign-in is off, and lists an account in no tree', async () => {
    const { world, accounts, call } = await setUp()
    accounts.disabled.add(world.users.nonMember)
    const response = await call('admin', `/api/admin/users/${world.users.nonMember}`)
    expect(adminUserSchema.parse(await response.json())).toMatchObject({
      status: 'sign_in_off',
      memberships: [],
    })
  })

  it('pages through every account, each once', async () => {
    const { world, call } = await setUp()
    const users = await allPages(async (cursor) => {
      const query = cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`
      const response = await call('admin', `/api/admin/users${query}`)
      const page = adminUserListSchema.parse(await response.json())
      return { items: page.users, nextCursor: page.nextCursor }
    })
    const ids = users.map((user) => user.userId)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.sort()).toEqual(Object.values(world.users).sort())
  })

  it('refuses a cursor it did not give', async () => {
    const { call } = await setUp()
    expect(await errorOf(await call('admin', '/api/admin/users?cursor=%00%01'), 400)).toBe(
      'invalid_request',
    )
  })

  it('answers 404 for an account that does not exist', async () => {
    const { call } = await setUp()
    expect(await errorOf(await call('admin', `/api/admin/users/${randomUUID()}`), 404)).toBe(
      'not_found',
    )
  })
})

describe('GET /api/admin/trees', () => {
  it("lists each tree with its owners' emails, member count and creation date", async () => {
    const { world, call } = await setUp()
    const response = await call('admin', treePath(world))
    const detail = adminTreeDetailSchema.parse(await response.json())
    expect(detail).toMatchObject({
      treeId: world.tree.treeId,
      name: 'Test tree',
      memberCount: 3,
      owners: [{ userId: world.users.owner, email: world.emails.owner }],
    })
    expect(detail.createdAt).toMatch(/^\d{4}-\d\d-\d\dT/)
    expect(detail.members.map((member) => member.userId).sort()).toEqual(
      [world.users.owner, world.users.editor, world.users.viewer].sort(),
    )
  })

  it('pages through every tree, each once', async () => {
    const { world, call } = await setUp()
    const listed = await allPages(async (cursor) => {
      const query = cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`
      const response = await call('admin', `/api/admin/trees${query}`)
      const page = adminTreeListSchema.parse(await response.json())
      return { items: page.trees, nextCursor: page.nextCursor }
    })
    const ids = listed.map((tree) => tree.treeId)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual(expect.arrayContaining([world.tree.treeId, world.otherTree.treeId]))
    expect(listed.find((tree) => tree.treeId === world.otherTree.treeId)).toMatchObject({
      name: 'Other tree',
      memberCount: 1,
      owners: [{ userId: world.users.otherTreeMember, email: world.emails.otherTreeMember }],
    })
  })

  it('refuses a cursor it did not give', async () => {
    const { call } = await setUp()
    const forged = Buffer.from(JSON.stringify({ PK: 'TREE#x', SK: 'PERSON#y' })).toString(
      'base64url',
    )
    for (const cursor of ['not a cursor', forged]) {
      const response = await call('admin', `/api/admin/trees?cursor=${encodeURIComponent(cursor)}`)
      expect(await errorOf(response, 400)).toBe('invalid_request')
    }
  })

  it('answers 404 for a tree that does not exist', async () => {
    const { call } = await setUp()
    expect(await errorOf(await call('admin', `/api/admin/trees/${randomUUID()}`), 404)).toBe(
      'not_found',
    )
  })
})

describe('POST /api/admin/trees', () => {
  it('creates the tree for a new owner, makes their account, and invites them', async () => {
    const { accounts, mailer, send, call } = await setUp()
    const email = newAddress()
    const response = await send('admin', 'POST', '/api/admin/trees', {
      name: '  Juniper family ',
      ownerEmail: email,
    })

    expect(response.status).toBe(201)
    const tree = adminTreeSchema.parse(await response.json())
    expect(tree).toMatchObject({ name: 'Juniper family', memberCount: 1 })
    const [owner] = tree.owners
    expect(owner?.email).toBe(email)
    expect(accounts.created).toEqual([owner?.userId])
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0]?.to).toBe(email)
    expect(mailer.sent[0]?.text).toContain('Juniper family')

    // They own it, invited until they sign in, and the admin isn't a member of it.
    const detail = adminTreeDetailSchema.parse(
      await (await call('admin', `/api/admin/trees/${tree.treeId}`)).json(),
    )
    expect(detail.members).toEqual([
      expect.objectContaining({ userId: owner?.userId, role: 'owner', status: 'invited' }),
    ])
  })

  it('gives an existing account the tree, without making another', async () => {
    const { world, accounts, mailer, send } = await setUp()
    const response = await send('admin', 'POST', '/api/admin/trees', {
      name: 'Juniper family',
      ownerEmail: world.emails.viewer,
    })
    expect(response.status).toBe(201)
    expect(adminTreeSchema.parse(await response.json()).owners).toEqual([
      { userId: world.users.viewer, email: world.emails.viewer },
    ])
    expect(accounts.created).toEqual([])
    expect(mailer.sent.map((email) => email.to)).toEqual([world.emails.viewer])
  })

  it('refuses an owner who already owns as many trees as anyone may', async () => {
    const { world, send } = await setUp()
    for (let n = 1; n < MAX_OWNED_TREES; n += 1) {
      const treeId = randomUUID()
      await trees.createTreeWithOwner(
        { treeId, name: `Tree ${String(n)}` },
        { treeId, userId: world.users.owner, role: 'owner' },
      )
    }
    const response = await send('admin', 'POST', '/api/admin/trees', {
      name: 'One too many',
      ownerEmail: world.emails.owner,
    })
    expect(await errorOf(response, 409)).toBe('tree_limit')
  })

  it('keeps the tree when the email fails, saying so, with the tree and owner', async () => {
    const { mailer, send } = await setUp()
    mailer.failing = true
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await send('admin', 'POST', '/api/admin/trees', {
      name: 'Juniper family',
      ownerEmail: newAddress(),
    })
    expect(response.status).toBe(502)
    const body = apiErrorSchema.parse(await response.json())
    expect(body.error).toBe('email_failed')
    expect(body.member?.role).toBe('owner')
    expect(body.tree?.name).toBe('Juniper family')
    expect(await trees.getTree(body.tree?.treeId ?? '')).toBeDefined()
  })

  it.each([
    ['something that is not JSON', '{'],
    ['no owner', { name: 'Juniper family' }],
    [
      'a name with a web address (#144)',
      { name: 'Juniper family http://example.com', ownerEmail: 'juniper@example.com' },
    ],
    ['an owner email that is not one', { name: 'Juniper family', ownerEmail: 'juniper' }],
  ])('refuses %s', async (_case, body) => {
    const { accounts, send } = await setUp()
    expect(await errorOf(await send('admin', 'POST', '/api/admin/trees', body), 400)).toBe(
      'invalid_request',
    )
    expect(accounts.created).toEqual([])
  })
})

describe("any tree's members", () => {
  it('invites someone, as an owner would, and the owners see them', async () => {
    const { world, mailer, send, members } = await setUp()
    const email = newAddress()
    const response = await send('admin', 'POST', `${treePath(world)}/invitations`, {
      email,
      role: 'editor',
    })
    expect(response.status).toBe(201)
    expect(memberSchema.parse(await response.json())).toMatchObject({
      email,
      role: 'editor',
      status: 'invited',
    })
    expect(mailer.sent.map((sent) => sent.to)).toEqual([email])
    expect((await members()).map((member) => member.email)).toContain(email)
  })

  it('refuses someone already a member', async () => {
    const { world, send } = await setUp()
    const response = await send('admin', 'POST', `${treePath(world)}/invitations`, {
      email: world.emails.viewer,
      role: 'viewer',
    })
    expect(await errorOf(response, 409)).toBe('already_member')
  })

  it('sends an invitation again', async () => {
    const { world, mailer, send } = await setUp()
    const path = `${treePath(world)}/members/${world.users.viewer}/invitation`
    expect((await send('admin', 'POST', path)).status).toBe(200)
    expect(mailer.sent.map((sent) => sent.to)).toEqual([world.emails.viewer])
  })

  it('changes a role, but never leaves the tree without an owner', async () => {
    const { world, send, members } = await setUp()
    const role = (userId: string) => `${treePath(world)}/members/${userId}/role`

    const changed = await send('admin', 'PUT', role(world.users.viewer), { role: 'owner' })
    expect(memberSchema.parse(await changed.json()).role).toBe('owner')
    expect((await members()).find((m) => m.userId === world.users.viewer)?.role).toBe('owner')

    // Two owners now: one may stop being one, but not both.
    expect((await send('admin', 'PUT', role(world.users.owner), { role: 'viewer' })).status).toBe(
      200,
    )
    const refused = await send('admin', 'PUT', role(world.users.viewer), { role: 'viewer' })
    expect(await errorOf(refused, 409)).toBe('last_owner')
  })

  it('removes a member, deleting the account of someone left in no tree', async () => {
    const { world, accounts, send, members } = await setUp()
    const response = await send(
      'admin',
      'DELETE',
      `${treePath(world)}/members/${world.users.viewer}`,
    )
    expect(response.status).toBe(204)
    expect((await members()).map((member) => member.userId)).not.toContain(world.users.viewer)
    expect(accounts.deleted).toEqual([world.users.viewer])
  })

  it('keeps the account of an admin removed from their only tree (#143)', async () => {
    const { world, accounts, send } = await setUp()
    accounts.admins.add(world.users.nonMember)
    await memberships.addMembership({
      treeId: world.tree.treeId,
      userId: world.users.nonMember,
      role: 'viewer',
    })
    const response = await send(
      'admin',
      'DELETE',
      `${treePath(world)}/members/${world.users.nonMember}`,
    )
    expect(response.status).toBe(204)
    expect(accounts.deleted).toEqual([])
  })

  it('never removes the last owner', async () => {
    const { world, send } = await setUp()
    const response = await send(
      'admin',
      'DELETE',
      `${treePath(world)}/members/${world.users.owner}`,
    )
    expect(await errorOf(response, 409)).toBe('last_owner')
    expect(await memberships.getMembership(world.tree.treeId, world.users.owner)).toBeDefined()
  })

  it('answers 404 for a tree or member that does not exist', async () => {
    const { world, send } = await setUp()
    const nowhere = `/api/admin/trees/${randomUUID()}`
    expect(
      (
        await send('admin', 'POST', `${nowhere}/invitations`, {
          email: newAddress(),
          role: 'viewer',
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await send('admin', 'PUT', `${nowhere}/members/${world.users.viewer}/role`, {
          role: 'editor',
        })
      ).status,
    ).toBe(404)
    expect(
      (await send('admin', 'DELETE', `${treePath(world)}/members/${randomUUID()}`)).status,
    ).toBe(404)
    expect(
      (await send('admin', 'POST', `${treePath(world)}/members/${randomUUID()}/invitation`)).status,
    ).toBe(404)
  })
})

describe('family data and logs', () => {
  it('never answers with family data', async () => {
    const { world, call, send } = await setUp()
    const sample = await importSampleFamily(table, world.tree.treeId)
    const recordIds = [
      ...sample.imported.people,
      ...sample.imported.families,
      ...sample.imported.sources,
    ].map((record) => record.id)

    const bodies = await Promise.all(
      [
        await call('admin', '/api/admin/users'),
        await call('admin', `/api/admin/users/${world.users.owner}`),
        await call('admin', '/api/admin/trees'),
        await call('admin', treePath(world)),
        await send('admin', 'PUT', `${treePath(world)}/members/${world.users.viewer}/role`, {
          role: 'editor',
        }),
      ].map((response) => response.text()),
    )
    for (const body of bodies) {
      for (const id of recordIds) expect(body).not.toContain(id)
      expect(body).not.toMatch(/"(people|families|sources|events|names|notes)"/)
    }
  })

  it("logs each action with the admin's ID and the IDs it touched, never an email or name", async () => {
    const lines: string[] = []
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(
          args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '),
        )
      })
    }
    const { world, call, send } = await setUp()
    await call('admin', '/api/admin/users')
    await call('admin', `/api/admin/users/${world.users.viewer}`)
    await call('admin', '/api/admin/trees')
    await call('admin', treePath(world))
    await send('admin', 'POST', '/api/admin/trees', {
      name: 'Juniper family',
      ownerEmail: newAddress(),
    })
    await send('admin', 'POST', `${treePath(world)}/invitations`, {
      email: newAddress(),
      role: 'viewer',
    })
    await send('admin', 'POST', `${treePath(world)}/members/${world.users.editor}/invitation`)
    await send('admin', 'PUT', `${treePath(world)}/members/${world.users.editor}/role`, {
      role: 'viewer',
    })
    await send('admin', 'DELETE', `${treePath(world)}/members/${world.users.viewer}`)

    const actions = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry.event === 'admin_action')
    expect(actions.map((entry) => entry.action)).toEqual([
      'users_listed',
      'user_viewed',
      'trees_listed',
      'tree_viewed',
      'tree_created',
      'member_invited',
      'invitation_resent',
      'member_role_changed',
      'member_removed',
    ])
    for (const entry of actions) expect(entry.adminId).toBe(world.users.admin)
    expect(actions[1]).toMatchObject({ userId: world.users.viewer })
    expect(actions[3]).toMatchObject({ treeId: world.tree.treeId })
    expect(actions[8]).toMatchObject({ treeId: world.tree.treeId, userId: world.users.viewer })

    const logged = lines.join('\n')
    expect(logged).not.toContain('@')
    for (const name of ['Test tree', 'Juniper family']) expect(logged).not.toContain(name)
  })
})
