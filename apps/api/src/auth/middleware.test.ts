import { ROLES, hasAtLeastRole, type Role } from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleError } from '../app.ts'
import { createMemoryMembershipRepository } from '../members/memory.ts'
import type { MembershipRepository } from '../members/repository.ts'
import { createMemorySignInRepository } from '../sign-in/memory.ts'
import type { SignInRepository } from '../sign-in/repository.ts'
import { createAuth, type AuthEnv } from './middleware.ts'

const USER = 'user-1'
const TREE = 'tree-a'
const OTHER_TREE = 'tree-b'

/** Claims API Gateway passes on for a Cognito access token. */
function accessClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sub: USER,
    token_use: 'access',
    client_id: 'web-client',
    username: USER,
    scope: 'openid email profile',
    ...overrides,
  }
}

/** Claims of a Cognito ID token, which carries personal details. */
const ID_TOKEN_CLAIMS = {
  sub: USER,
  token_use: 'id',
  aud: 'web-client',
  email: 'person@example.com',
  name: 'Example Person',
  'cognito:username': 'person@example.com',
}

/** Tests hand claims to the app through Hono's env, as lambda.ts does from the event. */
const getClaims = (c: Context) => (c.env as { claims?: unknown } | undefined)?.claims

function repositoryWith(role: Role): MembershipRepository {
  return createMemoryMembershipRepository({
    trees: [
      { treeId: TREE, name: 'Tree A' },
      { treeId: OTHER_TREE, name: 'Tree B' },
    ],
    memberships: [{ treeId: TREE, userId: USER, role }],
  })
}

/** A small app with one route per required role, mounted the way real tree routes are. */
function buildApp(
  memberships: MembershipRepository,
  signIns: SignInRepository = createMemorySignInRepository(),
) {
  const auth = createAuth({ memberships, signIns, getClaims })
  const app = new Hono<AuthEnv>()
  app.use('/api/*', auth.authenticate)
  app.get('/api/whoami', (c) => c.json({ userId: c.var.userId }))
  app.use('/api/admin/*', auth.requireAdmin)
  app.get('/api/admin/check', (c) => c.json({ userId: c.var.userId, isAdmin: c.var.isAdmin }))
  for (const role of ROLES) {
    app.get(`/api/trees/:treeId/needs-${role}`, auth.requireRole(role), (c) =>
      c.json({ treeId: c.req.param('treeId'), role: c.var.membership.role }),
    )
  }
  app.onError(handleError)
  return app
}

function get(app: ReturnType<typeof buildApp>, path: string, claims?: unknown) {
  return app.request(path, {}, claims === undefined ? {} : { claims })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('authenticate', () => {
  const app = buildApp(repositoryWith('viewer'))

  it('lets a request with access token claims through, with the user ID', async () => {
    const response = await get(app, '/api/whoami', accessClaims())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ userId: USER })
  })

  it('returns 401 when there are no claims', async () => {
    const response = await get(app, '/api/whoami')
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'unauthenticated' })
  })

  it.each([
    ['sub is missing', accessClaims({ sub: undefined })],
    ['sub is empty', accessClaims({ sub: '' })],
    ['sub is not a string', accessClaims({ sub: 42 })],
    ['token_use is missing', accessClaims({ token_use: undefined })],
    ['claims are not an object', 'sub=user-1'],
    ['claims are null', null],
  ])('returns 401 when %s', async (_case, claims) => {
    const response = await get(app, '/api/whoami', claims)
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'unauthenticated' })
  })

  it('returns 401 for an ID token', async () => {
    const response = await get(app, '/api/whoami', ID_TOKEN_CLAIMS)
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'unauthenticated' })
  })
})

describe('requireRole', () => {
  const pairings = ROLES.flatMap((actual) => ROLES.map((required) => [actual, required] as const))

  it.each(pairings)('a %s on a route needing %s', async (actual, required) => {
    const app = buildApp(repositoryWith(actual))
    const response = await get(app, `/api/trees/${TREE}/needs-${required}`, accessClaims())
    if (hasAtLeastRole(actual, required)) {
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ treeId: TREE, role: actual })
    } else {
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: 'forbidden' })
    }
  })

  it('returns 403 to someone who is not a member of any tree', async () => {
    const app = buildApp(createMemoryMembershipRepository())
    const response = await get(app, `/api/trees/${TREE}/needs-viewer`, accessClaims())
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'forbidden' })
  })

  it("returns 403 to an owner of one tree asking for another tree's data", async () => {
    const app = buildApp(repositoryWith('owner'))
    const response = await get(app, `/api/trees/${OTHER_TREE}/needs-viewer`, accessClaims())
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'forbidden' })
  })

  it('returns 500 without details when the repository fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing: MembershipRepository = {
      getMembership: () => Promise.reject(new Error('Table unavailable: person@example.com')),
      listTreesForUser: () => Promise.resolve([]),
      listMembershipsForUser: () => Promise.resolve([]),
      addMembership: () => Promise.resolve(),
      listMembers: () => Promise.resolve([]),
      changeRole: () => Promise.resolve(undefined),
      removeMembership: () => Promise.resolve(false),
      recordFirstSignIn: () => Promise.resolve(),
      getMember: () => Promise.resolve(undefined),
      inviteMember: () => Promise.reject(new Error('not used')),
      countInvitation: () => Promise.resolve(),
      invitationsToday: () => Promise.resolve(0),
    }
    const response = await get(buildApp(failing), `/api/trees/${TREE}/needs-viewer`, accessClaims())
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'internal_error' })
  })
})

