import type { ClearFailure } from '@dendrogeny/domain'
import { DeadlineReachedError, type RecordRepository } from '../records/repository.ts'
import type { ClearRequest } from './event.ts'
import type { ClearRepository } from './repository.ts'
import { CLEAR_TIMEOUT_SECONDS, clearStopAt } from './state.ts'

export interface ClearDependencies {
  records: RecordRepository
  clears: ClearRepository
  /** The current time; tests may fix it. */
  now?: () => Date
}

/** done or failed: this run moved the job on. skipped: there was nothing for it to do. */
export type ClearOutcome = 'done' | 'failed' | 'skipped'

/**
 * Clears one tree for its running job (ADR 0009): deletes every person, family, source,
 * record kept raw and import job, then finishes the job, freeing the tree and increasing its
 * version once. A deletion (#109) then removes the tree's members and the tree itself. It stops before the function's timeout, and any failure fails the job, so the
 * tree is never left held. A job that isn't running, or is past its timeout, is skipped.
 *
 * Logs hold only IDs, counts, codes, durations and error types.
 */
export async function runClear(
  { records, clears, now = () => new Date() }: ClearDependencies,
  { treeId, clearId }: ClearRequest,
): Promise<ClearOutcome> {
  const began = now()
  const log = (event: string, fields: Record<string, unknown> = {}) => {
    console.info(JSON.stringify({ level: 'info', event, treeId, clearId, ...fields }))
  }

  const job = await clears.get(treeId, clearId)
  if (job?.state !== 'running') {
    // Lambda delivered the event again, or for a job that has gone.
    log('clear_skipped', { reason: job === undefined ? 'no_job' : 'finished' })
    return 'skipped'
  }
  if (began.getTime() >= Date.parse(job.startedAt) + CLEAR_TIMEOUT_SECONDS * 1000) {
    // Its mark has lapsed, so the tree may be in use again.
    log('clear_skipped', { reason: 'timed_out' })
    return 'skipped'
  }

  try {
    const deleted = await records.deleteAll(treeId, { stopAt: clearStopAt(job) })
    const durationMs = () => now().getTime() - began.getTime()
    if (job.deletesTree) {
      await clears.finishDeletion(treeId, clearId, deleted, now())
      log('tree_deleted', { deleted, durationMs: durationMs() })
    } else {
      await clears.finish(treeId, clearId, deleted, now())
      log('clear_done', { deleted, durationMs: durationMs() })
    }
    return 'done'
  } catch (error) {
    const failure: ClearFailure =
      error instanceof DeadlineReachedError ? 'timed_out' : 'internal_error'
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'clear_failed',
        treeId,
        clearId,
        failure,
        errorType: error instanceof Error ? error.name : typeof error,
        durationMs: now().getTime() - began.getTime(),
      }),
    )
    await clears.fail(treeId, clearId, failure, now())
    return 'failed'
  }
}
