import { describe, expect, it } from 'vitest'
import { cloneJobSchema, cloneTreeRequestSchema, startedCloneSchema } from './clones.ts'

// Cloning a tree (#199): a job that copies its records into a new tree.

const id = '11111111-1111-4111-8111-111111111111'
const startedAt = '2026-12-30T10:00:00.000Z'
const finishedAt = '2026-12-30T10:00:20.000Z'
const copied = { people: 40, families: 15, sources: 3, rawRecords: 2 }

describe('cloneTreeRequestSchema', () => {
  it("takes the new tree's name, trimmed, by the rules for creating a tree", () => {
    expect(cloneTreeRequestSchema.parse({ name: '  Copy of Test tree ' })).toEqual({
      name: 'Copy of Test tree',
    })
    for (const body of [
      {},
      { name: '  ' },
      { name: 'x'.repeat(101) },
      { name: 'Verify at example.com' },
      { name: 'Copy', members: true },
    ]) {
      expect(cloneTreeRequestSchema.safeParse(body).success).toBe(false)
    }
  })
})

describe('cloneJobSchema', () => {
  it('describes a running clone by when it started', () => {
    const job = { id, state: 'running', startedAt }
    expect(cloneJobSchema.parse(job)).toEqual(job)
  })

  it('describes a finished clone with how many of each kind it copied', () => {
    const job = { id, state: 'done', startedAt, finishedAt, copied }
    expect(cloneJobSchema.parse(job)).toEqual(job)
  })

  it.each(['source_changed', 'timed_out', 'internal_error'])(
    'describes a clone that failed with %s',
    (failure) => {
      const job = { id, state: 'failed', startedAt, finishedAt, failure }
      expect(cloneJobSchema.parse(job)).toEqual(job)
    },
  )

  it.each([
    ['an unknown failure', { id, state: 'failed', startedAt, finishedAt, failure: 'oops' }],
    ['a finished clone without counts', { id, state: 'done', startedAt, finishedAt }],
  ])('refuses %s', (_, job) => {
    expect(cloneJobSchema.safeParse(job).success).toBe(false)
  })
})

describe('startedCloneSchema', () => {
  it('gives the new tree as the list of trees does, and the job to follow', () => {
    const started = {
      tree: { treeId: id, name: 'Copy of Test tree', role: 'owner' },
      clone: { id, state: 'running', startedAt },
    }
    expect(startedCloneSchema.parse(started)).toEqual(started)
  })
})
