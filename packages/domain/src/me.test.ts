import { describe, expect, it } from 'vitest'
import { meSchema } from './me.ts'

describe('meSchema', () => {
  it('accepts a user with trees', () => {
    const me = {
      userId: 'user-1',
      trees: [{ treeId: 'tree-1', name: 'Example Family', role: 'editor' }],
    }
    expect(meSchema.parse(me)).toEqual(me)
  })

  it('accepts a user with no trees', () => {
    expect(meSchema.parse({ userId: 'user-1', trees: [] })).toEqual({ userId: 'user-1', trees: [] })
  })

  it('rejects an unknown role', () => {
    const me = { userId: 'user-1', trees: [{ treeId: 'tree-1', name: 'Example', role: 'admin' }] }
    expect(meSchema.safeParse(me).success).toBe(false)
  })

  it('rejects an empty user ID', () => {
    expect(meSchema.safeParse({ userId: '', trees: [] }).success).toBe(false)
  })
})

describe("each tree's home person and the caller's own person (ADR 0010)", () => {
  const home = '11111111-1111-4111-8111-111111111111'
  const mine = '22222222-2222-4222-8222-222222222222'

  it('accepts both when set', () => {
    const tree = {
      treeId: 'tree-1',
      name: 'Example',
      role: 'viewer',
      homePersonId: home,
      personId: mine,
    }
    expect(meSchema.parse({ userId: 'user-1', trees: [tree] }).trees[0]).toEqual(tree)
  })

  it('leaves them out when unset', () => {
    const tree = { treeId: 'tree-1', name: 'Example', role: 'viewer' }
    expect(meSchema.parse({ userId: 'user-1', trees: [tree] }).trees[0]).toEqual(tree)
  })

  it.each(['homePersonId', 'personId'])('rejects a %s that is not a record ID', (field) => {
    const tree = { treeId: 'tree-1', name: 'Example', role: 'viewer', [field]: 'someone' }
    expect(meSchema.safeParse({ userId: 'user-1', trees: [tree] }).success).toBe(false)
  })
})

describe('the system admin (ADR 0012, #122)', () => {
  it('says so for the admin', () => {
    expect(meSchema.parse({ userId: 'user-1', trees: [], admin: true })).toEqual({
      userId: 'user-1',
      trees: [],
      admin: true,
    })
  })

  it('leaves it out for everyone else', () => {
    expect(meSchema.parse({ userId: 'user-1', trees: [] })).not.toHaveProperty('admin')
  })

  it.each([false, 'true', 1])('rejects admin: %j', (admin) => {
    expect(meSchema.safeParse({ userId: 'user-1', trees: [], admin }).success).toBe(false)
  })
})
