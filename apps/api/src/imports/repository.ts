import type { ImportFailure, ImportJob, ImportMerge, ImportJobReport } from '@dendrogeny/domain'
import type { BusyOutcome } from '../running-job.ts'

type Review = Extract<ImportJob, { state: 'review' }>

/** An import's report, with what it did to the tree when it was merged into its data. */
export type FinishedReport = ImportJobReport & { merge?: ImportMerge | undefined }

/**
 * A job as stored (ADR 0009): what the owner sees, plus its tree, who started it and the
 * file's stated size. Never the file's name, nor the link to a proposal, made when it's read.
 */
export type StoredImportJob = (Exclude<ImportJob, Review> | Omit<Review, 'proposal'>) & {
  treeId: string
  createdBy: string
  size: number
  /** A merged import, for a tree with data (ADR 0014, #202). */
  merge?: true | undefined
  /** A merged import: when its file and proposal are deleted, from when the file was matched. */
  expiresAt?: string | undefined
  /** A merged import: when a run of the function took the step the job is at. */
  claimedAt?: string | undefined
  /** A merged import being applied: its history entry. */
  entryId?: string | undefined
}

/**
 * What starting a job did. not_waiting: it doesn't exist or has already started, as when S3
 * delivers an event twice. tree_busy: another import's run holds the tree.
 */
export type StartOutcome = 'started' | 'not_waiting' | 'tree_busy'

/**
 * What starting to apply a merged import did. not_ready: it isn't waiting for review.
 * tree_changed: the tree isn't at the version it was matched against.
 */
export type ApplyOutcome = 'started' | 'not_ready' | 'tree_changed' | BusyOutcome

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
   * Marks a running or applying job done with its report, clears the mark and increases the tree
   * version, recording the import and its counts in the tree's history (#209).
   */
  finish(treeId: string, importId: string, report: FinishedReport, finishedAt: Date): Promise<void>

  /**
   * Marks a job failed. For one that holds the tree, running or applying, also clears the mark
   * and increases the tree version, so browsers that saw part of the import load the tree again,
   * and records the failure in the tree's history (#209) if it ever ran.
   */
  fail(treeId: string, importId: string, failure: ImportFailure, finishedAt: Date): Promise<void>

  // Merged imports (ADR 0014, #202).

  /**
   * Moves a waiting job to matching, for the run that calls it: false when it isn't waiting, as
   * when S3 delivers an event twice. The tree isn't held.
   */
  startMatching(
    treeId: string,
    importId: string,
    times: { startedAt: Date; expiresAt: Date },
  ): Promise<boolean>

  /**
   * Moves a job back to matching, for a run still to come: from review, or after matching failed
   * because the tree kept changing. False when it's neither, or no longer.
   */
  rematch(treeId: string, importId: string, startedAt: Date): Promise<boolean>

  /**
   * Takes the step a job is at for one run of the function: false when another run has it, or
   * the job has moved on. Applying also writes the import's history entry, which must be there
   * before the history function sees the records it changes.
   */
  claim(
    treeId: string,
    importId: string,
    step: 'matching' | 'applying',
    claimedAt: Date,
  ): Promise<{ entryId?: string } | false>

  /**
   * Moves a matching job to review, with what it was matched against and the counts. Throws
   * ImportMovedOnError when it's no longer matching.
   */
  review(
    treeId: string,
    importId: string,
    matched: Pick<Review, 'treeVersion' | 'counts'> & { matchedAt: Date },
  ): Promise<void>

  /**
   * Moves a job from review to applying and marks the tree as importing, in one transaction,
   * only while the tree is at the version it was matched against.
   */
  startApplying(
    treeId: string,
    importId: string,
    treeVersion: number,
    startedAt: Date,
  ): Promise<ApplyOutcome>
}

/** A job isn't where a run left it, as when the tree was cleared meanwhile. */
export class ImportMovedOnError extends Error {
  override name = 'ImportMovedOnError'
}

/** A stored job failed its schema. The message holds no stored values. */
export class InvalidStoredImportError extends Error {
  override name = 'InvalidStoredImportError'
}
