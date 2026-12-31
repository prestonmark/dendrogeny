import type { ClearCounts, ClearFailure, ClearJob } from '@dendrogeny/domain'
import type { BusyOutcome } from '../running-job.ts'

/**
 * A clear job as stored (ADR 0009): what the owner sees, plus its tree and who started it.
 * deletesTree marks a deletion (#109): a clear that then removes the tree itself.
 */
export type StoredClearJob = ClearJob & { treeId: string; createdBy: string; deletesTree?: true }

/** What starting a clear did: started it, or found the tree missing or held by another job. */
export type ClearStartOutcome = 'started' | 'no_tree' | BusyOutcome

/** Where clear jobs are kept, and how the route and the clear function move them on. */
export interface ClearRepository {
  /**
   * Stores a running job and marks the tree's META as busy with it until the clear timeout,
   * in one transaction, so edits, imports and other clears wait.
   */
  start(job: {
    treeId: string
    id: string
    createdBy: string
    startedAt: Date
    /** Removes the tree too, once it is cleared. */
    deletesTree?: true
  }): Promise<ClearStartOutcome>

  /** One job, or undefined when the tree has none with that ID. */
  get(treeId: string, clearId: string): Promise<StoredClearJob | undefined>

  /**
   * Marks a running job done with its counts, clears the mark and increases the tree version,
   * recording the clear in the tree's history (#209).
   */
  finish(treeId: string, clearId: string, deleted: ClearCounts, finishedAt: Date): Promise<void>

  /**
   * Finishes a deletion once the tree is cleared: removes the tree's history, its other clear
   * jobs, its clone job and its members, then, in one transaction, marks the job done and
   * removes META. Only the job itself is left, so the person who deleted the tree can follow it. Until that transaction,
   * the tree and its owner remain, so a failure can be followed by deleting again.
   */
  finishDeletion(
    treeId: string,
    clearId: string,
    deleted: ClearCounts,
    finishedAt: Date,
  ): Promise<void>

  /**
   * Marks a running job failed, clears the mark and increases the tree version, recording the
   * failure in the tree's history (#209): for a deletion too, as the tree is still there.
   */
  fail(treeId: string, clearId: string, failure: ClearFailure, finishedAt: Date): Promise<void>
}

/** A stored job failed its schema. The message holds no stored values. */
export class InvalidStoredClearError extends Error {
  override name = 'InvalidStoredClearError'
}
