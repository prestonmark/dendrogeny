import { ROLES, meSchema } from '@dendrogeny/domain'
import { Hono } from 'hono'
import { afterAll, describe, expect, it } from 'vitest'
import { handleError } from './app.ts'
import { createAuth, type AuthEnv } from './auth/middleware.ts'
import { createLocalApp, startLocalServer } from './local/app.ts'
import { seedLocalTree } from './local/seed.ts'
import { TEST_USER_HEADER, readTestSignIn } from './local/test-sign-in.ts'
import { createDynamoMembershipRepository } from './members/dynamodb.ts'
import { createDynamoSignInRepository } from './sign-in/dynamodb.ts'
import { CALLERS, accessCases } from './testing/callers.ts'
import { callAs, createTestTable, seedWorld } from './testing/dynamodb.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const world = await seedWorld(table)
const app = createLocalApp(table)

describe('GET /api/me, against DynamoDB Local', () => {
  it.each([
    ['owner', () => [{ treeId: world.tree.treeId, name: world.tree.name, role: 'owner' }]],
    ['editor', () => [{ treeId: world.tree.treeId, name: world.tree.name, role: 'editor' }]],
    ['viewer', () => [{ treeId: world.tree.treeId, name: world.tree.name, role: 'viewer' }]],
    ['nonMember', () => []],
    [
      'otherTreeMember',
      () => [{ treeId: world.otherTree.treeId, name: world.otherTree.name, role: 'owner' }],
    ],
  ] as const)('shows the %s only their own trees', async (caller, trees) => {
    const response = await callAs(app, world, caller, '/api/me')
    expect(response.status).toBe(200)
    expect(meSchema.parse(await response.json())).toEqual({
      userId: world.users[caller],
      trees: trees(),
    })
  })

  it('refuses a signed-out caller', async () => {
    const response = await callAs(app, world, 'signedOut', '/api/me')
    expect(response.status).toBe(401)
  })
})

describe('tree roles, against DynamoDB Local', () => {
  // One route per required role, mounted the way real tree routes are (ADR 0009).
  const memberships = createDynamoMembershipRepository(table)
  const auth = createAuth({
    memberships,
    signIns: createDynamoSignInRepository(table),
    getClaims: readTestSignIn,
  })
  const roleApp = new Hono<AuthEnv>()
  roleApp.use('/api/*', auth.authenticate)
  for (const role of ROLES) {
    roleApp.get(`/api/trees/:treeId/${role}`, auth.requireRole(role), (c) =>
      c.json({ role: c.var.membership.role }),
    )
  }
  roleApp.onError(handleError)

  for (const role of ROLES) {
    it.each(accessCases(role))(`a %s calling a ${role} route gets %i`, async (caller, status) => {
      const response = await callAs(
        roleApp,
        world,
        caller,
        `/api/trees/${world.tree.treeId}/${role}`,
      )
      expect(response.status).toBe(status)
    })
  }

  it("refuses a tree's owner in another tree", async () => {
    const response = await callAs(
      roleApp,
      world,
      'owner',
      `/api/trees/${world.otherTree.treeId}/viewer`,
    )
    expect(response.status).toBe(403)
  })

  it('covers every kind of caller', () => {
    expect(accessCases('viewer').map(([caller]) => caller)).toEqual([...CALLERS])
  })
})

describe('the local server', () => {
  it('serves the API over HTTP with the test sign-in', async () => {
    const server = await startLocalServer(app, 0)
    try {
      expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
      expect((await fetch(`${server.url}/api/me`)).status).toBe(401)
      const response = await fetch(`${server.url}/api/me`, {
        headers: { [TEST_USER_HEADER]: world.users.owner },
      })
      expect(response.status).toBe(200)
      expect(meSchema.parse(await response.json()).userId).toBe(world.users.owner)
    } finally {
      await server.close()
    }
  })

  it('seeds a sample tree with an owner, an editor and a viewer, once', async () => {
    const first = await seedLocalTree(table)
    const second = await seedLocalTree(table)
    expect(second).toEqual(first)

    for (const role of ROLES) {
      const response = await app.request('/api/me', {
        headers: { [TEST_USER_HEADER]: first.users[role] },
      })
      const me = meSchema.parse(await response.json())
      expect(me.trees).toEqual([{ treeId: first.treeId, name: first.name, role }])
    }
  })
})
