import { describe, expect, it } from 'vitest'
import {
  MAX_OWNED_TREES,
  MAX_TREE_NAME_LENGTH,
  createTreeRequestSchema,
  deleteTreeRequestSchema,
} from './trees.ts'

// Creating and deleting trees (#109).

describe('createTreeRequestSchema', () => {
  it('takes a name, trimmed', () => {
    expect(createTreeRequestSchema.parse({ name: '  Scenario: two marriages ' })).toEqual({
      name: 'Scenario: two marriages',
    })
  })

  it('refuses an empty or blank name', () => {
    expect(createTreeRequestSchema.safeParse({ name: '' }).success).toBe(false)
    expect(createTreeRequestSchema.safeParse({ name: '   ' }).success).toBe(false)
    expect(createTreeRequestSchema.safeParse({}).success).toBe(false)
  })

  it('allows names up to 100 characters, once trimmed', () => {
    expect(MAX_TREE_NAME_LENGTH).toBe(100)
    const longest = 'x'.repeat(MAX_TREE_NAME_LENGTH)
    expect(createTreeRequestSchema.safeParse({ name: ` ${longest} ` }).success).toBe(true)
    expect(createTreeRequestSchema.safeParse({ name: `${longest}x` }).success).toBe(false)
  })

  it('refuses anything else in the request', () => {
    expect(createTreeRequestSchema.safeParse({ name: 'Tree', ownerId: 'someone' }).success).toBe(
      false,
    )
  })
})

describe('deleteTreeRequestSchema', () => {
  it("takes the tree's name as typed, untrimmed, to confirm", () => {
    expect(deleteTreeRequestSchema.parse({ confirm: ' Ash Family ' })).toEqual({
      confirm: ' Ash Family ',
    })
    expect(deleteTreeRequestSchema.safeParse({}).success).toBe(false)
    expect(deleteTreeRequestSchema.safeParse({ confirm: 'Ash', extra: true }).success).toBe(false)
  })
})

describe('MAX_OWNED_TREES', () => {
  it('is 20', () => {
    expect(MAX_OWNED_TREES).toBe(20)
  })
})
