import { meSchema } from '@dendrogeny/domain'
import type { Context } from 'hono'
import { describe, expect, it } from 'vitest'
import { createApp } from './app.ts'
import { createMemoryMembershipRepository, type MemoryMembershipData } from './members/memory.ts'
import { unusedDependencies, unusedRecords } from './testing/records.ts'

const USER = 'user-1'
const CLAIMS = { sub: USER, token_use: 'access', client_id: 'web-client' }

const getClaims = (c: Context) => (c.env as { claims?: unknown } | undefined)?.claims

function appWith(data?: MemoryMembershipData) {
  return createApp({
    memberships: createMemoryMembershipRepository(data),
    records: unusedRecords(),
    ...unusedDependencies(),
    getClaims,
  })
}

describe('API app', () => {
  const app = appWith()

  it('reports health without signing in', async () => {
    const response = await app.request('/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok' })
  })

  it('returns a JSON 404 for unknown routes when signed in', async () => {
    const response = await app.request('/api/nothing-here', {}, { claims: CLAIMS })
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found' })
  })

  it('returns 401 for unknown routes when not signed in', async () => {
    const response = await app.request('/api/nothing-here')
    expect(response.status).toBe(401)
  })

  it('only serves routes under /api', async () => {
    const response = await app.request('/health')
    expect(response.status).toBe(404)
  })
})

describe('GET /api/me', () => {
  it('returns 401 when not signed in', async () => {
    const response = await appWith().request('/api/me')
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'unauthenticated' })
  })

  it('returns no trees for a user who belongs to none', async () => {
    const response = await appWith().request('/api/me', {}, { claims: CLAIMS })
    expect(response.status).toBe(200)
    const body: unknown = await response.json()
    expect(meSchema.parse(body)).toEqual({ userId: USER, trees: [] })
  })

  it('returns the one tree a user belongs to, with their role', async () => {
    const app = appWith({
      trees: [{ treeId: 'tree-a', name: 'Tree A' }],
      memberships: [{ treeId: 'tree-a', userId: USER, role: 'editor' }],
    })
    const response = await app.request('/api/me', {}, { claims: CLAIMS })
    const body: unknown = await response.json()
    expect(meSchema.parse(body)).toEqual({
      userId: USER,
      trees: [{ treeId: 'tree-a', name: 'Tree A', role: 'editor' }],
    })
  })

  it("returns several trees sorted by name, and only the caller's", async () => {
    const app = appWith({
      trees: [
        { treeId: 'tree-c', name: 'Cedar' },
        { treeId: 'tree-a', name: 'ash' },
        { treeId: 'tree-b', name: 'Birch' },
        { treeId: 'tree-x', name: 'Someone else’s tree' },
      ],
      memberships: [
        { treeId: 'tree-c', userId: USER, role: 'viewer' },
        { treeId: 'tree-a', userId: USER, role: 'owner' },
        { treeId: 'tree-b', userId: USER, role: 'editor' },
        { treeId: 'tree-x', userId: 'user-2', role: 'owner' },
      ],
    })
    const response = await app.request('/api/me', {}, { claims: CLAIMS })
    const body: unknown = await response.json()
    expect(meSchema.parse(body)).toEqual({
      userId: USER,
      trees: [
        { treeId: 'tree-a', name: 'ash', role: 'owner' },
        { treeId: 'tree-b', name: 'Birch', role: 'editor' },
        { treeId: 'tree-c', name: 'Cedar', role: 'viewer' },
      ],
    })
  })
})
