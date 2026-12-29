import { describe, expect, it } from 'vitest'
import { UsageError } from '../invite/args.ts'
import { parseRestoreTestArgs, RESTORE_TEST_USAGE } from './args.ts'

// `pnpm restore-test --env <dev|prod> [--time <ISO time>] [--keep]` (#127).

describe('parseRestoreTestArgs', () => {
  it('restores the latest restorable time and deletes the copy by default', () => {
    expect(parseRestoreTestArgs(['--env', 'dev'])).toEqual({ env: 'dev', keep: false })
  })

  it('takes a time with its time zone, and --keep', () => {
    expect(
      parseRestoreTestArgs(['--env', 'prod', '--time', '2026-12-28T09:30:00-05:00', '--keep']),
    ).toEqual({ env: 'prod', time: new Date('2026-12-28T14:30:00Z'), keep: true })
  })

  it('takes a UTC time, with or without seconds', () => {
    expect(parseRestoreTestArgs(['--env', 'dev', '--time', '2026-12-28T14:30Z']).time).toEqual(
      new Date('2026-12-28T14:30:00Z'),
    )
  })

  it('requires --env', () => {
    expect(() => parseRestoreTestArgs([])).toThrow(UsageError)
    expect(() => parseRestoreTestArgs([])).toThrow('Missing --env')
  })

  it.each([
    ['an unknown environment', ['--env', 'staging'], '--env must be dev or prod'],
    [
      'a time with no time zone, which would be read as local time',
      ['--env', 'dev', '--time', '2026-12-28T14:30:00'],
      '--time must be an ISO time with a time zone',
    ],
    [
      'a date with no time',
      ['--env', 'dev', '--time', '2026-12-28'],
      '--time must be an ISO time with a time zone',
    ],
    [
      'a time that is not one',
      ['--env', 'dev', '--time', 'yesterday'],
      '--time must be an ISO time with a time zone',
    ],
    [
      'an impossible time',
      ['--env', 'dev', '--time', '2026-02-30T10:00:00Z'],
      '--time must be an ISO time with a time zone',
    ],
    ['an unknown option', ['--env', 'dev', '--table', 'other'], "Unknown option '--table'"],
  ])('refuses %s', (_case, args, message) => {
    expect(() => parseRestoreTestArgs(args)).toThrow(UsageError)
    expect(() => parseRestoreTestArgs(args)).toThrow(message)
  })

  it('ends each problem with the usage', () => {
    expect(() => parseRestoreTestArgs([])).toThrow(RESTORE_TEST_USAGE)
  })
})
