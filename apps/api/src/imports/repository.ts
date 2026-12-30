import type { ImportFailure, ImportJob, ImportJobReport } from '@dendrogeny/domain'

/**
 * A job as stored (ADR 0009): what the owner sees, plus its tree, who started it and the
 * file's stated size. Never the file's name.
 */
export type StoredImportJob = ImportJob & { treeId: string; createdBy: string; size: number }

/**
 * What starting a job did. not_waiting: it doesn't exist or has already started, as when S3
 * delivers an event twice. tree_busy: another import's run holds the tree.
 */
export type StartOutcome = 'started' | 'not_waiting' | 'tree_busy'

/** Where import jobs are kept, and how the import function moves them on. */
export interface ImportRepository {
  /** Stores a new job. Fails if the tree already has a job with its ID. */
  create(job: StoredImportJob): Promise<void>

  /** One job, or undefined when the tree has none with that ID. */
  get(treeId: string, importId: string): Promise<StoredImportJob | undefined>

  /** Every job the tree still has, in no particular order. */
  list(treeId: string): Promise<StoredImportJob[]>

  /**
   * Moves a waiting job to running and marks the tree's META as importing until the import
   * timeout, in one transaction, so edits wait and a repeated event does nothing.
   */
  start(treeId: string, importId: string, startedAt: Date): Promise<StartOutcome>

  /**
   * Marks a running job done with its report, clears the mark and increases the tree version,
   * recording the import and its counts in the tree's history (#209).
   */
  finish(treeId: string, importId: string, report: ImportJobReport, finishedAt: Date): Promise<void>

  /**
   * Marks a waiting or running job failed. For a running job, also clears the mark and
   * increases the tree version, so browsers that saw part of the import load the tree again,
   * and records the failure in the tree's history (#209).
   */
  fail(treeId: string, importId: string, failure: ImportFailure, finishedAt: Date): Promise<void>
}

/** A stored job failed its schema. The message holds no stored values. */
export class InvalidStoredImportError extends Error {
  override name = 'InvalidStoredImportError'
}
