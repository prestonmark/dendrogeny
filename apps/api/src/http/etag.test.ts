import { describe, expect, it } from 'vitest'
import { matchesIfNoneMatch, treeEtag } from './etag.ts'

describe('treeEtag', () => {
  it('is a weak ETag holding the tree version (ADR 0009)', () => {
    expect(treeEtag(0)).toBe('W/"0"')
    expect(treeEtag(42)).toBe('W/"42"')
  })
})

describe('matchesIfNoneMatch', () => {
  const etag = treeEtag(42)

  it.each([
    ['W/"42"', true],
    ['"42"', true],
    ['W/"41", W/"42"', true],
    ['W/"41",W/"42"', true],
    ['*', true],
    ['W/"41"', false],
    ['W/"420"', false],
    ['W/"4"', false],
    ['42', false],
    ['', false],
  ])('If-None-Match %j matches: %s', (header, matches) => {
    expect(matchesIfNoneMatch(header, etag)).toBe(matches)
  })

  it('matches nothing without the header', () => {
    expect(matchesIfNoneMatch(undefined, etag)).toBe(false)
  })
})
