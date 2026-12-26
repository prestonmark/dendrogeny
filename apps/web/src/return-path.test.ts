import { describe, expect, it } from 'vitest'
import { safeReturnPath } from './return-path.ts'

// Where to go after signing in. The value comes from sessionStorage, which only this site's
// scripts can write, but it is still checked so it can never send anyone to another site.

describe('safeReturnPath', () => {
  it.each([
    ['/'],
    ['/trees/tree-a'],
    ['/trees/tree-a?person=33333333-3333-4333-8333-333333333331&up=4'],
    ['/trees/tree-a/people/33333333-3333-4333-8333-333333333331'],
    ['/trees/tree-a/relationship?a=1&b=2#top'],
  ])('keeps a path on this site: %s', (path) => {
    expect(safeReturnPath(path)).toBe(path)
  })

  it.each([
    ['nothing', null],
    ['an empty string', ''],
    ['another site', 'https://elsewhere.example/'],
    ['a protocol-relative address', '//elsewhere.example/'],
    ['a backslash that some browsers read as a slash', '/\\elsewhere.example/'],
    ['a relative path', 'trees/tree-a'],
    ['a script address', 'javascript:alert(1)'],
    ['the sign-in callback, which would loop', '/auth/callback?code=abc'],
    ['an address too long to be ours', `/${'a'.repeat(2048)}`],
  ])('ignores %s', (_, value) => {
    expect(safeReturnPath(value)).toBeUndefined()
  })
})
