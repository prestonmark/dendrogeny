import { meSchema } from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalApp } from '../local/app.ts'
import { CALLERS } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld } from '../testing/dynamodb.ts'

// The system admin (ADR 0012, #122): a Cognito group, never a member of any tree. Every tree
// route's own tests include the admin among the callers it refuses (see testing/callers.ts);
// these check the admin's side.

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const app = createLocalApp(table)
const world = await seedWorld(table)

describe('/api/admin', () => {
  // No admin routes exist yet (#123, #124): the admin passes the check and finds nothing,
  // and everyone else is stopped before that, so a route added later is covered at once.
  const expected = (caller: (typeof CALLERS)[number]) =>
    caller === 'admin' ? 404 : caller === 'signedOut' ? 401 : 403

  for (const method of ['GET', 'POST', 'PUT', 'DELETE'] as const) {
    it.each(CALLERS.map((caller) => [caller, expected(caller)] as const))(
      `answers ${method} from the %s with %i`,
      async (caller, status) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const response = await callAs(app, world, caller, '/api/admin/users', { method })
        expect(response.status).toBe(status)
      },
    )
  }

  it('stops a non-admin at the admin path itself', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await callAs(app, world, 'owner', '/api/admin')).status).toBe(403)
  })
})

describe('GET /api/me', () => {
  it('says the admin is one, and lists no trees for them', async () => {
    const response = await callAs(app, world, 'admin', '/api/me')
    expect(meSchema.parse(await response.json())).toEqual({
      userId: world.users.admin,
      trees: [],
      admin: true,
    })
  })

  it.each(['owner', 'editor', 'viewer', 'nonMember', 'otherTreeMember'] as const)(
    'says nothing about it to the %s',
    async (caller) => {
      const response = await callAs(app, world, caller, '/api/me')
      expect(await response.json()).not.toHaveProperty('admin')
    },
  )
})

describe("the admin and a tree's data", () => {
  it.each([
    'graph',
    'members',
    'sources',
    // Following a deletion checks for itself, as its tree may have gone.
    'deletions/11111111-1111-4111-8111-111111111111',
  ])('refuses the admin the tree’s %s', async (path) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const response = await callAs(app, world, 'admin', `/api/trees/${world.tree.treeId}/${path}`)
    expect(response.status).toBe(403)
  })
})
