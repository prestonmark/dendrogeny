import { describe, expect, it } from 'vitest'
import { readUid, uidValue } from './uid.ts'

// Permanent record IDs in GEDCOM files (#194, ADR 0014). The values are made up.

const UUID = '6f1c2a9e-0b7d-4e3a-9c5b-8d7e6f1a2b3c'

describe('reading a _UID or UID value', () => {
  it.each([
    [
      '32 upper-case hex digits, as the app and many programs write it',
      '6F1C2A9E0B7D4E3A9C5B8D7E6F1A2B3C',
    ],
    ['32 lower-case hex digits', '6f1c2a9e0b7d4e3a9c5b8d7e6f1a2b3c'],
    [
      '36 hex digits, ignoring the 4-digit checksum some programs add',
      '6F1C2A9E0B7D4E3A9C5B8D7E6F1A2B3CA1B2',
    ],
    ['a hyphenated UUID, as GEDCOM 7 recommends', '6F1C2A9E-0B7D-4E3A-9C5B-8D7E6F1A2B3C'],
    ['a hyphenated UUID in braces', '{6f1c2a9e-0b7d-4e3a-9c5b-8d7e6f1a2b3c}'],
    ['a value with spaces around it', '  6F1C2A9E0B7D4E3A9C5B8D7E6F1A2B3C '],
  ])('reads %s as the UUID, in lower case with hyphens', (_, value) => {
    expect(readUid(value)).toEqual({ kind: 'uuid', id: UUID })
  })

  it.each([
    ['the wrong variant bits', '0A9B8C7D6E5F40312A3B4C5D6E7F8091'],
    ['an unknown version', '1D2C3B4A59687F6E5D4C3B2A19080706'],
    ['the nil UUID', '00000000000000000000000000000000'],
    ['the max UUID', 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF'],
  ])('calls 128 bits with %s some other program’s ID, to keep as it is', (_, value) => {
    expect(readUid(value)).toEqual({ kind: 'other' })
  })

  it.each([
    ['too short', '1234'],
    ['not hex', 'not-a-uid'],
    ['empty', ''],
    ['33 hex digits', '6F1C2A9E0B7D4E3A9C5B8D7E6F1A2B3CA'],
    ['hyphens in the wrong places', '6F1C2A9E0B7D-4E3A-9C5B-8D7E6F1A2B3C'],
  ])('calls a value that is %s malformed', (_, value) => {
    expect(readUid(value)).toEqual({ kind: 'malformed' })
  })
})

describe('writing a record ID as a _UID value', () => {
  it('gives its 32 hex digits in upper case, without hyphens', () => {
    expect(uidValue(UUID)).toBe('6F1C2A9E0B7D4E3A9C5B8D7E6F1A2B3C')
  })

  it('reads back as the same ID', () => {
    expect(readUid(uidValue(UUID))).toEqual({ kind: 'uuid', id: UUID })
  })
})
