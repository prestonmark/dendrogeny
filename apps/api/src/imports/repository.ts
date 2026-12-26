import type { ImportJob } from '@dendrogeny/domain'

/**
 * A job as stored (ADR 0009): what the owner sees, plus its tree, who started it and the
 * file's stated size. Never the file's name.
 */
export type StoredImportJob = ImportJob & { treeId: string; createdBy: string; size: number }

/** Where import jobs are kept. The import function (#62) will add the state changes. */
export interface ImportRepository {
  /** Stores a new job. Fails if the tree already has a job with its ID. */
  create(job: StoredImportJob): Promise<void>

  /** One job, or undefined when the tree has none with that ID. */
  get(treeId: string, importId: string): Promise<StoredImportJob | undefined>

  /** Every job the tree still has, in no particular order. */
  list(treeId: string): Promise<StoredImportJob[]>
}

/** A stored job failed its schema. The message holds no stored values. */
export class InvalidStoredImportError extends Error {
  override name = 'InvalidStoredImportError'
}
