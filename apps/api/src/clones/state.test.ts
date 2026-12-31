import { randomUUID } from 'node:crypto'
import { cloneJobSchema } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { IMPORT_TIMEOUT_SECONDS } from '../imports/state.ts'
import type { StoredCloneJob } from './repository.ts'
import { CLONE_STOP_SECONDS, CLONE_TIMEOUT_SECONDS, cloneJobAsSeen, cloneStopAt } from './state.ts'

const STARTED = new Date('2026-12-30T10:00:00.000Z')
const at = (seconds: number) => new Date(STARTED.getTime() + seconds * 1000)
const iso = (seconds: number) => at(seconds).toISOString()

function stored(fields: Partial<StoredCloneJob> & Pick<StoredCloneJob, 'state'>) {
  return {
    treeId: randomUUID(),
    sourceTreeId: randomUUID(),
    id: randomUUID(),
    createdBy: 'owner-1',
    startedAt: iso(0),
    ...fields,
  } as StoredCloneJob
}

describe('the limits', () => {
  it("gives a clone the import function's timeout, and stops writing 20 seconds before", () => {
    expect(CLONE_TIMEOUT_SECONDS).toBe(IMPORT_TIMEOUT_SECONDS)
    expect(CLONE_STOP_SECONDS).toBe(CLONE_TIMEOUT_SECONDS - 20)
    expect(cloneStopAt(stored({ state: 'running' }))).toEqual(at(CLONE_STOP_SECONDS))
  })
})

describe('cloneJobAsSeen', () => {
  it('shows a running clone as running until the timeout, then as timed out', () => {
    const job = stored({ state: 'running' })
    expect(cloneJobAsSeen(job, at(CLONE_TIMEOUT_SECONDS - 1))).toEqual({
      id: job.id,
      state: 'running',
      startedAt: iso(0),
    })
    expect(cloneJobAsSeen(job, at(CLONE_TIMEOUT_SECONDS))).toEqual({
      id: job.id,
      state: 'failed',
      startedAt: iso(0),
      finishedAt: iso(CLONE_TIMEOUT_SECONDS),
      failure: 'timed_out',
    })
  })

  it('shows every state without the source tree, the new tree or who started it', () => {
    const copied = { people: 1, families: 0, sources: 0, rawRecords: 0 }
    for (const job of [
      stored({ state: 'running' }),
      stored({ state: 'done', finishedAt: iso(5), copied }),
      stored({ state: 'failed', finishedAt: iso(5), failure: 'source_changed' }),
    ]) {
      const seen = cloneJobAsSeen(job, at(10))
      expect(cloneJobSchema.parse(seen)).toEqual(seen)
      expect(seen.state).toBe(job.state)
      expect(JSON.stringify(seen)).not.toContain(job.sourceTreeId)
      expect(seen).not.toHaveProperty('treeId')
      expect(seen).not.toHaveProperty('createdBy')
    }
  })
})
