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
