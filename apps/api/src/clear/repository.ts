import type { ClearCounts, ClearFailure, ClearJob } from '@dendrogeny/domain'

/** A clear job as stored (ADR 0009): what the owner sees, plus its tree and who started it. */
export type StoredClearJob = ClearJob & { treeId: string; createdBy: string }

/** What starting a clear did: started it, or found the tree missing or held by another job. */
export type ClearStartOutcome = 'started' | 'no_tree' | 'import_running' | 'clear_running'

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
  }): Promise<ClearStartOutcome>

  /** One job, or undefined when the tree has none with that ID. */
  get(treeId: string, clearId: string): Promise<StoredClearJob | undefined>

  /** Marks a running job done with its counts, clears the mark and increases the tree version. */
  finish(treeId: string, clearId: string, deleted: ClearCounts, finishedAt: Date): Promise<void>

  /** Marks a running job failed, clears the mark and increases the tree version. */
  fail(treeId: string, clearId: string, failure: ClearFailure, finishedAt: Date): Promise<void>
}

/** A stored job failed its schema. The message holds no stored values. */
export class InvalidStoredClearError extends Error {
  override name = 'InvalidStoredClearError'
}
