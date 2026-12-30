import { randomUUID } from 'node:crypto'
import { apiErrorSchema, displayNameSchema, meSchema } from '@dendrogeny/domain'
import { GetCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryAccountDirectory } from '../accounts/memory.ts'
import { createLocalApp } from '../local/app.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoSignInRepository } from '../sign-in/dynamodb.ts'
import { CALLERS, type Caller, type SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld } from '../testing/dynamodb.ts'
import { createDynamoNameRepository } from './dynamodb.ts'

// Setting your own display name (#171): PUT /api/me/name, shown in GET /api/me, never logged,
// and gone with the account however it's deleted (ADR 0012).
//
// In the seeded world the owner is the only owner of a tree with an editor and a viewer, and
// the other tree's member is the only member of theirs.

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const names = createDynamoNameRepository(table)
const signIns = createDynamoSignInRepository(table)
const memberships = createDynamoMembershipRepository(table)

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
  // Clears, and so tree deletions, run within the request, as on the local server.
  const app = createLocalApp(table, { accounts })
  const send = (caller: Caller, method: string, path: string, body?: unknown) =>
    callAs(app, world, caller, path, {
      method,
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    })
  const setName = (caller: Caller, body: unknown) => send(caller, 'PUT', '/api/me/name', body)
  const me = async (caller: SignedInCaller) => {
    const response = await callAs(app, world, caller, '/api/me')
    expect(response.status).toBe(200)
    return meSchema.parse(await response.json())
  }
  return { world, accounts, send, setName, me }
}

