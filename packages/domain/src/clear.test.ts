import { describe, expect, it } from 'vitest'
import { clearTreeRequestSchema, clearTreeResponseSchema } from './clear.ts'

describe('clearTreeRequestSchema', () => {
  it("accepts the tree's name as confirmation, exactly as given", () => {
    expect(clearTreeRequestSchema.parse({ confirm: ' Test tree ' })).toEqual({
      confirm: ' Test tree ',
    })
  })

  it.each([
    ['no confirmation', {}],
    ['a confirmation that is not text', { confirm: true }],
    ['text over the longest tree name', { confirm: 'x'.repeat(501) }],
  ])('refuses %s, at confirm', (_, body) => {
    const result = clearTreeRequestSchema.safeParse(body)
    expect(result.success).toBe(false)
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['confirm']])
  })

  it('refuses unknown fields', () => {
    const result = clearTreeRequestSchema.safeParse({ confirm: 'Test tree', everything: true })
    expect(result.error?.issues.map((issue) => issue.code)).toEqual(['unrecognized_keys'])
  })
})

describe('clearTreeResponseSchema', () => {
  it('gives the new tree version and how many of each kind were deleted', () => {
    const response = {
      treeVersion: 8,
      deleted: { people: 40, families: 15, sources: 3, rawRecords: 2, imports: 1 },
    }
    expect(clearTreeResponseSchema.parse(response)).toEqual(response)
  })

  it('refuses negative counts', () => {
    const response = {
      treeVersion: 8,
      deleted: { people: -1, families: 0, sources: 0, rawRecords: 0, imports: 0 },
    }
    expect(clearTreeResponseSchema.safeParse(response).success).toBe(false)
  })
})
