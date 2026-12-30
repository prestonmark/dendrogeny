import { z } from 'zod'
import { describe, expect, it } from 'vitest'
import { entryIdAt, newEntryId } from './ids.ts'

// History entry IDs are UUIDv7 (RFC 9562): the time first, so the entries' sort keys sort by
// time, and an entry can still be read by its ID alone (ADR 0014).

const AT = new Date('2026-12-30T10:00:00.000Z')
const ZEROS = new Uint8Array(10)
const ONES = new Uint8Array(10).fill(0xff)

describe('entryIdAt', () => {
  it('is a UUID of version 7 and the RFC 9562 variant, in lower case', () => {
    const id = entryIdAt(AT, ONES)
    expect(z.uuid().safeParse(id).success).toBe(true)
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('starts with the time in milliseconds, as 48 bits', () => {
    const hex = entryIdAt(AT, ZEROS).replaceAll('-', '')
    expect(Number.parseInt(hex.slice(0, 12), 16)).toBe(AT.getTime())
  })

  it('fills the rest with the random bytes given', () => {
    expect(entryIdAt(AT, ZEROS).slice(14)).toBe('7000-8000-000000000000')
    expect(entryIdAt(AT, ONES).slice(14)).toBe('7fff-bfff-ffffffffffff')
  })

  it('sorts as text in time order, whatever the random part', () => {
    const earlier = entryIdAt(new Date(AT.getTime() - 1), ONES)
    const later = entryIdAt(AT, ZEROS)
    expect(earlier < later).toBe(true)
    const nextYear = entryIdAt(new Date('2027-12-30T10:00:00.000Z'), ZEROS)
    expect(later < nextYear).toBe(true)
  })

  it('refuses fewer than 10 random bytes', () => {
    expect(() => entryIdAt(AT, new Uint8Array(9))).toThrow(RangeError)
  })
})

describe('newEntryId', () => {
  it('gives a different ID each time, even in the same millisecond', () => {
    const ids = new Set(Array.from({ length: 100 }, () => newEntryId(AT)))
    expect(ids.size).toBe(100)
    for (const id of ids) expect(id.startsWith(entryIdAt(AT, ZEROS).slice(0, 13))).toBe(true)
  })
})
