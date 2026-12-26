import { describe, expect, it } from 'vitest'
import { clearJobSchema, clearTreeRequestSchema } from './clear.ts'

describe('clearTreeRequestSchema', () => {
  it("accepts the tree's name as confirmation, exactly as given", () => {
    expect(clearTreeRequestSchema.parse({ confirm: ' Test tree ' })).toEqual({
      confirm: ' Test tree ',
    })
  })

  it.each([
    ['no confirmation', {}],
    ['a confirmation that is not text', { confirm: true }],
    ['text over the longest tree name', { confirm: 'x'.repeat(501) }],
  ])('refuses %s, at confirm', (_, body) => {
    const result = clearTreeRequestSchema.safeParse(body)
    expect(result.success).toBe(false)
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['confirm']])
  })

  it('refuses unknown fields', () => {
    const result = clearTreeRequestSchema.safeParse({ confirm: 'Test tree', everything: true })
    expect(result.error?.issues.map((issue) => issue.code)).toEqual(['unrecognized_keys'])
  })
})

describe('clearJobSchema', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const startedAt = '2026-12-26T10:00:00.000Z'
  const finishedAt = '2026-12-26T10:00:20.000Z'
  const deleted = { people: 40, families: 15, sources: 3, rawRecords: 2, imports: 1 }

  it('describes a running clear by when it started', () => {
    const job = { id, state: 'running', startedAt }
    expect(clearJobSchema.parse(job)).toEqual(job)
  })

  it('describes a finished clear with how many of each kind it deleted', () => {
    const job = { id, state: 'done', startedAt, finishedAt, deleted }
    expect(clearJobSchema.parse(job)).toEqual(job)
  })

  it.each(['timed_out', 'internal_error'])('describes a clear that failed with %s', (failure) => {
    const job = { id, state: 'failed', startedAt, finishedAt, failure }
    expect(clearJobSchema.parse(job)).toEqual(job)
  })

  it.each([
    ['a waiting state, which clears never have', { id, state: 'waiting', startedAt }],
    ['an unknown failure', { id, state: 'failed', startedAt, finishedAt, failure: 'oops' }],
    ['a finished clear without counts', { id, state: 'done', startedAt, finishedAt }],
    [
      'negative counts',
      { id, state: 'done', startedAt, finishedAt, deleted: { ...deleted, people: -1 } },
    ],
  ])('refuses %s', (_, job) => {
    expect(clearJobSchema.safeParse(job).success).toBe(false)
  })
})
