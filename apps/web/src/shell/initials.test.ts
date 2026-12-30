import { describe, expect, it } from 'vitest'
import { initialsOf } from './initials.ts'

// What the header's profile button shows (#172): the display name's initials (#171), or the
// email's first letter until a name is set.

describe('initialsOf', () => {
  it("takes the first letters of a name's first and last words, in capitals", () => {
    expect(initialsOf({ name: 'Rowan Quince' })).toBe('RQ')
    expect(initialsOf({ name: 'Zoë van der Berg' })).toBe('ZB')
    expect(initialsOf({ name: 'élodie martin' })).toBe('ÉM')
  })

  it('takes one letter from a name of one word', () => {
    expect(initialsOf({ name: 'Rowan' })).toBe('R')
  })

  it('skips punctuation and words with no letters or digits', () => {
    expect(initialsOf({ name: '(Rowan) “Ro” Quince' })).toBe('RQ')
    expect(initialsOf({ name: 'Rowan Quince Jr.' })).toBe('RJ')
    expect(initialsOf({ name: '🌳 Rowan — Quince' })).toBe('RQ')
  })

  it('keeps letters from any script', () => {
    expect(initialsOf({ name: '山田 太郎' })).toBe('山太')
  })

  it("uses the email's first letter, in capitals, when there's no name", () => {
    expect(initialsOf({ email: 'hazel@example.com' })).toBe('H')
    expect(initialsOf({ name: undefined, email: 'hazel@example.com' })).toBe('H')
  })

  it('uses the email when the name has nothing to take', () => {
    expect(initialsOf({ name: '— —', email: 'hazel@example.com' })).toBe('H')
  })

  it('skips anything in the email before its first letter or digit', () => {
    expect(initialsOf({ email: '_hazel@example.com' })).toBe('H')
  })

  it('has nothing when there is neither, so the button shows a person instead', () => {
    expect(initialsOf({})).toBeUndefined()
    expect(initialsOf({ email: '@example.com' })).toBeUndefined()
  })
})
