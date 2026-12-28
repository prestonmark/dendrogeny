import { describe, expect, it } from 'vitest'
import { UsageError } from '../invite/args.ts'
import { ADMIN_USAGE, parseAdminArgs } from './script-args.ts'

// `pnpm admin --env <dev|prod> --email <address> [--remove]` (ADR 0012, #122).

describe('parseAdminArgs', () => {
  it('adds someone by default', () => {
    expect(parseAdminArgs(['--env', 'dev', '--email', 'person@example.com'])).toEqual({
      env: 'dev',
      email: 'person@example.com',
      remove: false,
    })
  })

  it('removes them with --remove', () => {
    expect(parseAdminArgs(['--env', 'prod', '--email', 'person@example.com', '--remove'])).toEqual({
      env: 'prod',
      email: 'person@example.com',
      remove: true,
    })
  })

  it('trims and lowercases the email address', () => {
    expect(parseAdminArgs(['--env', 'dev', '--email', '  Person@Example.COM ']).email).toBe(
      'person@example.com',
    )
  })

  it.each([
    ['--env', ['--email', 'person@example.com']],
    ['--email', ['--env', 'dev']],
  ])('requires %s', (option, args) => {
    expect(() => parseAdminArgs(args)).toThrow(UsageError)
    expect(() => parseAdminArgs(args)).toThrow(option)
  })

  it.each([
    ['an unknown environment', ['--env', 'staging', '--email', 'person@example.com'], '--env'],
    ['an email that is not one', ['--env', 'dev', '--email', 'person'], '--email'],
    ['an unknown option', ['--env', 'dev', '--email', 'person@example.com', '--role', 'owner']],
    ['a value for --remove', ['--env', 'dev', '--email', 'person@example.com', '--remove=yes']],
    ['a stray argument', ['--env', 'dev', '--email', 'person@example.com', 'extra']],
  ])('refuses %s, with the usage', (_case, args, mention?: string) => {
    expect(() => parseAdminArgs(args)).toThrow(UsageError)
    expect(() => parseAdminArgs(args)).toThrow(ADMIN_USAGE)
    if (mention !== undefined) expect(() => parseAdminArgs(args)).toThrow(mention)
  })

  it('explains itself in the usage', () => {
    expect(ADMIN_USAGE).toContain('pnpm admin --env <dev|prod> --email <address> [--remove]')
  })
})
