import { describe, expect, it } from 'vitest'
import { ADMIN_GROUP, isAdmin, readGroups } from './groups.ts'

// The caller's Cognito groups, from the verified access token's `cognito:groups` claim
// (ADR 0012, #122). API Gateway's JWT authorizer hands a list claim on as one string, such as
// "[admins]"; a token's own claims, and the local test sign-in, hold a list.

describe('readGroups', () => {
  it.each([
    ['a list', ['admins'], ['admins']],
    ['a list of several', ['admins', 'others'], ['admins', 'others']],
    ['an empty list', [], []],
    ["API Gateway's string for one group", '[admins]', ['admins']],
    ["API Gateway's string for several", '[admins others]', ['admins', 'others']],
    ["API Gateway's string for none", '[]', []],
    ['a plain string', 'admins', ['admins']],
    ['an empty string', '', []],
  ])('reads %s', (_case, groups, expected) => {
    expect(readGroups({ sub: 'user-1', 'cognito:groups': groups })).toEqual(expected)
  })

  it.each([
    ['no groups claim', { sub: 'user-1' }],
    ['a number', { sub: 'user-1', 'cognito:groups': 1 }],
    ['an object', { sub: 'user-1', 'cognito:groups': { admins: true } }],
    ['a list holding other things', { sub: 'user-1', 'cognito:groups': ['admins', 2] }],
    ['claims that are not an object', 'admins'],
    ['no claims', undefined],
  ])('reads no groups from %s', (_case, claims) => {
    expect(readGroups(claims)).toEqual([])
  })
})

describe('isAdmin', () => {
  it('is true only for the admins group, by its exact name', () => {
    expect(ADMIN_GROUP).toBe('admins')
    expect(isAdmin({ 'cognito:groups': ['admins'] })).toBe(true)
    expect(isAdmin({ 'cognito:groups': '[admins]' })).toBe(true)
    expect(isAdmin({ 'cognito:groups': ['Admins'] })).toBe(false)
    expect(isAdmin({ 'cognito:groups': ['admin'] })).toBe(false)
    expect(isAdmin({ 'cognito:groups': '[superadmins]' })).toBe(false)
    expect(isAdmin({})).toBe(false)
  })
})
