import type { CloneCounts, CloneFailure, CloneJob } from '@dendrogeny/domain'
import type { NewMembership } from '../members/repository.ts'
import type { BusyOutcome } from '../running-job.ts'
import type { Tree } from '../trees/repository.ts'

/**
 * A clone job as stored in the new tree (ADR 0014): what its owner sees, plus the tree, the one
 * it's copied from and who started it. The API never gives out the source tree.
 */
export type StoredCloneJob = CloneJob & {
  treeId: string
  sourceTreeId: string
  createdBy: string
}

/** What starting a clone did: started it, or found the source missing or held by a job. */
export type CloneStartOutcome = 'started' | 'no_tree' | BusyOutcome

/** Where clone jobs are kept, and how the route and the import function move them on. */
export interface CloneRepository {
  /**
   * In one transaction, creates the new tree with its owner, stores its running job, marks it
   * as busy until the clone timeout, and records the clone in both trees' histories. Refused
   * while a job holds the source, which this doesn't hold.
   */
  start(clone: {
    tree: Tree
    owner: NewMembership
    sourceTreeId: string
    id: string
    startedAt: Date
  }): Promise<CloneStartOutcome>

  /** One job, or undefined when the tree has none with that ID. */
  get(treeId: string, cloneId: string): Promise<StoredCloneJob | undefined>

  /**
   * Claims a running job for one run of the function: false when another run has it, or it isn't
   * running. A second run could copy another version of the source, or overwrite edits made
   * after the first finished.
   */
  claim(treeId: string, cloneId: string, claimedAt: Date): Promise<boolean>

  /**
   * Marks a running job done with its counts, sets the new tree's home person, clears its mark
   * and increases its version.
   */
  finish(
    treeId: string,
    cloneId: string,
    result: { copied: CloneCounts; homePersonId?: string | undefined },
    finishedAt: Date,
  ): Promise<void>

  /** Marks a running job failed, clears the new tree's mark and increases its version. */
  fail(treeId: string, cloneId: string, failure: CloneFailure, finishedAt: Date): Promise<void>
}

/** A stored job failed its schema. The message holds no stored values. */
export class InvalidStoredCloneError extends Error {
  override name = 'InvalidStoredCloneError'
}