async function storedItem(userId: string) {
  const result = await table.client.send(
    new GetCommand({ TableName: table.tableName, Key: { PK: `USER#${userId}`, SK: 'ACCOUNT' } }),
  )
  return result.Item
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

describe('PUT /api/me/name', () => {
  it.each(CALLERS.map((caller) => [caller, caller === 'signedOut' ? 401 : 200] as const))(
    'answers the %s with %i: anyone signed in sets their own',
    async (caller, status) => {
      const { world, setName } = await setUp()
      const response = await setName(caller, { name: 'Rowan Quince' })
      expect(response.status).toBe(status)
      if (caller === 'signedOut') return
      expect(displayNameSchema.parse(await response.json())).toEqual({ name: 'Rowan Quince' })
      expect(await names.getName(world.users[caller])).toBe('Rowan Quince')
    },
  )

  it('refuses someone whose sign-in is off, leaving their name alone', async () => {
    const { world, setName } = await setUp()
    await names.setName(world.users.viewer, 'Willow Quince')
    await signIns.turnOff(world.users.viewer, world.users.admin, new Date())
    const response = await setName('viewer', { name: 'Someone else' })
    expect(response.status).toBe(403)
    expect(apiErrorSchema.parse(await response.json()).error).toBe('sign_in_off')
    expect(await names.getName(world.users.viewer)).toBe('Willow Quince')
  })

  it("changes only the caller's own name", async () => {
    const { world, setName } = await setUp()
    await setName('viewer', { name: 'Willow Quince' })
    await setName('owner', { name: 'Rowan Quince' })
    expect(await names.getName(world.users.viewer)).toBe('Willow Quince')
    expect(await names.getName(world.users.editor)).toBeUndefined()
  })

  it('stores it trimmed, and clears it when empty', async () => {
    const { world, setName } = await setUp()
    const set = await setName('editor', { name: '  Rowan Quince ' })
    expect(displayNameSchema.parse(await set.json())).toEqual({ name: 'Rowan Quince' })
    const cleared = await setName('editor', { name: '   ' })
    expect(cleared.status).toBe(200)
    expect(displayNameSchema.parse(await cleared.json())).toEqual({ name: null })
    expect(await names.getName(world.users.editor)).toBeUndefined()
    expect(await storedItem(world.users.editor)).toBeUndefined()
  })

  it.each([
    ['something that is not JSON', '{'],
    ['no name', {}],
    ['a name over 80 characters', { name: 'a'.repeat(81) }],
    ['a line break', { name: 'Rowan\nQuince' }],
    ['anything else', { name: 'Rowan', userId: 'someone' }],
  ])('refuses %s with 400, changing nothing', async (_case, body) => {
    const { world, setName } = await setUp()
    await names.setName(world.users.editor, 'Rowan Quince')
    const response = await setName('editor', body)
    expect(response.status).toBe(400)
    expect(apiErrorSchema.parse(await response.json()).error).toBe('invalid_request')
    expect(await names.getName(world.users.editor)).toBe('Rowan Quince')
  })

  it('refuses a body over 1,000 bytes', async () => {
    const { setName } = await setUp()
    const response = await setName('editor', { name: 'a'.repeat(2_000) })
    expect(response.status).toBe(413)
  })

  it('never logs the name', async () => {
    const { setName } = await setUp()
    const logs = await logsOf(async () => {
      await setName('editor', { name: 'Rowan Quince' })
      await setName('editor', { name: 'a'.repeat(81) })
    })
    expect(logs).not.toContain('Rowan')
    expect(logs).not.toContain('aaaa')
  })
})

describe('GET /api/me', () => {
  it('carries the name once set, for that person alone', async () => {
    const { setName, me } = await setUp()
    await setName('viewer', { name: 'Willow Quince' })
    expect((await me('viewer')).name).toBe('Willow Quince')
    expect(await me('owner')).not.toHaveProperty('name')
  })

  it('leaves the name out once cleared', async () => {
    const { setName, me } = await setUp()
    await setName('viewer', { name: 'Willow Quince' })
    await setName('viewer', { name: '' })
    expect(await me('viewer')).not.toHaveProperty('name')
  })
})

describe('deleting the account deletes the name', () => {
  it('when they delete it themselves', async () => {
    const { world, setName, send } = await setUp()
    await setName('editor', { name: 'Rowan Quince' })
    expect((await send('editor', 'POST', '/api/me/deletion', { trees: [] })).status).toBe(204)
    expect(await storedItem(world.users.editor)).toBeUndefined()
  })

  it('when the admin deletes it', async () => {
    const { world, setName, send } = await setUp()
    await setName('nonMember', { name: 'Rowan Quince' })
    const response = await send(
      'admin',
      'POST',
      `/api/admin/users/${world.users.nonMember}/deletion`,
      { trees: [] },
    )
    expect(response.status).toBe(204)
    expect(await storedItem(world.users.nonMember)).toBeUndefined()
  })

  it('when the admin deletes it while their sign-in is off', async () => {
    const { world, setName, send } = await setUp()
    await setName('nonMember', { name: 'Rowan Quince' })
    await signIns.turnOff(world.users.nonMember, world.users.admin, new Date())
    const response = await send(
      'admin',
      'POST',
      `/api/admin/users/${world.users.nonMember}/deletion`,
      { trees: [] },
    )
    expect(response.status).toBe(204)
    expect(await storedItem(world.users.nonMember)).toBeUndefined()
  })

  it('when an owner removes them from their last tree', async () => {
    const { world, setName, send, accounts } = await setUp()
    await setName('viewer', { name: 'Willow Quince' })
    const response = await send(
      'owner',
      'DELETE',
      `/api/trees/${world.tree.treeId}/members/${world.users.viewer}`,
    )
    expect(response.status).toBe(204)
    expect(accounts.deleted).toContain(world.users.viewer)
    expect(await storedItem(world.users.viewer)).toBeUndefined()
  })

  it('when they leave their last tree', async () => {
    const { world, setName, send, accounts } = await setUp()
    await setName('viewer', { name: 'Willow Quince' })
    const response = await send('viewer', 'DELETE', `/api/trees/${world.tree.treeId}/membership`)
    expect(response.status).toBe(204)
    expect(accounts.deleted).toContain(world.users.viewer)
    expect(await storedItem(world.users.viewer)).toBeUndefined()
  })

  it("but not when they leave a tree and keep their account, nor anyone else's", async () => {
    const { world, setName, send } = await setUp()
    await setName('owner', { name: 'Rowan Quince' })
    await setName('editor', { name: 'Hazel Brightwater' })
    // The editor is in the other tree too, so leaving this one keeps their account.
    await memberships.addMembership({
      treeId: world.otherTree.treeId,
      userId: world.users.editor,
      role: 'viewer',
    })
    await names.setName(randomUUID(), 'Someone unrelated')
    expect(
      (await send('editor', 'DELETE', `/api/trees/${world.tree.treeId}/membership`)).status,
    ).toBe(204)
    expect(await names.getName(world.users.editor)).toBe('Hazel Brightwater')
    expect(await names.getName(world.users.owner)).toBe('Rowan Quince')
  })
})
