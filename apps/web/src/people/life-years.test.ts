import type { LifeEvent } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { lifeYears } from './life-years.ts'

const event = (type: LifeEvent['type'], date?: string): LifeEvent =>
  date === undefined ? { type } : { type, date }

describe('lifeYears', () => {
  it('joins the birth and death dates', () => {
    expect(lifeYears({ birth: event('birth', 'about 1850'), death: event('death', '1921') })).toBe(
      'about 1850 – 1921',
    )
  })

  it('marks a death known to have happened without a date', () => {
    expect(lifeYears({ birth: event('birth', '1848'), death: event('death') })).toBe('1848 – ?')
  })

  it.each([
    ['birth', 'born 1848'],
    ['christening', 'christened 1848'],
    ['baptism', 'baptised 1848'],
  ] as const)('names a lone %s', (type, expected) => {
    expect(lifeYears({ birth: event(type, '1848') })).toBe(expected)
  })

  it.each([
    ['death', 'died 1921'],
    ['burial', 'buried 1921'],
    ['cremation', 'cremated 1921'],
  ] as const)('names a lone %s', (type, expected) => {
    expect(lifeYears({ death: event(type, '1921') })).toBe(expected)
  })

  it('names a lone death when the birth has no date', () => {
    expect(lifeYears({ birth: event('birth'), death: event('death', '1921') })).toBe('died 1921')
  })

  it('has nothing to say without dates', () => {
    expect(lifeYears({})).toBeUndefined()
    expect(lifeYears({ birth: event('birth'), death: event('death') })).toBeUndefined()
  })
})
