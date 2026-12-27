import { describe, expect, it } from 'vitest'
import { parseBackfillArgs } from './args.ts'
import { UsageError } from '../invite/args.ts'

describe('parseBackfillArgs', () => {
  it.each(['dev', 'prod'] as const)('takes --env %s', (env) => {
    expect(parseBackfillArgs(['--env', env])).toEqual({ env })
  })

  it.each([
    ['no environment', []],
    ['an unknown environment', ['--env', 'staging']],
    ['an unknown option', ['--env', 'dev', '--force']],
    ['a stray argument', ['--env', 'dev', 'extra']],
  ])('refuses %s, showing how to use it', (_case, args) => {
    expect(() => parseBackfillArgs(args)).toThrow(UsageError)
    expect(() => parseBackfillArgs(args)).toThrow(/pnpm backfill-accounts --env/)
  })
})
