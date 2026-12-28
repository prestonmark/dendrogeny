import { describe, expect, it } from 'vitest'
import {
  accountDeletionPlanSchema,
  accountDeletionRequestSchema,
  planAccountDeletion,
} from './account.ts'
import { MAX_OWNED_TREES } from './trees.ts'

// Deleting your own account (ADR 0012, #121): which trees you leave, which go with you, and
// which stop it.

const ME = 'user-me'

describe('planAccountDeletion', () => {
  it('leaves trees where someone else is an owner, or where they are not one', () => {
    const plan = planAccountDeletion(ME, [
      {
        treeId: 'viewed',
        members: [
          { userId: ME, role: 'viewer' },
          { userId: 'a', role: 'owner' },
        ],
      },
      {
        treeId: 'edited',
        members: [
          { userId: ME, role: 'editor' },
          { userId: 'a', role: 'owner' },
        ],
      },
      {
        treeId: 'shared',
        members: [
          { userId: ME, role: 'owner' },
          { userId: 'b', role: 'owner' },
          { userId: 'c', role: 'viewer' },
        ],
      },
    ])
    expect(plan).toEqual({
      treesToLeave: ['viewed', 'edited', 'shared'],
      treesToDelete: [],
      lastOwnerOf: [],
    })
  })

  it('deletes trees where they are the only member', () => {
    const plan = planAccountDeletion(ME, [
      { treeId: 'alone', members: [{ userId: ME, role: 'owner' }] },
    ])
    expect(plan).toEqual({ treesToLeave: [], treesToDelete: ['alone'], lastOwnerOf: [] })
  })

  it('stops at trees where they are the last owner and others remain', () => {
    const plan = planAccountDeletion(ME, [
      {
        treeId: 'theirs',
        members: [
          { userId: ME, role: 'owner' },
          { userId: 'a', role: 'editor' },
        ],
      },
      { treeId: 'alone', members: [{ userId: ME, role: 'owner' }] },
      {
        treeId: 'viewed',
        members: [
          { userId: ME, role: 'viewer' },
          { userId: 'b', role: 'owner' },
        ],
      },
    ])
    expect(plan).toEqual({
      treesToLeave: ['viewed'],
      treesToDelete: ['alone'],
      lastOwnerOf: ['theirs'],
    })
  })

  it('plans nothing for someone in no tree', () => {
    expect(planAccountDeletion(ME, [])).toEqual({
      treesToLeave: [],
      treesToDelete: [],
      lastOwnerOf: [],
    })
  })
})

describe('accountDeletionRequestSchema', () => {
  it('takes each tree to delete with its name as typed, untrimmed', () => {
    const request = { trees: [{ treeId: 't1', name: ' Hazel family ' }] }
    expect(accountDeletionRequestSchema.parse(request)).toEqual(request)
    expect(accountDeletionRequestSchema.parse({ trees: [] })).toEqual({ trees: [] })
  })

  it.each([
    ['no trees', {}],
    ['anything else', { trees: [], userId: 'someone' }],
    ['anything else on a tree', { trees: [{ treeId: 't1', name: 'Tree', role: 'owner' }] }],
    ['a tree with no ID', { trees: [{ treeId: '', name: 'Tree' }] }],
    ['a name too long to be one', { trees: [{ treeId: 't1', name: 'x'.repeat(101) }] }],
    [
      'more trees than anyone can own',
      {
        trees: Array.from({ length: MAX_OWNED_TREES + 1 }, (_, n) => ({
          treeId: `t${String(n)}`,
          name: 'Tree',
        })),
      },
    ],
  ])('refuses %s', (_case, value) => {
    expect(accountDeletionRequestSchema.safeParse(value).success).toBe(false)
  })
})

describe('accountDeletionPlanSchema', () => {
  it('is what GET /api/me/deletion answers: tree IDs only', () => {
    const plan = { treesToLeave: ['a'], treesToDelete: ['b'], lastOwnerOf: [] }
    expect(accountDeletionPlanSchema.parse(plan)).toEqual(plan)
  })
})
