import type { ImportJob } from '@dendrogeny/domain'
import type { StoredImportJob } from './repository.ts'

/** How long an upload link works (ADR 0009). */
export const UPLOAD_LINK_SECONDS = 15 * 60

/** The import function's timeout. #62's Terraform must use the same. */
export const IMPORT_TIMEOUT_SECONDS = 5 * 60

/** A stored job as the owner sees it, without its tree, who started it or the size. */
function visible(job: StoredImportJob): ImportJob {
  const base = { id: job.id, createdAt: job.createdAt }
  switch (job.state) {
    case 'waiting':
      return { ...base, state: 'waiting', uploadExpiresAt: job.uploadExpiresAt }
    case 'running':
      return { ...base, state: 'running', startedAt: job.startedAt }
    case 'done':
      return {
        ...base,
        state: 'done',
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        report: job.report,
      }
    case 'failed':
      return {
        ...base,
        state: 'failed',
        ...(job.startedAt !== undefined && { startedAt: job.startedAt }),
        finishedAt: job.finishedAt,
        failure: job.failure,
      }
  }
}

/**
 * The job as it stands at `now`: a link that expired unused, or a run past the import
 * function's timeout, has failed, though nothing wrote that down.
 */
export function jobAsSeen(job: StoredImportJob, now: Date): ImportJob {
  if (job.state === 'waiting' && now.getTime() >= Date.parse(job.uploadExpiresAt)) {
    return {
      id: job.id,
      createdAt: job.createdAt,
      state: 'failed',
      finishedAt: job.uploadExpiresAt,
      failure: 'not_uploaded',
    }
  }
  if (job.state === 'running') {
    const deadline = Date.parse(job.startedAt) + IMPORT_TIMEOUT_SECONDS * 1000
    if (now.getTime() >= deadline) {
      return {
        id: job.id,
        createdAt: job.createdAt,
        state: 'failed',
        startedAt: job.startedAt,
        finishedAt: new Date(deadline).toISOString(),
        failure: 'timed_out',
      }
    }
  }
  return visible(job)
}

/** Whether the job stops another import starting: it waits for its upload, or runs. */
export function blocksNewImport(job: StoredImportJob, now: Date): boolean {
  const { state } = jobAsSeen(job, now)
  return state === 'waiting' || state === 'running'
}
