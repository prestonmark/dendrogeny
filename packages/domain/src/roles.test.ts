import { describe, expect, it } from 'vitest'
import { ROLES, hasAtLeastRole, roleSchema } from './roles.ts'

describe('roles', () => {
  it('orders roles from least to most access', () => {
    expect(ROLES).toEqual(['viewer', 'editor', 'owner'])
  })

  it.each([
    ['viewer', 'viewer', true],
    ['viewer', 'editor', false],
    ['viewer', 'owner', false],
    ['editor', 'viewer', true],
    ['editor', 'editor', true],
    ['editor', 'owner', false],
    ['owner', 'viewer', true],
    ['owner', 'editor', true],
    ['owner', 'owner', true],
  ] as const)('a %s meets a %s requirement: %s', (actual, required, expected) => {
    expect(hasAtLeastRole(actual, required)).toBe(expected)
  })

  it('accepts known roles and rejects anything else', () => {
    expect(roleSchema.parse('editor')).toBe('editor')
    expect(roleSchema.safeParse('admin').success).toBe(false)
    expect(roleSchema.safeParse('').success).toBe(false)
    expect(roleSchema.safeParse(undefined).success).toBe(false)
  })
})
