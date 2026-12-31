import type { ImportJob } from '@dendrogeny/domain'
import type { StoredImportJob } from './repository.ts'

/** How long an upload link works (ADR 0009). */
export const UPLOAD_LINK_SECONDS = 15 * 60

/** The import function's timeout. #62's Terraform must use the same. */
export const IMPORT_TIMEOUT_SECONDS = 5 * 60

/** When a run that writes stops, after its job started: 20 seconds to fail it before the timeout. */
export const IMPORT_STOP_SECONDS = IMPORT_TIMEOUT_SECONDS - 20

/** How long a merged import's proposal and file are kept for review (ADR 0014). */
export const PROPOSAL_DAYS = 7

/** A job as the owner sees it, but for the link to a proposal, which the route makes. */
export type SeenImportJob =
  | Exclude<ImportJob, { state: 'review' }>
  | Omit<Extract<ImportJob, { state: 'review' }>, 'proposal'>

/** A stored job as the owner sees it, without its tree, who started it or the size. */
function visible(job: StoredImportJob): SeenImportJob {
  const base = { id: job.id, createdAt: job.createdAt }
  switch (job.state) {
    case 'waiting':
      return { ...base, state: 'waiting', uploadExpiresAt: job.uploadExpiresAt }
    case 'running':
    case 'matching':
    case 'applying':
      return { ...base, state: job.state, startedAt: job.startedAt }
    case 'review':
      return {
        ...base,
        state: 'review',
        matchedAt: job.matchedAt,
        expiresAt: job.expiresAt,
        treeVersion: job.treeVersion,
        counts: job.counts,
      }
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
 * The job as it stands at `now`: a link that expired unused, a run past the import function's
 * timeout, or a review past its proposal's time, has failed, though nothing wrote that down.
 */
export function jobAsSeen(job: StoredImportJob, now: Date): SeenImportJob {
  if (job.state === 'waiting' && now.getTime() >= Date.parse(job.uploadExpiresAt)) {
    return {
      id: job.id,
      createdAt: job.createdAt,
      state: 'failed',
      finishedAt: job.uploadExpiresAt,
      failure: 'not_uploaded',
    }
  }
  if (job.state === 'review' && now.getTime() >= Date.parse(job.expiresAt)) {
    return {
      id: job.id,
      createdAt: job.createdAt,
      state: 'failed',
      finishedAt: job.expiresAt,
      failure: 'expired',
    }
  }
  if (job.state === 'running' || job.state === 'matching' || job.state === 'applying') {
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

/**
 * Whether the job stops another import starting: it waits for its upload, or runs. One waiting
 * for review is replaced instead (ADR 0014).
 */
export function blocksNewImport(job: StoredImportJob, now: Date): boolean {
  const { state } = jobAsSeen(job, now)
  return ['waiting', 'running', 'matching', 'applying'].includes(state)
}
