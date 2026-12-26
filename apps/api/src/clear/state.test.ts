import { randomUUID } from 'node:crypto'
import { clearJobSchema } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import type { StoredClearJob } from './repository.ts'
import { CLEAR_STOP_SECONDS, CLEAR_TIMEOUT_SECONDS, clearJobAsSeen, clearStopAt } from './state.ts'

const STARTED = new Date('2026-12-26T10:00:00.000Z')
const at = (seconds: number) => new Date(STARTED.getTime() + seconds * 1000)
const iso = (seconds: number) => at(seconds).toISOString()

function stored(fields: Partial<StoredClearJob> & Pick<StoredClearJob, 'state'>) {
  return {
    treeId: randomUUID(),
    id: randomUUID(),
    createdBy: 'owner-1',
    startedAt: iso(0),
    ...fields,
  } as StoredClearJob
}

describe('the limits', () => {
  it('gives a clear 5 minutes, and stops deleting 20 seconds before then', () => {
    expect(CLEAR_TIMEOUT_SECONDS).toBe(5 * 60)
    expect(CLEAR_STOP_SECONDS).toBe(CLEAR_TIMEOUT_SECONDS - 20)
    expect(clearStopAt(stored({ state: 'running' }))).toEqual(at(CLEAR_STOP_SECONDS))
  })
})

describe('clearJobAsSeen', () => {
  it('shows a running clear as running until the timeout', () => {
    const job = stored({ state: 'running' })
    expect(clearJobAsSeen(job, at(CLEAR_TIMEOUT_SECONDS - 1))).toEqual({
      id: job.id,
      state: 'running',
      startedAt: iso(0),
    })
  })

  it('shows a clear still running at the timeout as failed with timed_out, at the timeout', () => {
    const job = stored({ state: 'running' })
    expect(clearJobAsSeen(job, at(CLEAR_TIMEOUT_SECONDS))).toEqual({
      id: job.id,
      state: 'failed',
      startedAt: iso(0),
      finishedAt: iso(CLEAR_TIMEOUT_SECONDS),
      failure: 'timed_out',
    })
  })

  it('shows finished and failed clears as stored, without the tree or who started it', () => {
    const deleted = { people: 1, families: 0, sources: 0, rawRecords: 0, imports: 0 }
    const done = stored({ state: 'done', finishedAt: iso(5), deleted })
    const failed = stored({ state: 'failed', finishedAt: iso(5), failure: 'internal_error' })
    for (const job of [done, failed]) {
      const seen = clearJobAsSeen(job, at(CLEAR_TIMEOUT_SECONDS * 2))
      expect(clearJobSchema.parse(seen)).toEqual(seen)
      expect(seen).not.toHaveProperty('treeId')
      expect(seen).not.toHaveProperty('createdBy')
      expect(seen.state).toBe(job.state)
    }
  })
})
