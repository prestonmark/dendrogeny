import type { CloneJob } from '@dendrogeny/domain'
import { IMPORT_TIMEOUT_SECONDS } from '../imports/state.ts'
import type { StoredCloneJob } from './repository.ts'

/** Clones run in the import function, so they have its timeout. */
export const CLONE_TIMEOUT_SECONDS = IMPORT_TIMEOUT_SECONDS

/** When a run stops writing, after it started: 20 seconds to fail the job before the timeout. */
export const CLONE_STOP_SECONDS = CLONE_TIMEOUT_SECONDS - 20

/** When a run of the job must stop writing. */
export function cloneStopAt(job: Pick<StoredCloneJob, 'startedAt'>): Date {
  return new Date(Date.parse(job.startedAt) + CLONE_STOP_SECONDS * 1000)
}

/**
 * The job as the new tree's owner sees it at `now`, without either tree or who started it: a
 * run past the function's timeout has failed, though nothing wrote that down.
 */
export function cloneJobAsSeen(job: StoredCloneJob, now: Date): CloneJob {
  const base = { id: job.id, startedAt: job.startedAt }
  switch (job.state) {
    case 'running': {
      const deadline = Date.parse(job.startedAt) + CLONE_TIMEOUT_SECONDS * 1000
      if (now.getTime() >= deadline) {
        return {
          ...base,
          state: 'failed',
          finishedAt: new Date(deadline).toISOString(),
          failure: 'timed_out',
        }
      }
      return { ...base, state: 'running' }
    }
    case 'done':
      return { ...base, state: 'done', finishedAt: job.finishedAt, copied: job.copied }
    case 'failed':
      return { ...base, state: 'failed', finishedAt: job.finishedAt, failure: job.failure }
  }
}
