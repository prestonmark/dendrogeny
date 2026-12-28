import { meSchema } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.ts'
import { createMemoryMembershipRepository } from '../members/memory.ts'
import { unusedDependencies, unusedRecords } from '../testing/records.ts'
import { TEST_GROUPS_HEADER, TEST_USER_HEADER, readTestSignIn } from './test-sign-in.ts'

const app = createApp({
  memberships: createMemoryMembershipRepository({
    trees: [{ treeId: 'tree-a', name: 'Tree A' }],
    memberships: [{ treeId: 'tree-a', userId: 'local-owner', role: 'owner' }],
  }),
  records: unusedRecords(),
  ...unusedDependencies(),
  getClaims: readTestSignIn,
})

describe('test sign-in', () => {
  it('signs the caller in as the user named in the header', async () => {
    const response = await app.request('/api/me', {
      headers: { [TEST_USER_HEADER]: 'local-owner' },
    })
    expect(response.status).toBe(200)
    expect(meSchema.parse(await response.json())).toEqual({
      userId: 'local-owner',
      trees: [{ treeId: 'tree-a', name: 'Tree A', role: 'owner' }],
    })
  })

  it('treats a request without the header as signed out', async () => {
    const response = await app.request('/api/me')
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'unauthenticated' })
  })

  it.each(['', '   ', 'x'.repeat(129), 'has spaces', 'semi;colon'])(
    'treats the header value %j as signed out',
    async (value) => {
      const response = await app.request('/api/me', { headers: { [TEST_USER_HEADER]: value } })
      expect(response.status).toBe(401)
    },
  )

  it('signs the caller in as the admin with the groups header (#122)', async () => {
    const response = await app.request('/api/me', {
      headers: { [TEST_USER_HEADER]: 'local-admin', [TEST_GROUPS_HEADER]: 'admins' },
    })
    expect(meSchema.parse(await response.json())).toEqual({
      userId: 'local-admin',
      trees: [],
      admin: true,
    })
  })

  it.each([
    ['other groups', 'others'],
    ['the name in other letters', 'Admins'],
    ['a value that is not a group name', 'admins; others'],
  ])('reads no admin from %s', async (_case, value) => {
    const response = await app.request('/api/me', {
      headers: { [TEST_USER_HEADER]: 'local-admin', [TEST_GROUPS_HEADER]: value },
    })
    expect(meSchema.parse(await response.json())).not.toHaveProperty('admin')
  })

  it('gives the groups header no effect without a user', async () => {
    const response = await app.request('/api/me', { headers: { [TEST_GROUPS_HEADER]: 'admins' } })
    expect(response.status).toBe(401)
  })

  it('ignores a bearer token, which only API Gateway can verify', async () => {
    const response = await app.request('/api/me', {
      headers: { authorization: 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.' },
    })
    expect(response.status).toBe(401)
  })
})
