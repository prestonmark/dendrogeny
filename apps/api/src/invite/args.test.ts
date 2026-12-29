import { describe, expect, it } from 'vitest'
import { parseInviteArgs, UsageError } from './args.ts'

const VALID = ['--env', 'dev', '--email', 'person@example.com', '--role', 'owner']

describe('parseInviteArgs', () => {
  it('parses valid arguments', () => {
    expect(parseInviteArgs([...VALID, '--tree', 'tree-1', '--name', 'Test Tree'])).toEqual({
      env: 'dev',
      email: 'person@example.com',
      role: 'owner',
      treeId: 'tree-1',
      treeName: 'Test Tree',
    })
  })

  it('leaves out the tree and name when not given', () => {
    expect(parseInviteArgs(VALID)).toEqual({
      env: 'dev',
      email: 'person@example.com',
      role: 'owner',
    })
  })

  it('trims and lowercases the email address', () => {
    const args = ['--env', 'dev', '--email', '  Person@Example.COM ', '--role', 'viewer']
    expect(parseInviteArgs(args).email).toBe('person@example.com')
  })

  it('trims the tree name', () => {
    expect(parseInviteArgs([...VALID, '--name', '  Test Tree  ']).treeName).toBe('Test Tree')
  })

  it.each([
    ['--env', ['--email', 'person@example.com', '--role', 'owner']],
    ['--email', ['--env', 'dev', '--role', 'owner']],
    ['--role', ['--env', 'dev', '--email', 'person@example.com']],
  ])('requires %s', (option, args) => {
    expect(() => parseInviteArgs(args)).toThrow(UsageError)
    expect(() => parseInviteArgs(args)).toThrow(option)
  })

  it.each([
    ['an unknown environment', ['--env', 'staging', '--email', 'a@example.com', '--role', 'owner']],
    ['an unknown role', ['--env', 'dev', '--email', 'a@example.com', '--role', 'admin']],
    ['an invalid email address', ['--env', 'dev', '--email', 'not-an-email', '--role', 'owner']],
    ['an unknown option', [...VALID, '--force']],
    ['a stray argument', [...VALID, 'extra']],
    ['an empty tree name', [...VALID, '--name', '   ']],
    ['a tree name with a web address (#144)', [...VALID, '--name', 'Tree at example.com']],
    ['a tree ID with unexpected characters', [...VALID, '--tree', 'TREE#1']],
  ])('rejects %s', (_case, args) => {
    expect(() => parseInviteArgs(args)).toThrow(UsageError)
  })

  it('includes the usage in errors', () => {
    expect(() => parseInviteArgs([])).toThrow(/pnpm invite --env/)
  })
})
