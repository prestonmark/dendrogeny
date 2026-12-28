import { describe, expect, it } from 'vitest'
import {
  ADMIN_PAGE_SIZE,
  ACCOUNT_STATUSES,
  accountStatus,
  adminTreeDetailSchema,
  adminTreeListSchema,
  adminSignInRequestSchema,
  adminTreeRequestSchema,
  adminUserListSchema,
  adminUserSchema,
} from './admin.ts'

// What the site's admin sees and sends (ADR 0012, #123): accounts and trees, never family data.

const USER = {
  userId: 'user-1',
  email: 'hazel@example.com',
  status: 'joined',
  createdAt: '2026-12-27T10:00:00.000Z',
  memberships: [{ treeId: 'tree-a', treeName: 'Hazel family', role: 'owner' }],
}

const TREE = {
  treeId: 'tree-a',
  name: 'Hazel family',
  createdAt: '2026-12-27T10:00:00.000Z',
  memberCount: 2,
  owners: [{ userId: 'user-1', email: 'hazel@example.com' }],
}

describe('accountStatus', () => {
  it('is sign-in off when the account is disabled, whatever its memberships', () => {
    expect(accountStatus({ enabled: false, joinedAny: true })).toBe('sign_in_off')
  })

  it('is joined once any membership has been joined', () => {
    expect(accountStatus({ enabled: true, joinedAny: true })).toBe('joined')
  })

  it('is invited otherwise', () => {
    expect(accountStatus({ enabled: true, joinedAny: false })).toBe('invited')
  })

  it('has these statuses', () => {
    expect(ACCOUNT_STATUSES).toEqual(['invited', 'joined', 'sign_in_off'])
  })
})

describe('adminUserSchema', () => {
  it('takes an account with its memberships', () => {
    expect(adminUserSchema.parse(USER)).toEqual(USER)
  })

  it('leaves out an email or creation date it does not have', () => {
    const bare = { userId: 'user-1', status: 'invited', memberships: [] }
    expect(adminUserSchema.parse(bare)).toEqual(bare)
  })

  it('refuses an unknown status', () => {
    expect(adminUserSchema.safeParse({ ...USER, status: 'admin' }).success).toBe(false)
  })
})

describe('the lists', () => {
  it('give a page, with a cursor for the next one when there is more', () => {
    expect(adminUserListSchema.parse({ users: [USER], nextCursor: 'abc' })).toEqual({
      users: [USER],
      nextCursor: 'abc',
    })
    expect(adminTreeListSchema.parse({ trees: [TREE] })).toEqual({ trees: [TREE] })
  })

  it('page by a size Cognito allows in one call', () => {
    expect(ADMIN_PAGE_SIZE).toBeGreaterThan(0)
    expect(ADMIN_PAGE_SIZE).toBeLessThanOrEqual(60)
  })
})

describe('adminTreeDetailSchema', () => {
  it('is the tree with its members as owners see them', () => {
    const detail = {
      ...TREE,
      members: [
        { userId: 'user-1', email: 'hazel@example.com', role: 'owner', status: 'joined' },
        { userId: 'user-2', role: 'viewer', status: 'invited' },
      ],
    }
    expect(adminTreeDetailSchema.parse(detail)).toEqual(detail)
  })
})

describe('adminTreeRequestSchema', () => {
  it('takes a name and an owner email, trimmed, the email lowercased', () => {
    expect(
      adminTreeRequestSchema.parse({ name: '  Hazel family ', ownerEmail: ' Hazel@Example.COM ' }),
    ).toEqual({ name: 'Hazel family', ownerEmail: 'hazel@example.com' })
  })

  it.each([
    ['no name', { ownerEmail: 'hazel@example.com' }],
    ['an empty name', { name: '  ', ownerEmail: 'hazel@example.com' }],
    ['a name too long', { name: 'x'.repeat(101), ownerEmail: 'hazel@example.com' }],
    ['no owner', { name: 'Hazel family' }],
    ['an owner email that is not one', { name: 'Hazel family', ownerEmail: 'hazel' }],
    ['anything else', { name: 'Hazel family', ownerEmail: 'hazel@example.com', role: 'owner' }],
  ])('refuses %s', (_case, value) => {
    expect(adminTreeRequestSchema.safeParse(value).success).toBe(false)
  })
})

describe('adminSignInRequestSchema (#124)', () => {
  it.each([true, false])('takes whether sign-in is on: %s', (enabled) => {
    expect(adminSignInRequestSchema.parse({ enabled })).toEqual({ enabled })
  })

  it.each([
    ['nothing', {}],
    ['a string', { enabled: 'false' }],
    ['a number', { enabled: 0 }],
    ['anything else', { enabled: false, userId: 'user-1' }],
  ])('refuses %s', (_case, value) => {
    expect(adminSignInRequestSchema.safeParse(value).success).toBe(false)
  })
})
