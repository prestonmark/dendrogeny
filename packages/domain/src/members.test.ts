import { describe, expect, it } from 'vitest'
import {
  invitationRequestSchema,
  leavesNoOwner,
  MAX_INVITATIONS_PER_DAY,
  MAX_MEMBERS_PER_TREE,
  memberListSchema,
  memberSchema,
  roleChangeRequestSchema,
  type Member,
} from './members.ts'

// A tree's members as owners see them, and the rule that a tree keeps an owner (ADR 0012, #117).

const OWNER = '11111111-1111-4111-8111-111111111111'
const SECOND_OWNER = '22222222-2222-4222-8222-222222222222'
const EDITOR = '33333333-3333-4333-8333-333333333333'

describe('memberSchema', () => {
  it('reads an invited member and a joined one', () => {
    const invited: Member = {
      userId: EDITOR,
      email: 'editor@example.com',
      role: 'editor',
      status: 'invited',
      invitedAt: '2026-12-27T10:00:00.000Z',
    }
    const joined: Member = {
      ...invited,
      status: 'joined',
      joinedAt: '2026-12-27T11:00:00.000Z',
    }
    expect(memberSchema.parse(invited)).toEqual(invited)
    expect(memberSchema.parse(joined)).toEqual(joined)
  })

  it('allows a member with no email recorded, from before emails were kept', () => {
    expect(memberSchema.parse({ userId: OWNER, role: 'owner', status: 'joined' })).toEqual({
      userId: OWNER,
      role: 'owner',
      status: 'joined',
    })
  })

  it.each([
    ['an unknown status', { userId: OWNER, role: 'owner', status: 'pending' }],
    ['an unknown role', { userId: OWNER, role: 'admin', status: 'joined' }],
    ['no user ID', { userId: '', role: 'owner', status: 'joined' }],
    [
      'a date that is not one',
      { userId: OWNER, role: 'owner', status: 'joined', joinedAt: 'soon' },
    ],
  ])('refuses %s', (_case, value) => {
    expect(memberSchema.safeParse(value).success).toBe(false)
  })

  it('lists members under `members`', () => {
    const list = { members: [{ userId: OWNER, role: 'owner', status: 'joined' }] }
    expect(memberListSchema.parse(list)).toEqual(list)
  })
})

describe('roleChangeRequestSchema', () => {
  it.each(['owner', 'editor', 'viewer'] as const)('takes %s', (role) => {
    expect(roleChangeRequestSchema.parse({ role })).toEqual({ role })
  })

  it.each([
    ['an unknown role', { role: 'admin' }],
    ['no role', {}],
    ['anything else', { role: 'viewer', userId: OWNER }],
  ])('refuses %s', (_case, value) => {
    expect(roleChangeRequestSchema.safeParse(value).success).toBe(false)
  })
})

describe('leavesNoOwner', () => {
  const one = [
    { userId: OWNER, role: 'owner' as const },
    { userId: EDITOR, role: 'editor' as const },
  ]
  const two = [...one, { userId: SECOND_OWNER, role: 'owner' as const }]

  it('is true for removing or demoting the only owner', () => {
    expect(leavesNoOwner(one, { userId: OWNER, role: null })).toBe(true)
    expect(leavesNoOwner(one, { userId: OWNER, role: 'editor' })).toBe(true)
    expect(leavesNoOwner(one, { userId: OWNER, role: 'viewer' })).toBe(true)
  })

  it('is false while another owner stays', () => {
    expect(leavesNoOwner(two, { userId: OWNER, role: null })).toBe(false)
    expect(leavesNoOwner(two, { userId: OWNER, role: 'viewer' })).toBe(false)
  })

  it('is false for changes to anyone who is not an owner', () => {
    expect(leavesNoOwner(one, { userId: EDITOR, role: null })).toBe(false)
    expect(leavesNoOwner(one, { userId: EDITOR, role: 'owner' })).toBe(false)
    expect(leavesNoOwner(one, { userId: EDITOR, role: 'viewer' })).toBe(false)
  })

  it('is false for keeping an owner an owner, or for someone not in the list', () => {
    expect(leavesNoOwner(one, { userId: OWNER, role: 'owner' })).toBe(false)
    expect(leavesNoOwner(one, { userId: SECOND_OWNER, role: null })).toBe(false)
  })
})

describe('invitationRequestSchema (#118)', () => {
  it('trims and lowercases the email, as Cognito holds it', () => {
    expect(
      invitationRequestSchema.parse({ email: '  New.Person@Example.COM ', role: 'editor' }),
    ).toEqual({
      email: 'new.person@example.com',
      role: 'editor',
    })
  })

  it.each([
    ['an address that is not one', { email: 'not-an-email', role: 'viewer' }],
    ['an address with a quote in it', { email: 'a"b@example.com', role: 'viewer' }],
    ['an address too long for email', { email: `${'a'.repeat(250)}@example.com`, role: 'viewer' }],
    ['an unknown role', { email: 'person@example.com', role: 'admin' }],
    ['no role', { email: 'person@example.com' }],
    ['anything else', { email: 'person@example.com', role: 'viewer', treeId: 'x' }],
  ])('refuses %s', (_case, value) => {
    expect(invitationRequestSchema.safeParse(value).success).toBe(false)
  })

  it('has the limits ADR 0012 sets', () => {
    expect(MAX_MEMBERS_PER_TREE).toBe(100)
    expect(MAX_INVITATIONS_PER_DAY).toBe(20)
  })
})
