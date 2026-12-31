import { describe, expect, it } from 'vitest'
import { MATCH_WEIGHTS } from './duplicates.ts'
import {
  distinctPeopleSchema,
  duplicatesResponseSchema,
  MAX_DUPLICATES,
} from './possible-duplicates.ts'

const A = '55555555-5555-4555-8555-000000000001'
const B = '55555555-5555-4555-8555-000000000002'

describe('duplicatesResponseSchema', () => {
  const pair = { a: A, b: B, score: 87, band: 'sure', reasons: ['same_name', 'same_birth_date'] }

  it('takes pairs with every reason the matcher gives', () => {
    const pairs = [{ ...pair, reasons: Object.keys(MATCH_WEIGHTS) }]
    expect(duplicatesResponseSchema.parse({ treeVersion: 3, pairs, total: 1 })).toEqual({
      treeVersion: 3,
      pairs,
      total: 1,
    })
  })

  it('refuses an unknown reason or band, and more pairs than one answer gives', () => {
    const refused = (pairs: unknown[]) =>
      !duplicatesResponseSchema.safeParse({ treeVersion: 3, pairs, total: 1 }).success
    expect(refused([{ ...pair, reasons: ['same_shoes'] }])).toBe(true)
    expect(refused([{ ...pair, band: 'maybe' }])).toBe(true)
    expect(refused(Array.from({ length: MAX_DUPLICATES + 1 }, () => pair))).toBe(true)
  })
})

describe('distinctPeopleSchema', () => {
  it('takes two different people, and nothing else', () => {
    expect(distinctPeopleSchema.parse({ people: [B, A] })).toEqual({ people: [B, A] })
    for (const body of [
      { people: [A, A] },
      { people: [A] },
      { people: [A, B, A] },
      { people: ['a', B] },
      { people: [A, B], note: 'x' },
      {},
    ]) {
      expect(distinctPeopleSchema.safeParse(body).success).toBe(false)
    }
  })
})
