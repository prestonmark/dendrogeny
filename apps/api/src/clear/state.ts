import type { ClearJob } from '@dendrogeny/domain'
import type { StoredClearJob } from './repository.ts'

/** The clear function's timeout. infra/modules/clear must use the same. */
export const CLEAR_TIMEOUT_SECONDS = 5 * 60

/** When a run stops deleting, after it started: 20 seconds to fail the job before the timeout. */
export const CLEAR_STOP_SECONDS = CLEAR_TIMEOUT_SECONDS - 20

/** When a run of the job must stop deleting. */
export function clearStopAt(job: Pick<StoredClearJob, 'startedAt'>): Date {
  return new Date(Date.parse(job.startedAt) + CLEAR_STOP_SECONDS * 1000)
}

/**
 * The job as the owner sees it at `now`, without its tree or who started it: a run past the
 * function's timeout has failed, though nothing wrote that down.
 */
export function clearJobAsSeen(job: StoredClearJob, now: Date): ClearJob {
  const base = { id: job.id, startedAt: job.startedAt }
  switch (job.state) {
    case 'running': {
      const deadline = Date.parse(job.startedAt) + CLEAR_TIMEOUT_SECONDS * 1000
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
      return { ...base, state: 'done', finishedAt: job.finishedAt, deleted: job.deleted }
    case 'failed':
      return { ...base, state: 'failed', finishedAt: job.finishedAt, failure: job.failure }
  }
}
