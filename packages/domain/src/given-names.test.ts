import { describe, expect, it } from 'vitest'
import { shareNickname, usualSpelling } from './given-names.ts'

describe('usualSpelling', () => {
  it('gives one spelling for every spelling of a name', () => {
    expect(usualSpelling('kathryn')).toBe(usualSpelling('catharine'))
    expect(usualSpelling('catherine')).toBe('catherine')
    expect(usualSpelling('larkspur')).toBe('larkspur')
  })

  it('keeps apart names that sisters often had', () => {
    expect(usualSpelling('anna')).not.toBe(usualSpelling('hannah'))
    expect(usualSpelling('mary')).not.toBe(usualSpelling('maria'))
  })
})

describe('shareNickname', () => {
  it.each([
    ['bill', 'william'],
    ['william', 'bill'],
    ['bill', 'will'],
    ['nell', 'eleanor'],
    // Names are compared in their usual spelling, so the table must use it too.
    ['nell', usualSpelling('hellen')],
    ['kitty', usualSpelling('kathryn')],
    ['steve', usualSpelling('steven')],
  ])('%s and %s can be one person', (first, second) => {
    expect(shareNickname(first, second)).toBe(true)
  })

  it.each([
    ['albert', 'robert'],
    ['bill', 'robert'],
    ['ada', 'rose'],
  ])('%s and %s can’t', (first, second) => {
    expect(shareNickname(first, second)).toBe(false)
  })
})
