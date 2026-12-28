import { describe, expect, it } from 'vitest'
import { CALLERS, accessCases } from './callers.ts'

describe('accessCases', () => {
  // The system admin is in no tree, and never counts as a member of one (ADR 0012, #122).

  it('lists every kind of caller once', () => {
    expect(CALLERS).toEqual([
      'owner',
      'editor',
      'viewer',
      'nonMember',
      'otherTreeMember',
      'admin',
      'signedOut',
    ])
  })

  it('lets every member through a viewer route', () => {
    expect(accessCases('viewer')).toEqual([
      ['owner', 200],
      ['editor', 200],
      ['viewer', 200],
      ['nonMember', 403],
      ['otherTreeMember', 403],
      ['admin', 403],
      ['signedOut', 401],
    ])
  })

  it('stops viewers at an editor route', () => {
    expect(accessCases('editor')).toEqual([
      ['owner', 200],
      ['editor', 200],
      ['viewer', 403],
      ['nonMember', 403],
      ['otherTreeMember', 403],
      ['admin', 403],
      ['signedOut', 401],
    ])
  })

  it('lets only the owner through an owner route, with the status the route gives', () => {
    expect(accessCases('owner', 201)).toEqual([
      ['owner', 201],
      ['editor', 403],
      ['viewer', 403],
      ['nonMember', 403],
      ['otherTreeMember', 403],
      ['admin', 403],
      ['signedOut', 401],
    ])
  })
})