describe('the system admin (ADR 0012, #122)', () => {
  const adminClaims = accessClaims({ 'cognito:groups': '[admins]' })

  it('lets the admin through admin routes', async () => {
    const app = buildApp(createMemoryMembershipRepository())
    const response = await get(app, '/api/admin/check', adminClaims)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ userId: USER, isAdmin: true })
  })

  it.each([
    ['no groups', accessClaims()],
    ['other groups', accessClaims({ 'cognito:groups': ['others'] })],
  ])('refuses someone with %s on admin routes, even an owner', async (_case, claims) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const response = await get(buildApp(repositoryWith('owner')), '/api/admin/check', claims)
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'forbidden' })
  })

  it('needs signing in before the admin check', async () => {
    const response = await get(buildApp(repositoryWith('owner')), '/api/admin/check')
    expect(response.status).toBe(401)
  })

  it('never lets the admin into a tree they are not a member of', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const app = buildApp(createMemoryMembershipRepository())
    for (const role of ROLES) {
      const response = await get(app, `/api/trees/${TREE}/needs-${role}`, adminClaims)
      expect(response.status).toBe(403)
    }
  })

  it('gives an admin who is a member of the tree only their role there', async () => {
    const app = buildApp(repositoryWith('viewer'))
    expect((await get(app, `/api/trees/${TREE}/needs-viewer`, adminClaims)).status).toBe(200)
    expect((await get(app, `/api/trees/${TREE}/needs-editor`, adminClaims)).status).toBe(403)
  })

  it('logs a refusal with the user ID only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await get(buildApp(repositoryWith('owner')), '/api/admin/check', accessClaims())
    expect(warn).toHaveBeenCalledWith(
      JSON.stringify({ level: 'warn', event: 'forbidden', userId: USER, required: 'admin' }),
    )
  })
})

describe('sign-in turned off (ADR 0012, #124)', () => {
  const signedOff = () => createMemorySignInRepository([USER])

  it.each([
    ['any route', '/api/whoami'],
    ['a tree route, even for a member', `/api/trees/${TREE}/needs-viewer`],
  ])('refuses %s with 403 sign_in_off, while the token is still valid', async (_case, path) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const response = await get(buildApp(repositoryWith('owner'), signedOff()), path, accessClaims())
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'sign_in_off' })
  })

  it('refuses an admin whose sign-in is off too', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const claims = accessClaims({ 'cognito:groups': ['admins'] })
    const app = buildApp(createMemoryMembershipRepository(), signedOff())
    expect((await get(app, '/api/admin/check', claims)).status).toBe(403)
  })

  it('lets everyone else through', async () => {
    const app = buildApp(repositoryWith('viewer'), createMemorySignInRepository(['someone-else']))
    expect((await get(app, '/api/whoami', accessClaims())).status).toBe(200)
  })

  it('answers 401 for a missing token without reading sign-in', async () => {
    const signIns: SignInRepository = {
      ...createMemorySignInRepository(),
      isSignInOff: () => Promise.reject(new Error('should not be read')),
    }
    expect((await get(buildApp(repositoryWith('viewer'), signIns), '/api/whoami')).status).toBe(401)
  })

  it('fails closed when sign-in cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const signIns: SignInRepository = {
      ...createMemorySignInRepository(),
      isSignInOff: () => Promise.reject(new Error('DynamoDB is unavailable')),
    }
    const response = await get(
      buildApp(repositoryWith('viewer'), signIns),
      '/api/whoami',
      accessClaims(),
    )
    expect(response.status).toBe(500)
  })

  it('logs the refusal with the user ID only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await get(buildApp(repositoryWith('viewer'), signedOff()), '/api/whoami', accessClaims())
    expect(warn).toHaveBeenCalledWith(
      JSON.stringify({ level: 'warn', event: 'sign_in_off', userId: USER }),
    )
  })
})

describe('logging', () => {
  it('never logs claim values other than the user ID', async () => {
    const lines: string[] = []
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(
          args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '),
        )
      })
    }
    const failing: MembershipRepository = {
      getMembership: () => Promise.reject(new Error('Lookup failed for person@example.com')),
      listTreesForUser: () => Promise.resolve([]),
      listMembershipsForUser: () => Promise.resolve([]),
      addMembership: () => Promise.resolve(),
      listMembers: () => Promise.resolve([]),
      changeRole: () => Promise.resolve(undefined),
      removeMembership: () => Promise.resolve(false),
      recordFirstSignIn: () => Promise.resolve(),
      getMember: () => Promise.resolve(undefined),
      inviteMember: () => Promise.reject(new Error('not used')),
      countInvitation: () => Promise.resolve(),
      invitationsToday: () => Promise.resolve(0),
    }
    const claimsWithDetails = accessClaims({
      email: 'person@example.com',
      name: 'Example Person',
      username: 'example-username',
    })

    // A success, every kind of rejection, and a failure.
    await get(buildApp(repositoryWith('viewer')), '/api/whoami', claimsWithDetails)
    await get(buildApp(repositoryWith('viewer')), '/api/whoami', ID_TOKEN_CLAIMS)
    await get(buildApp(repositoryWith('viewer')), '/api/whoami', { email: 'person@example.com' })
    await get(
      buildApp(repositoryWith('viewer')),
      `/api/trees/${TREE}/needs-owner`,
      claimsWithDetails,
    )
    await get(buildApp(failing), `/api/trees/${TREE}/needs-viewer`, claimsWithDetails)

    expect(lines.length).toBeGreaterThan(0)
    const logged = lines.join('\n')
    for (const value of [
      'person@example.com',
      'Example Person',
      'example-username',
      'web-client',
    ]) {
      expect(logged).not.toContain(value)
    }
  })
})
