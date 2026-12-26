import { describe, expect, it } from 'vitest'
import { personLinkSchema } from './person-link.ts'

// `PUT /api/trees/:treeId/home-person` and `PUT /api/trees/:treeId/my-person` take this, and
// answer with what was stored (ADR 0010).
describe('personLinkSchema', () => {
  const id = '11111111-1111-4111-8111-111111111111'

  it('accepts a person ID, to set the link', () => {
    expect(personLinkSchema.parse({ personId: id })).toEqual({ personId: id })
  })

  it('accepts null, to clear it', () => {
    expect(personLinkSchema.parse({ personId: null })).toEqual({ personId: null })
  })

  it.each([
    ['no person ID', {}],
    ['a person ID that is not a record ID', { personId: 'someone' }],
    ['a person ID that is not text', { personId: 7 }],
  ])('refuses %s, at personId', (_, body) => {
    const result = personLinkSchema.safeParse(body)
    expect(result.success).toBe(false)
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['personId']])
  })

  it('refuses unknown fields', () => {
    const result = personLinkSchema.safeParse({ personId: id, userId: 'someone-else' })
    expect(result.error?.issues.map((issue) => issue.code)).toEqual(['unrecognized_keys'])
  })
})
